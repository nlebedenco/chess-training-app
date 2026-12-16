// Training as the screens use it: the record lines this device holds, the
// state that follows from them, and the one way an answer gets into the record.
//
// The state is not replayed from the first line at every start. It is read
// from the checkpoint in state/, and only the lines written after the
// checkpoint are applied on top.
//
// A repeat of the day's session is a training of its own that is not recorded:
// it stands where the day began, and what is answered in it goes nowhere.

import type { Config } from '../config/schema.ts';
import { rowsByName } from '../record/csv.ts';
import {
  ATTEMPT_COLUMNS,
  SESSION_COLUMNS,
  VISION_COLUMNS,
  addDays,
  attemptsPath,
  dayOf,
  REMOVED_PATH,
  formatLine,
  readRemoved,
  recordFile,
  sessionsPath,
  visionPath,
} from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { countedBefore, historyLine } from '../session/history.ts';
import { sessionAfter } from '../session/plan.ts';
import type { SessionType } from '../session/plan.ts';
import {
  HISTORY_PATH,
  SCHEDULE_FOLDER,
  STATUS_PATH,
  historyText,
  itemsBySet,
  readHistory,
  readSchedule,
  readStatus,
  schedulePath,
  scheduleText,
  setOfSchedule,
  statusText,
} from '../state/checkpoint.ts';
import type { HistoryLine } from '../state/checkpoint.ts';
import { checkpointFiles, rebuild, recordLines } from '../state/rebuild.ts';
import { applyAttempt, applySession, applyVision, replay, stateOn } from '../state/apply.ts';
import { emptyState, rulesOf } from '../state/state.ts';
import type { Rules, TrainingState } from '../state/state.ts';
import type { DataStore } from '../store/dataStore.ts';

/** What a drill reports about an attempt; the time, the day and the device are added here. */
export type AttemptFields = Omit<AttemptLine, 'time' | 'day' | 'device'> & { time?: string };
export type VisionFields = Omit<VisionLine, 'day' | 'device'>;

export interface TrainingOptions {
  store: DataStore;
  /** This device's label, written into every line. */
  label: string;
  now?: () => Date;
  random?: () => number;
  /** How many days of the record the device holds. */
  recordDays?: number;
  /**
   * For a repeat of the day's session: the state is the one the day began with, and nothing is written, to the
   * device or to the store. What is answered lives in this object only.
   */
  unrecorded?: boolean;
}

const byTime = <T extends { time: string }>(lines: T[]): T[] => lines.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
const byStart = (lines: SessionLine[]): SessionLine[] => lines.sort((a, b) => (a.started < b.started ? -1 : a.started > b.started ? 1 : 0));

export class Training {
  readonly store: DataStore;
  readonly label: string;
  readonly now: () => Date;
  readonly random: () => number;
  /** Whether this is a repeat of the day's session, of which nothing is recorded. */
  readonly unrecorded: boolean;
  state: TrainingState = emptyState();
  /** The record lines of the last weeks, each list in time order. */
  attempts: AttemptLine[] = [];
  /** The first day those lines were read from; empty until the record was read. */
  recordFrom = '';
  vision: VisionLine[] = [];
  sessions: SessionLine[] = [];
  /** Whether the record was read at least once. */
  loaded = false;
  /** Counts up with every change, for screens that follow it. */
  revision = 0;
  /** The store holds a record older than the device reads and no checkpoint for it: the state is incomplete until a rebuild. */
  needsRebuild = false;

  private readonly recordDays: number;
  private readonly listeners = new Set<() => void>();
  private rules: Rules | undefined;
  private rulesFor: Config | undefined;
  /** The positions deleted from the sets, as the data store's file names them, and the text they were read from. */
  private removed: ReadonlySet<string> = new Set();
  private removedFrom: string | undefined;
  private rulesRemoved: ReadonlySet<string> | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  /** The history as the checkpoint has it. */
  private written: HistoryLine[] = [];
  /** The set files with positions whose state is not in the checkpoint yet. */
  private readonly dirty = new Set<string>();
  /** Whether anything was recorded that the checkpoint does not cover. */
  private uncovered = false;
  private askedFrom: string | undefined;
  /** How many resets of the record the store knew of when the record was read: after another one, nothing from before it is written. */
  private readAfter = 0;
  private standingAt: { revision: number; today: string; state: TrainingState } | undefined;

  constructor(options: TrainingOptions) {
    this.store = options.store;
    this.label = options.label;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.recordDays = options.recordDays ?? 30;
    this.unrecorded = options.unrecorded ?? false;
  }

  get config(): Config | undefined {
    return this.store.state.config;
  }

  today(): string {
    return dayOf(this.now());
  }

  /**
   * The state as today's session finds it. Until today's first line is
   * written the last training day is still open in `state`; here it is closed,
   * so that what was decided at its end (a theme added, the next kind of
   * Calculation block) already holds.
   */
  get standing(): TrainingState {
    const rules = this.currentRules();
    if (!rules) return this.state;
    const today = this.today();
    const at = this.standingAt;
    if (at && at.revision === this.revision && at.today === today) return at.state;
    const state = stateOn(this.state, today, rules);
    this.standingAt = { revision: this.revision, today, state };
    return state;
  }

  /** The routine's rules as the replay uses them, once the config is loaded. */
  get replayRules(): Rules | undefined {
    return this.currentRules();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads the checkpoint and the record files the device holds, and works out the state from them. */
  load(): Promise<void> {
    return this.inTurn(() => this.read());
  }

  /** Whether something asked for when the store knew of `resets` resets belongs to a record that is gone. */
  private gone(resets: number): boolean {
    return !this.unrecorded && resets !== this.store.state.resets;
  }

  private async read(): Promise<void> {
    this.readAfter = this.store.state.resets;
    // The positions deleted from the sets are on no schedule: the file that names them is read first.
    const removedFile = await this.store.read(REMOVED_PATH);
    if (removedFile !== this.removedFrom) {
      this.removed = readRemoved(removedFile);
      this.removedFrom = removedFile;
    }
    const rules = this.currentRules();
    if (!rules) return;
    if (this.unrecorded) return this.readBeforeToday();
    const today = this.today();

    const statusFile = await this.store.read(STATUS_PATH);
    const checkpoint = statusFile === undefined ? undefined : readStatus(statusFile);
    const state = checkpoint?.state ?? emptyState();
    if (checkpoint) {
      for (const path of await this.store.files(SCHEDULE_FOLDER)) {
        const text = await this.store.read(path);
        if (text === undefined) continue;
        for (const [id, item] of readSchedule(setOfSchedule(path), text)) state.items.set(id, item);
      }
    }
    const through = new Map(state.through);
    // A position deleted since the checkpoint was written: its set's schedule is written again without it.
    const gone = [...this.removed].flatMap((id) => {
      const item = state.items.get(id);
      return item ? [item.set] : [];
    });

    // The last weeks for the figures over days, and in any case every day since the checkpoint.
    const window = addDays(today, -this.recordDays);
    const covered = checkpoint && checkpoint.status.day !== '' ? addDays(checkpoint.status.day, -1) : undefined;
    const from = covered !== undefined && covered < window ? covered : window;
    const attempts: AttemptLine[] = [];
    const vision: VisionLine[] = [];
    const sessions: SessionLine[] = [];
    const months = new Set<string>();
    let missing = false;
    for (let day = from; day <= today; day = addDays(day, 1)) {
      months.add(sessionsPath(day));
      const [attemptText, visionText] = await Promise.all([this.store.read(attemptsPath(day)), this.store.read(visionPath(day))]);
      if (attemptText !== undefined) attempts.push(...rowsByName(attemptText, ATTEMPT_COLUMNS));
      if (visionText !== undefined) vision.push(...rowsByName(visionText, VISION_COLUMNS));
      if (day < window && attemptText === undefined && visionText === undefined) missing = true;
    }
    for (const path of months) {
      const text = await this.store.read(path);
      if (text !== undefined) sessions.push(...rowsByName(text, SESSION_COLUMNS));
    }
    // A device that was away longer than it keeps records has to fetch the days since the checkpoint once.
    if (missing && this.askedFrom !== from) {
      this.askedFrom = from;
      void this.store.sync('none');
    }

    this.recordFrom = from;
    this.attempts = byTime(attempts);
    this.vision = byTime(vision);
    this.sessions = byStart(sessions);
    const fresh = <T extends { time: string; device: string }>(lines: T[]): T[] =>
      checkpoint ? lines.filter((line) => line.time > (through.get(line.device) ?? '')) : lines;
    const freshAttempts = fresh(this.attempts);
    const freshVision = fresh(this.vision);
    // Session lines are applied again whole: all they do is mark a day's knight routes as carried through.
    this.state = replay({ attempts: freshAttempts, vision: freshVision, sessions: this.sessions }, rules, undefined, state);

    this.dirty.clear();
    if (checkpoint) for (const line of freshAttempts) this.dirty.add(line.set);
    else for (const item of this.state.items.values()) this.dirty.add(item.set);
    for (const set of gone) this.dirty.add(set);
    this.uncovered = freshAttempts.length > 0 || freshVision.length > 0 || gone.length > 0;
    this.written = readHistory(await this.store.read(HISTORY_PATH));
    this.needsRebuild = !checkpoint && (await this.store.recordMonths()).some((month) => month < window.slice(0, 7));
    this.loaded = true;
    this.changed();
  }

  /**
   * For a repeat: the state as the day began, which is the whole record without today's lines, replayed.
   * The checkpoint cannot give it, since it already holds today. Days from before those the device keeps
   * are fetched once for it, which needs a connection; the device keeps them from then on.
   */
  private async readBeforeToday(): Promise<void> {
    const config = this.config!;
    const today = this.today();
    const gather = async (): Promise<{ texts: [string, string][]; complete: boolean }> => {
      const texts: [string, string][] = [];
      let complete = true;
      for (const path of await this.store.files('log')) {
        if (!recordFile(path)) continue;
        const text = await this.store.read(path);
        if (text === undefined) complete = false;
        else texts.push([path, text]);
      }
      const months = new Set(texts.map(([path]) => recordFile(path)!.month));
      if ((await this.store.recordMonths()).some((month) => !months.has(month))) complete = false;
      return { texts, complete };
    };
    let record = await gather();
    if (!record.complete) {
      await this.store.sync('none', { wholeRecord: true });
      record = await gather();
      if (!record.complete) throw new Error('A repeat needs the whole record, and its older days could not be fetched: the data store could not be reached.');
    }

    const all = recordLines(record.texts);
    const before = { attempts: all.attempts.filter((line) => line.day < today), vision: all.vision.filter((line) => line.day < today), sessions: all.sessions.filter((line) => line.day < today) };
    const { state, history } = rebuild(before, config, this.removed);
    // The lists hold the last weeks, as they do when the record is read for training.
    const from = addDays(today, -this.recordDays);
    this.recordFrom = from;
    this.attempts = byTime(before.attempts.filter((line) => line.day >= from));
    this.vision = byTime(before.vision.filter((line) => line.day >= from));
    this.sessions = byStart(before.sessions.filter((line) => line.day.slice(0, 7) >= from.slice(0, 7)));
    this.state = state;
    this.written = history;
    this.dirty.clear();
    this.uncovered = false;
    this.needsRebuild = false;
    this.loaded = true;
    this.changed();
  }

  /** Records an attempt on a position: on the device at once, in the store with the push that follows. */
  attempt(fields: AttemptFields, message: string): Promise<AttemptLine> {
    const { readAfter } = this;
    return this.inTurn(() => this.writeAttempt(fields, message, readAfter));
  }

  private async writeAttempt(fields: AttemptFields, message: string, readAfter: number): Promise<AttemptLine> {
    const rules = this.currentRules();
    if (!rules) throw new Error('the config is not loaded');
    const time = fields.time ?? this.now().toISOString();
    const day = this.today();
    const line: AttemptLine = { ...fields, time, day, device: this.label };
    if (this.gone(readAfter)) return line;
    if (!this.unrecorded) await this.store.addLine(attemptsPath(day), formatLine(ATTEMPT_COLUMNS, line), `${day} ${message}`);
    this.attempts.push(line);
    // A position that was moved to another file leaves its old schedule file.
    const before = this.state.items.get(line.item)?.set;
    if (before !== undefined) this.dirty.add(before);
    this.dirty.add(line.set);
    this.uncovered = true;
    applyAttempt(this.state, line, rules);
    this.changed();
    if (!this.unrecorded) void this.store.push();
    return line;
  }

  /** Records the answers of a Vision run or one knight route. */
  visionAnswers(answers: readonly VisionFields[], message: string): Promise<void> {
    const { readAfter } = this;
    return this.inTurn(async () => (this.gone(readAfter) ? undefined : this.writeVision(answers, message)));
  }

  private async writeVision(answers: readonly VisionFields[], message: string): Promise<void> {
    const rules = this.currentRules();
    if (!rules) throw new Error('the config is not loaded');
    const day = this.today();
    for (const fields of answers) {
      const line: VisionLine = { ...fields, day, device: this.label };
      if (!this.unrecorded) await this.store.addLine(visionPath(day), formatLine(VISION_COLUMNS, line), `${day} ${message}`);
      this.vision.push(line);
      applyVision(this.state, line, rules);
    }
    if (answers.length > 0) this.uncovered = true;
    this.changed();
    if (!this.unrecorded) void this.store.push();
  }

  /**
   * Writes a line of the session file, or puts it in place of the same line written earlier.
   * A function is called when every answer given before it is in the record, so that it can count them.
   */
  sessionLine(line: SessionLine | (() => SessionLine), message: string): Promise<void> {
    const { readAfter } = this;
    return this.inTurn(async () => (this.gone(readAfter) ? undefined : this.writeSession(typeof line === 'function' ? line() : line, message)));
  }

  /** What a block did since a sitting started: its positions, routes or runs. */
  itemsSince(block: string, day: string, started: string): number {
    if (block === 'knight') return this.vision.filter((line) => line.day === day && line.drill === 'knight' && line.time >= started).length;
    if (block === 'vision') return new Set(this.vision.filter((line) => line.day === day && line.drill !== 'knight' && line.time >= started).map((line) => line.run)).size;
    return this.attempts.filter((line) => line.day === day && line.block === block && line.kind !== 'retry' && line.time >= started).length;
  }

  /** The same for a whole day, over all its sittings on every device. */
  itemsOn(block: string, day: string): number {
    return this.itemsSince(block, day, '');
  }

  private async writeSession(line: SessionLine, message: string): Promise<void> {
    const rules = this.currentRules();
    if (!rules) throw new Error('the config is not loaded');
    if (!this.unrecorded) await this.store.addLine(sessionsPath(line.day), formatLine(SESSION_COLUMNS, line), `${line.day} ${message}`);
    const same = (other: SessionLine) =>
      other.day === line.day && other.session === line.session && other.block === line.block && other.started === line.started && other.device === line.device;
    const at = this.sessions.findIndex(same);
    if (at >= 0) this.sessions[at] = line;
    else this.sessions.push(line);
    this.uncovered = true;
    applySession(this.state, line, rules);
    this.changed();
  }

  /** The session lines of a day, the sitting started first first. */
  sessionsOf(day: string): SessionLine[] {
    return this.sessions.filter((line) => line.day === day);
  }

  /**
   * One line per session so far: what the checkpoint has, and for the days it
   * does not cover yet, or that may still change, what the record says now.
   */
  history(): HistoryLine[] {
    const routine = this.config?.routine;
    const byDay = new Map(this.written.map((line) => [line.day, line]));
    if (routine) {
      for (const day of new Set(this.sessions.map((line) => line.day))) {
        if (byDay.has(day) && day < this.state.day) continue;
        const line = historyLine(day, this.sessions, this.attempts, this.state, routine);
        if (line) byDay.set(day, line);
      }
    }
    return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  }

  /** The number and type the session of `day` has if it is not started yet: sessions are counted, not dated. */
  sessionOn(day: string): { number: number; type: SessionType } {
    return sessionAfter(countedBefore(this.history(), day), this.config!);
  }

  /** Writes the checkpoint if anything was recorded since the last one. */
  checkpoint(message: string): Promise<void> {
    return this.inTurn(async () => {
      if (this.gone(this.readAfter)) return;
      if (this.unrecorded || !this.uncovered || !this.currentRules()) return;
      const history = this.history();
      const bySet = itemsBySet(this.state);
      const day = this.today();
      for (const set of this.dirty) await this.store.writeFile(schedulePath(set), scheduleText(bySet.get(set) ?? []), `${day} ${message}`);
      await this.store.writeFile(HISTORY_PATH, historyText(history), `${day} ${message}`);
      const sessions = history.filter((line) => line.counted === '1').length;
      await this.store.writeFile(STATUS_PATH, statusText(this.state, { written: this.now().toISOString(), sessions }), `${day} ${message}`);
      this.written = history;
      this.dirty.clear();
      this.uncovered = false;
      void this.store.push();
    });
  }

  /**
   * Replays the whole record and writes the checkpoint afresh. The record files
   * of every day are fetched first, so it needs a connection.
   */
  async rebuild(): Promise<void> {
    if (this.unrecorded) throw new Error('a repeat writes no checkpoint');
    await this.store.sync('none', { wholeRecord: true });
    if (this.store.state.problem) throw new Error(this.store.state.problemText ?? 'the data store could not be reached');
    await this.inTurn(async () => {
      const config = this.config;
      if (!config) throw new Error('the config is not loaded');
      const texts: [string, string][] = [];
      for (const path of await this.store.files('log')) {
        const text = recordFile(path) ? await this.store.read(path) : undefined;
        if (text !== undefined) texts.push([path, text]);
      }
      const files = checkpointFiles(recordLines(texts), config, this.now().toISOString(), this.removed);
      const message = `${this.today()} Checkpoint rebuilt from the record`;
      // A schedule file whose set has no position left in the record is emptied, since a push from here deletes no files.
      for (const path of await this.store.files(SCHEDULE_FOLDER)) if (!files.has(path)) files.set(path, scheduleText([]));
      for (const [path, text] of files) await this.store.writeFile(path, text, message);
      await this.read();
    });
    await this.store.push();
  }

  /**
   * Erases the record and the checkpoint, here and in the data store, so that the routine starts from scratch.
   * It needs a connection: without one nothing is erased.
   */
  async reset(): Promise<void> {
    if (this.unrecorded) throw new Error('a repeat has no record');
    await this.inTurn(async () => {
      await this.store.resetRecord(`${this.today()} Record reset: the routine starts from scratch`);
      if (this.store.state.problem) throw new Error(this.store.state.problemText ?? 'the data store could not be reached');
      await this.read();
    });
  }

  private currentRules(): Rules | undefined {
    const { config } = this;
    if (!config) return undefined;
    if (this.rulesFor !== config || this.rulesRemoved !== this.removed) {
      this.rules = rulesOf(config, this.removed);
      this.rulesFor = config;
      this.rulesRemoved = this.removed;
    }
    return this.rules;
  }

  /** Reading and writing take turns, so that a read never misses a line being written. */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private changed(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }
}
