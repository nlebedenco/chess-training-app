// Checks the set files of a data store: each file's place and name, each
// record, and what only shows across files (an Id used twice, a benchmark
// position that also sits in another set, an Id whose FEN changed).

import { positionKey } from '../chess/position.ts';
import type { Finding } from '../finding.ts';
import { parseSetFile } from '../pgn/setFile.ts';
import { tagValue } from '../pgn/tags.ts';
import { checkRecord } from './checkRecord.ts';
import type { SetRules } from './checkRecord.ts';
import { classifySetFile } from './layout.ts';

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
    const storePath = `sets/${path}`;
    this.files += 1;
    const classified = classifySetFile(path);
    if (classified.error !== undefined) {
      this.findings.push({ level: 'error', path: storePath, message: classified.error });
      return;
    }
    const info = classified.info;
    let range = info.range;
    if (range && this.rules) {
      const width = this.rules.ratingRangeWidth;
      if (range.low % width !== 0 || range.high !== range.low + width - 1) {
        this.findings.push({
          level: 'error',
          path: storePath,
          message: `the file name is not a rating range of ${width} points, such as ${width * 12}-${width * 13 - 1}.pgn`,
        });
        range = undefined;
      }
    }
    if (info.theme !== undefined && this.rules && !this.rules.themes.has(info.theme)) {
      this.findings.push({ level: 'error', path: storePath, message: `the folder ${info.theme} is not a known theme` });
    }

    for (const record of parseSetFile(text).records) {
      this.records += 1;
      const ref = tagValue(record.tags, 'SourceRef');
      const place: Place = { path: storePath, record: record.number, ref, line: record.line };
      const check = checkRecord(record, { kind: info.kind, theme: info.theme, range, rules: this.rules });
      for (const finding of check.findings) {
        this.findings.push({ ...finding, path: storePath, record: record.number, ref });
      }

      if (check.id !== undefined) {
        const first = this.ids.get(check.id);
        if (first) this.report(place, `the Id ${check.id} is already used by ${where(first)}`);
        else this.ids.set(check.id, { ...place, fen: tagValue(record.tags, 'FEN') });
      }
      if (check.fen !== undefined) {
        const key = positionKey(check.fen);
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
