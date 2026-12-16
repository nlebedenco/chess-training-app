// Checks the set files of a data store: each file's place and name, each
// record, and what only shows across files (an Id used twice, a benchmark
// position that also sits in another set, an Id whose FEN changed).

import { positionKey } from '../chess/position.ts';
import type { Finding } from '../finding.ts';
import { parseSetFile } from '../pgn/setFile.ts';
import { tagValue } from '../pgn/tags.ts';
import type { SetRules } from './checkRecord.ts';
import { orderOf } from './layout.ts';
import { readSetFile } from './readSet.ts';
import type { SetFileRead } from './readSet.ts';

interface Place {
  path: string;
  record: number;
  ref: string | undefined;
  line: number;
}

const where = (place: Place): string => `${place.path} no. ${place.record}`;

export class SetsChecker {
  readonly findings: Finding[] = [];
  files = 0;
  records = 0;

  private readonly rules: SetRules | undefined;
  private readonly ids = new Map<string, Place & { fen: string | undefined }>();
  /** The file that has each place of each folder, by folder and number. */
  private readonly orders = new Map<string, string>();
  private readonly benchmark = new Map<string, Place>();
  private readonly elsewhere = new Map<string, Place>();

  /** Leave `rules` out when the config could not be read: checks that need it are skipped. */
  constructor(rules: SetRules | undefined) {
    this.rules = rules;
  }

  /** A file under sets/ that is not a .pgn file. `path` is relative to sets/. */
  addOtherFile(path: string): void {
    this.findings.push({ level: 'error', path: `sets/${path}`, message: 'only .pgn files belong under sets/' });
  }

  /** A set file. `path` is relative to sets/, with forward slashes. */
  addSetFile(path: string, text: string): void {
    this.addRead(readSetFile(path, text, this.rules));
  }

  /** A set file that was read before, by `readSetFile`: the app keeps what it read from each file. */
  addRead(read: Pick<SetFileRead, 'path' | 'info' | 'findings' | 'entries'>): void {
    const storePath = `sets/${read.path}`;
    this.files += 1;
    this.findings.push(...read.findings);
    const info = read.info;
    if (!info) return;

    // The number a file's name begins with says where it comes in its folder: two files cannot have one place.
    const order = orderOf(read.path);
    if (order !== undefined && info.range === undefined) {
      const key = `${read.path.slice(0, read.path.lastIndexOf('/'))}/${order}`;
      const first = this.orders.get(key);
      if (first) this.findings.push({ level: 'error', path: storePath, message: `${first} begins with the number ${order} too: each file of a folder needs a number of its own` });
      else this.orders.set(key, storePath);
    }

    for (const entry of read.entries) {
      this.records += 1;
      const place: Place = { path: storePath, record: entry.number, ref: entry.ref, line: entry.line };
      for (const finding of entry.findings) {
        this.findings.push({ ...finding, path: storePath, record: entry.number, ref: entry.ref });
      }

      if (entry.id !== undefined) {
        const first = this.ids.get(entry.id);
        if (first) this.report(place, `the Id ${entry.id} is already used by ${where(first)}`);
        else this.ids.set(entry.id, { ...place, fen: entry.fen });
      }
      if (entry.fen !== undefined) {
        const key = positionKey(entry.fen);
        const [mine, theirs] = info.kind === 'benchmark' ? [this.benchmark, this.elsewhere] : [this.elsewhere, this.benchmark];
        if (!mine.has(key)) mine.set(key, place);
        const twin = theirs.get(key);
        if (twin) {
          this.report(place, `the same position is in ${where(twin)}: a benchmark position must be in no other set, so that it stays unseen`);
        }
      }
    }
  }

  /**
   * Compares with an earlier state of the store: `earlier` maps each Id to the
   * FEN it had. An Id and its FEN are written once, so a changed FEN is an error.
   */
  compareWithEarlier(earlier: ReadonlyMap<string, string>, name: string): void {
    for (const [id, fen] of earlier) {
      const now = this.ids.get(id);
      if (now && now.fen !== undefined && now.fen !== fen) {
        this.report(now, `the FEN of this Id changed since ${name}; an Id and its FEN are written once: delete the record and add the corrected position as a new one`);
      }
    }
  }

  /** Whether a record of the set files has this Id. */
  hasId(id: string): boolean {
    return this.ids.has(id);
  }

  /**
   * A record that is gone from the sets has to be noted as deleted, or it stays on the schedule with nothing
   * to show for it. `earlier` maps each Id of an earlier state of the store to the set file it was in, and
   * `removed` holds the Ids noted as deleted. A noted Id that a set still has would never be scheduled.
   */
  compareDeleted(earlier: ReadonlyMap<string, string>, removed: ReadonlySet<string>, name: string, removedPath: string): void {
    for (const [id, path] of earlier) {
      if (this.ids.has(id) || removed.has(id)) continue;
      this.findings.push({ level: 'error', path, message: `the record with the Id ${id} is gone since ${name} and is not noted in ${removedPath}, so it would stay on the schedule (run: training fix)` });
    }
    for (const id of removed) {
      const place = this.ids.get(id);
      if (place) this.report(place, `this Id is noted as deleted in ${removedPath}, so the position would never be scheduled: take its line out of that file`);
    }
  }

  private report(place: Place, message: string): void {
    this.findings.push({ level: 'error', path: place.path, record: place.record, ref: place.ref, line: place.line, message });
  }
}

/** Each Id of a set file with its FEN: what `compareWithEarlier` takes, gathered from earlier versions of files. */
export function idsAndFens(text: string, into: Map<string, string>): void {
  for (const record of parseSetFile(text).records) {
    const id = tagValue(record.tags, 'Id');
    const fen = tagValue(record.tags, 'FEN');
    if (id !== undefined && fen !== undefined) into.set(id, fen);
  }
}
