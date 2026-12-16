// The data store as the app uses it: the device's copy, the queue of changes
// waiting to be pushed, the config, and the positions read from the set files.
//
// Device first: a change is written to the device's own storage the moment it
// is made, then queued. A push sends everything waiting in one commit; if the
// store changed in between it is refused, and the device pulls, applies its
// changes on top of the files as they now are, and tries again.

import { blocksText, mergeBlocks } from '../config/blocks.ts';
import { loadConfig, readConfigFile, setRules } from '../config/load.ts';
import { CONFIG_FILES, DATA_FORMAT } from '../config/schema.ts';
import type { Config } from '../config/schema.ts';
import type { Finding } from '../finding.ts';
import { mergeRatings } from '../progress/ratings.ts';
import { RATINGS_PATH, RECORD_FOLDERS, REMOVED_PATH, RESET_PATH, addDays, dayOf, mergeRecord, recordFile, withReset } from '../record/files.ts';
import type { SetRules } from '../sets/checkRecord.ts';
import { SetsChecker } from '../sets/checkStore.ts';
import { STATUS_PATH, statusDay } from '../state/checkpoint.ts';
import { readSetFile } from '../sets/readSet.ts';
import type { SetFileRead, StoredPosition } from '../sets/readSet.ts';
import type { Device } from './device.ts';
import { Mirror } from './mirror.ts';
import type { PullOptions } from './mirror.ts';
import { StoreError, isStoreError } from './provider.ts';
import type { Author, Provider, StoreErrorKind, StoreInfo } from './provider.ts';

/** A change waiting to be pushed. */
interface Waiting {
  path: string;
  /** Record files: one line to add, or to put in place of the same line. */
  line?: string;
  /** Other files: the whole new text. */
  text?: string;
  /** For the block limits and the game ratings: the file as it was when the change was made, so that a change made elsewhere meanwhile can be kept. */
  base?: string;
  /** What happened, for the commit message. */
  message: string;
}

/** What the device holds about one set file. */
export interface StoredSet extends Pick<SetFileRead, 'path' | 'info' | 'findings' | 'entries'> {
  fingerprint: string;
  /** The rules of the config the file was read with; it is read again when they change. */
  rules: string;
  /** How many of its records are usable positions. */
  usable: number;
}

/**
 * How the store's format compares with this version of the app.
 * `app-older`: the app refuses to read or write, and needs an update.
 * `app-newer`: the app reads but does not write, until `training upgrade` was run.
 */
export type FormatState = 'ok' | 'app-older' | 'app-newer' | 'unknown';

export interface StoreState {
  /** Whether a pull or push is running. */
  busy: boolean;
  /** How many changes wait to be pushed. */
  waiting: number;
  /** Why the last attempt to reach the store failed; cleared by the next one that works. */
  problem?: StoreErrorKind;
  problemText?: string;
  /** When the device last had everything pulled and pushed, as an ISO time. */
  synced?: string;
  format: FormatState;
  /** The config, when all four files are present and right. */
  config?: Config;
  configFindings: Finding[];
  /** Set files known from the store's listing, and how many of them are read. */
  sets: { known: number; read: number };
  /** How many errors the set files read so far have. */
  setErrors: number;
  /** Counts the pulls, so that what was read from the device's copy can be read again after each. */
  pulls: number;
  /** Counts the resets of the record this device made or learned of since the app started: what was going on before one is over. */
  resets: number;
  /** Something the user should know about the last push, such as a setting changed on two devices. */
  notice?: string;
}

/** The errors counted in the set files, and what they were counted for: the files as listed and the rules. */
interface SetErrors {
  key: string;
  count: number;
}

export interface SetRulesText {
  themes: string[];
  ratingRangeWidth: number;
}

export type SetReader = (path: string, text: string, rules: SetRulesText) => Promise<SetFileRead>;

export interface DataStoreOptions {
  device: Device;
  provider: Provider;
  /** This device's label, which goes into commit authors. */
  label: string;
  now?: () => Date;
  /** Reads a set file; the app passes one that works off the main thread. */
  readSet?: SetReader;
  /** How many days of record files a device keeps: the 30-day figures and the Vision heat maps need them. */
  recordDays?: number;
}

/** Which set files a sync downloads. */
export type SetScope = 'all' | 'none' | ((path: string) => boolean);

/** What a sync fetches beyond what changed: the whole record, the set files with an error. */
interface PullExtent {
  wholeRecord?: boolean;
  errorsAgain?: boolean;
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0');
const positionKey = (file: string, number: number): string => `${file}#${pad(number, 6)}`;
/**
 * Which reading of the set files this app does. Raise it whenever the same file would be read with another result
 * (another layout of sets/, another check, another field of a position): what a device holds from an earlier reading is
 * then read again. 2: folders in lower case with dashes, files that begin with a number.
 */
export const SET_READING = 2;
/** What a set file was read by: with another key it is read again, even when the file is the same. */
const rulesKey = (rules: SetRulesText): string => `${SET_READING}|${rules.ratingRangeWidth}|${[...rules.themes].sort().join(' ')}`;

/** Whether reading a set file found an error in it. */
const hasError = (set: StoredSet): boolean => [set.findings, ...set.entries.map((entry) => entry.findings)].some((findings) => findings.some((finding) => finding.level === 'error'));

const defaultReader: SetReader = async (path, text, rules) =>
  readSetFile(path, text, { themes: new Set(rules.themes), ratingRangeWidth: rules.ratingRangeWidth }, { quick: true });

/** How many times a refused push is tried again before giving up until the next one. */
const PUSH_ATTEMPTS = 5;

export class DataStore {
  readonly mirror: Mirror;
  state: StoreState = { busy: false, waiting: 0, format: 'unknown', configFindings: [], sets: { known: 0, read: 0 }, setErrors: 0, pulls: 0, resets: 0 };

  private readonly device: Device;
  private readonly provider: Provider;
  private readonly label: string;
  private readonly now: () => Date;
  private readonly readSet: SetReader;
  private readonly recordDays: number;
  private readonly listeners = new Set<() => void>();
  private serial = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(options: DataStoreOptions) {
    this.device = options.device;
    this.provider = options.provider;
    this.label = options.label;
    this.now = options.now ?? (() => new Date());
    this.readSet = options.readSet ?? defaultReader;
    this.recordDays = options.recordDays ?? 30;
    this.mirror = new Mirror(this.device, this.provider);
  }

  /** Calls `listener` whenever `state` changes. Returns the function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads what the device already holds, so that the app can start without a connection. */
  async open(): Promise<void> {
    const keys = await this.device.keys('outbox');
    this.serial = keys.length === 0 ? 0 : Number(keys.at(-1));
    await this.loadConfig();
    this.change({ waiting: keys.length, synced: await this.device.get<string>('meta', 'synced') });
    await this.countSets();
    this.change({ setErrors: (await this.device.get<SetErrors>('meta', 'setErrors'))?.count ?? 0 });
  }

  /**
   * Pulls what changed in the store, reads new or changed set files, and pushes
   * what is waiting. Problems reaching the store end up in `state.problem`;
   * what is waiting stays on the device and goes with the next push. With
   * `errorsAgain`, a set file with an error is read again though it is the same.
   */
  sync(sets: SetScope = 'all', options: PullExtent = {}): Promise<void> {
    return this.run(async () => {
      await this.pull(sets, options);
      if (this.state.format === 'ok') await this.pushWaiting();
      if (this.state.waiting === 0) {
        const synced = this.now().toISOString();
        await this.device.put('meta', 'synced', synced);
        this.change({ synced });
      }
    });
  }

  /**
   * Erases the record and the checkpoint in the store, in one commit, and on this device. Nothing is erased
   * unless the store can be reached; as with a sync, a problem reaching it ends up in `state.problem`. Every
   * other device drops its copy at its next sync.
   */
  resetRecord(message: string): Promise<void> {
    return this.run(async () => {
      for (let attempt = 0; attempt < PUSH_ATTEMPTS; attempt++) {
        await this.pull('none');
        if (this.state.format !== 'ok') throw new Error('the config of the data store could not be read');
        const head = (await this.mirror.head())!;
        const mark = { path: RESET_PATH, text: withReset(await this.mirror.read(RESET_PATH), { time: this.now().toISOString(), device: this.label }) };
        const erased = (await this.mirror.filesAt(head, RECORD_FOLDERS)).map((path) => ({ path, text: undefined }));
        try {
          await this.mirror.wrote(await this.provider.commit(head, [...erased, mark], message, this.author()), [mark]);
        } catch (error) {
          // Someone pushed first: what they wrote is erased with the rest.
          if (isStoreError(error, 'refused')) continue;
          throw error;
        }
        await this.dropRecord(mark.text);
        this.change({ synced: this.now().toISOString(), pulls: this.state.pulls + 1 });
        await this.device.put('meta', 'synced', this.state.synced);
        return;
      }
      throw new StoreError('refused', 'the data store kept changing');
    });
  }

  /** Forgets this device's copy of the record and what of it was waiting to be sent: it is from before the reset. */
  private async dropRecord(mark: string): Promise<void> {
    // First of all, so that nothing more is written of what was going on.
    this.change({ resets: this.state.resets + 1 });
    for (const folder of RECORD_FOLDERS) await this.mirror.forgetFolder(folder);
    for (const [key, item] of await this.device.entries<Waiting>('outbox')) {
      if (RECORD_FOLDERS.some((folder) => item.path.startsWith(`${folder}/`))) await this.device.delete('outbox', key);
    }
    await this.device.put('meta', 'reset', mark);
    this.change({ waiting: (await this.device.keys('outbox')).length });
    // A config loaded anew has the training read again, now without the record.
    await this.loadConfig();
  }

  /** Pushes what is waiting, without pulling first. */
  push(): Promise<void> {
    return this.run(() => this.pushWaiting());
  }

  /** A file as this device sees it: the store's copy with the device's waiting changes applied. */
  async read(path: string): Promise<string | undefined> {
    const stored = await this.mirror.read(path);
    const waiting = (await this.device.entries<Waiting>('outbox')).map(([, item]) => item).filter((item) => item.path === path);
    return waiting.length === 0 ? stored : this.merged(path, stored, waiting);
  }

  /**
   * Adds a line to a record file (or puts it in place of the same line, for the
   * session file), on the device at once and in the store with the next push.
   */
  async addLine(path: string, line: string, message: string): Promise<void> {
    if (!recordFile(path)) throw new Error(`${path} is not a record file`);
    await this.enqueue({ path, line, message });
  }

  /**
   * Writes a whole file, on the device at once and in the store with the next push.
   * With `base`, the file as it was before the change, a change made to it elsewhere meanwhile is combined with this one.
   */
  async writeFile(path: string, text: string, message: string, base?: string): Promise<void> {
    await this.enqueue({ path, text, message, ...(base === undefined ? {} : { base }) });
    if (path.startsWith('config/')) await this.loadConfig();
  }

  /**
   * The files under a folder that the device knows of: those the store lists, those the device holds and
   * those waiting to be pushed. A file this device created is waiting, then held, and only listed after the
   * next pull: it is here all the while.
   */
  async files(folder: string): Promise<string[]> {
    const waiting = (await this.device.entries<Waiting>('outbox')).map(([, item]) => item.path).filter((path) => path.startsWith(`${folder}/`));
    return [...new Set([...(await this.mirror.known(folder)), ...(await this.mirror.held(folder)), ...waiting])].sort();
  }

  /** The months the store has attempt records for, as 2026-12, oldest first. */
  async recordMonths(): Promise<string[]> {
    return ((await this.mirror.listing('log/attempts')) ?? []).filter((entry) => entry.folder).map((entry) => entry.name).sort();
  }

  /**
   * The attempt files of a month, each with its text, the earliest day first. The device keeps the record
   * of the last weeks only: a month from before is fetched here, once, and kept from then on. Nothing when
   * a file is missing and the store cannot be reached.
   */
  async attemptsOfMonth(month: string): Promise<[path: string, text: string][] | undefined> {
    const folder = `log/attempts/${month}`;
    const held = async (): Promise<[string, string][] | undefined> => {
      const files: [string, string][] = [];
      for (const path of await this.files(folder)) {
        const text = await this.read(path);
        if (text === undefined) return undefined;
        files.push([path, text]);
      }
      return files;
    };
    const now = await held();
    if (now !== undefined && now.length > 0) return now;
    let reached = false;
    await this.run(async () => {
      await this.mirror.pull({ folder: (path) => folder === path || folder.startsWith(`${path}/`), file: (path) => path.startsWith(`${folder}/`) });
      reached = true;
    });
    return reached ? await held() : undefined;
  }

  /** What the device holds about each set file read so far, in path order. */
  async sets(): Promise<StoredSet[]> {
    return (await this.device.entries<StoredSet>('sets')).map(([, set]) => set);
  }

  /** The paths under sets/ of every set file the store lists, read or not. */
  async knownSetFiles(): Promise<string[]> {
    return (await this.mirror.known('sets')).map((path) => path.slice('sets/'.length)).sort();
  }

  /** The usable positions of a set file, in the file's sequence. */
  async positions(file: string): Promise<StoredPosition[]> {
    return (await this.device.entries<StoredPosition>('positions', `${file}#`)).map(([, position]) => position);
  }

  async position(id: string): Promise<StoredPosition | undefined> {
    const key = await this.device.get<string>('ids', id);
    return key === undefined ? undefined : this.device.get<StoredPosition>('positions', key);
  }

  /** The findings of `training check` for what the device holds: the config and every set file read so far. */
  async findings(): Promise<Finding[]> {
    return [...this.state.configFindings, ...(await this.setFindings())];
  }

  private async setFindings(): Promise<Finding[]> {
    const checker = new SetsChecker(this.rules());
    for (const path of await this.mirror.known('sets')) {
      if (!path.endsWith('.pgn')) checker.addOtherFile(path.slice('sets/'.length));
    }
    for (const set of await this.sets()) checker.addRead(set);
    return checker.findings;
  }

  info(): Promise<StoreInfo> {
    return this.provider.info();
  }

  /** The labels of the devices that wrote to the record files this device holds. */
  async labels(): Promise<Set<string>> {
    const labels = new Set<string>();
    for (const [path, file] of await this.device.entries<{ text?: string }>('files', 'log/sessions/')) {
      if (!recordFile(path) || file.text === undefined) continue;
      const [header, ...lines] = file.text.split('\n');
      const at = (header ?? '').split(',').indexOf('device');
      for (const line of lines) {
        const label = line.split(',')[at];
        if (at >= 0 && label) labels.add(label);
      }
    }
    return labels;
  }

  // What follows runs one at a time: `run` queues pulls and pushes behind each other.

  private run(task: () => Promise<void>): Promise<void> {
    const next = this.chain.then(async () => {
      this.change({ busy: true });
      try {
        await task();
        this.change({ busy: false, problem: undefined, problemText: undefined });
      } catch (error) {
        if (!isStoreError(error)) {
          this.change({ busy: false });
          throw error;
        }
        this.change({ busy: false, problem: error.kind, problemText: error.message });
      }
    });
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async pull(sets: SetScope, { wholeRecord = false, errorsAgain = false }: PullExtent = {}): Promise<void> {
    const today = dayOf(this.now());
    // The record of the last weeks, and in any case everything since the checkpoint the device holds.
    const covered = statusDay(await this.mirror.read(STATUS_PATH));
    const window = addDays(today, -this.recordDays);
    const firstDay = wholeRecord ? '0000-00-00' : covered !== undefined && addDays(covered, -1) < window ? addDays(covered, -1) : window;
    const waitingPaths = new Set((await this.device.entries<Waiting>('outbox')).map(([, item]) => item.path));

    const recordWanted = (path: string): boolean => {
      const record = recordFile(path);
      if (!record) return false;
      return record.day === undefined ? record.month >= firstDay.slice(0, 7) : record.day >= firstDay;
    };
    const monthFolder = /^log\/(?:attempts|vision)\/(\d{4}-\d{2})$/;

    // First everything but the sets: the config says how set files are to be read.
    const recordAndConfig: PullOptions = {
      folder: (path) => {
        if (path === 'sets' || path.startsWith('sets/')) return false;
        const month = monthFolder.exec(path);
        return month ? month[1]! >= firstDay.slice(0, 7) || [...waitingPaths].some((waiting) => waiting.startsWith(`${path}/`)) : true;
      },
      file: (path) => waitingPaths.has(path) || path.startsWith('config/') || path.startsWith('state/') || path === RATINGS_PATH || path === REMOVED_PATH || path === RESET_PATH || recordWanted(path),
    };
    const firstPull = (await this.mirror.listing('')) === undefined;
    await this.mirror.pull(recordAndConfig);
    const mark = await this.mirror.read(RESET_PATH);
    if (firstPull) await this.device.put('meta', 'reset', mark);
    else if (mark !== undefined && mark !== (await this.device.get<string>('meta', 'reset'))) {
      // The record was reset since this device last looked: its copy goes, and what was written after that is fetched.
      await this.dropRecord(mark);
      // Until the files are here again nothing is pushed: a push needs to know what the store has.
      await this.device.delete('meta', 'head');
      await this.mirror.pull(recordAndConfig);
    }
    await this.loadConfig();
    this.change({ pulls: this.state.pulls + 1 });
    if (this.state.format === 'app-older') return;

    const rules = this.rulesText();
    if (rules && sets !== 'none') {
      const key = rulesKey(rules);
      for (const set of await this.sets()) {
        if (set.rules !== key || (errorsAgain && hasError(set))) await this.mirror.forget(`sets/${set.path}`);
      }
      const wanted = sets === 'all' ? () => true : sets;
      await this.mirror.pull({
        folder: (path) => path === 'sets' || path.startsWith('sets/'),
        file: (path) => path.startsWith('sets/') && path.endsWith('.pgn') && wanted(path.slice('sets/'.length)),
        take: async (path, text, fingerprint) => {
          await this.storeSet(await this.readSet(path.slice('sets/'.length), text, rules), fingerprint, key);
          await this.countSets();
        },
        gone: (path) => this.dropSet(path.slice('sets/'.length)),
      });
    } else {
      // The listing alone, so that the Sets screen can name the files not yet read.
      await this.mirror.pull({ folder: (path) => path === 'sets' || path.startsWith('sets/'), file: () => false });
    }
    await this.countSets();
    await this.countSetErrors();
  }

  private async pushWaiting(): Promise<void> {
    for (let attempt = 0; attempt < PUSH_ATTEMPTS; attempt++) {
      const waiting = await this.device.entries<Waiting>('outbox');
      if (waiting.length === 0) return;
      if (this.state.format !== 'ok') return;
      const head = await this.mirror.head();
      if (!head) {
        await this.pull('none');
        continue;
      }

      const byPath = new Map<string, Waiting[]>();
      for (const [, item] of waiting) byPath.set(item.path, [...(byPath.get(item.path) ?? []), item]);
      const files: { path: string; text: string }[] = [];
      const conflicts: string[] = [];
      for (const [path, items] of byPath) {
        const stored = await this.mirror.read(path);
        const text = this.merged(path, stored, items, conflicts);
        if (text !== stored) files.push({ path, text });
      }

      if (files.length > 0) {
        const last = waiting.at(-1)![1].message;
        const message = waiting.length === 1 ? last : `${last} (and ${waiting.length - 1} earlier)`;
        try {
          await this.mirror.wrote(await this.provider.commit(head, files, message, this.author()), files);
        } catch (error) {
          if (!isStoreError(error, 'refused')) throw error;
          // Someone pushed first: take the files as they now are and apply the waiting changes on top.
          await this.pull('none');
          continue;
        }
      }
      for (const [key] of waiting) await this.device.delete('outbox', key);
      this.change({
        waiting: (await this.device.keys('outbox')).length,
        ...(conflicts.length === 0 ? {} : { notice: `Block limits were changed on two devices. Where both changed the same one, this device's change was kept: ${conflicts.join('; ')}.` }),
      });
      if (files.some((file) => file.path.startsWith('config/'))) await this.loadConfig();
      // Anything queued while the commit was on its way goes with the next round.
    }
  }

  private merged(path: string, stored: string | undefined, waiting: readonly Waiting[], conflicts: string[] = []): string {
    const record = recordFile(path);
    if (record) {
      return mergeRecord(
        record.kind,
        stored,
        waiting.flatMap((item) => (item.line === undefined ? [] : [item.line])),
      );
    }
    // A whole file: the latest text written on this device.
    const ours = waiting.findLast((item) => item.text !== undefined);
    if (!ours || ours.text === undefined) return stored ?? '';
    const base = waiting.find((item) => item.base !== undefined)?.base;
    if (path === CONFIG_FILES.blocks && base !== undefined && stored !== undefined && stored !== base) {
      // The file changed in the store since this device's change was made: combine the two, setting by setting.
      const [was, theirs, mine] = [base, stored, ours.text].map((text) => readConfigFile('blocks', text).value);
      if (was && theirs && mine) {
        const result = mergeBlocks(was, theirs, mine);
        conflicts.push(...result.conflicts);
        return blocksText(result.merged);
      }
    }
    // The game ratings changed in the store since this device's change was made: both sets of entries are kept.
    if (path === RATINGS_PATH && base !== undefined && stored !== undefined && stored !== base) return mergeRatings(base, stored, ours.text);
    return ours.text;
  }

  private async enqueue(item: Waiting): Promise<void> {
    this.serial += 1;
    await this.device.put('outbox', pad(this.serial, 12), item);
    this.change({ waiting: this.state.waiting + 1 });
  }

  private author(): Author {
    const author = this.state.config?.profile.commit_author;
    if (!author) throw new Error('the config is not loaded');
    return { name: `${author.name} (${this.label})`, email: author.email };
  }

  private rules(): SetRules | undefined {
    return this.state.config ? setRules(this.state.config) : undefined;
  }

  private rulesText(): SetRulesText | undefined {
    const sets = this.state.config?.routine.sets;
    return sets ? { themes: sets.themes, ratingRangeWidth: sets.rating_range_width } : undefined;
  }

  private async loadConfig(): Promise<void> {
    const texts: Partial<Record<keyof Config, string>> = {};
    let any = false;
    for (const key of Object.keys(CONFIG_FILES) as (keyof Config)[]) {
      // With this device's own change to the block limits, if one is waiting to be pushed.
      const text = await this.read(CONFIG_FILES[key]);
      if (text !== undefined) {
        texts[key] = text;
        any = true;
      }
    }
    if (!any) {
      this.change({ config: undefined, configFindings: [], format: 'unknown' });
      return;
    }
    const format = texts.profile === undefined ? undefined : readConfigFile('profile', texts.profile).value?.format;
    if (format !== undefined && format !== DATA_FORMAT) {
      // Nothing of a store in another format is trusted, the rest of its config included.
      this.change({ config: undefined, configFindings: [], format: format > DATA_FORMAT ? 'app-older' : 'app-newer' });
      return;
    }
    const loaded = loadConfig(texts);
    this.change({ config: loaded.config, configFindings: loaded.findings, format: loaded.config ? 'ok' : 'unknown' });
  }

  private async storeSet(read: SetFileRead, fingerprint: string, rules: string): Promise<void> {
    await this.dropSet(read.path);
    for (const position of read.positions) {
      const key = positionKey(read.path, position.number);
      await this.device.put('positions', key, position);
      // The first record with an Id keeps it; a second one is reported by the check and not used.
      if ((await this.device.get('ids', position.id)) === undefined) await this.device.put('ids', position.id, key);
    }
    const stored: StoredSet = {
      path: read.path,
      ...(read.info ? { info: read.info } : {}),
      findings: read.findings,
      entries: read.entries,
      fingerprint,
      rules,
      usable: read.positions.length,
    };
    await this.device.put('sets', read.path, stored);
  }

  private async dropSet(path: string): Promise<void> {
    for (const [key, position] of await this.device.entries<StoredPosition>('positions', `${path}#`)) {
      if ((await this.device.get<string>('ids', position.id)) === key) await this.device.delete('ids', position.id);
      await this.device.delete('positions', key);
    }
    await this.device.delete('sets', path);
    await this.device.delete('meta', 'setErrors');
  }

  private async countSets(): Promise<void> {
    const known = (await this.mirror.known('sets')).filter((path) => path.endsWith('.pgn')).length;
    const read = (await this.device.keys('sets')).length;
    if (known !== this.state.sets.known || read !== this.state.sets.read) this.change({ sets: { known, read } });
  }

  /** Counts the errors of the set files again if a file or the rules changed since the last count, which the device keeps. */
  private async countSetErrors(): Promise<void> {
    const rules = this.rulesText();
    const key = [rules ? rulesKey(rules) : '', ...((await this.mirror.listing('sets')) ?? []).map((entry) => entry.fingerprint)].join('|');
    let counted = await this.device.get<SetErrors>('meta', 'setErrors');
    if (counted?.key !== key) {
      counted = { key, count: (await this.setFindings()).filter((finding) => finding.level === 'error').length };
      await this.device.put('meta', 'setErrors', counted);
    }
    if (counted.count !== this.state.setErrors) this.change({ setErrors: counted.count });
  }

  private change(part: Partial<StoreState>): void {
    this.state = { ...this.state, ...part };
    for (const listener of this.listeners) listener();
  }
}
