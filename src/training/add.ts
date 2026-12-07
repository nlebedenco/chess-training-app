// training add: takes a PGN file in the input format, checks every record, and
// if all pass stamps their Ids and writes them into a set file. The given file
// is only read.

import { readFileSync } from 'node:fs';
import { positionKey } from '../core/chess/position.ts';
import { loadConfig, setRules } from '../core/config/load.ts';
import { formatFinding } from '../core/finding.ts';
import type { Finding } from '../core/finding.ts';
import { insertBodies, parseSetFile, renderBody, renderChunks } from '../core/pgn/setFile.ts';
import type { Chunk, FoundTag, SetFile, Tag } from '../core/pgn/setFile.ts';
import { tagValue, tidyTags } from '../core/pgn/tags.ts';
import { checkRecord } from '../core/sets/checkRecord.ts';
import { classifyAddTarget, classifySetFile, rangeFileName, rangeOf } from '../core/sets/layout.ts';
import type { RatingRange } from '../core/sets/layout.ts';
import { isUuidV7, uuidV7Source } from '../core/uuid.ts';
import type { DataRepo } from './dataRepo.ts';

export interface AddOptions {
  /** The set file to add to, or for a rated set its folder: a path under sets/. */
  target: string;
  /** The PGN file with the new records. */
  input: string;
  /** Add after this record of the set file: its number counted from 1, or its Id. */
  after?: string;
  /** Add in front of this record of the set file. */
  before?: string;
  /** Tactics: the estimated rating for records that have none. */
  rating?: string;
}

export function runAdd(repo: DataRepo, options: AddOptions, out: (line: string) => void): number {
  const fail = (message: string): number => {
    out(`training add: ${message}`);
    out('Nothing was added.');
    return 1;
  };

  // Where to.
  const targetPath = options.target.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^sets\//, '').replace(/\/+$/, '');
  const target = classifyAddTarget(targetPath);
  if (target.error !== undefined) return fail(`${options.target}: ${target.error}`);
  const kind = target.file ? target.file.kind : target.folder.kind;
  const theme = target.file ? target.file.theme : target.folder.theme;

  const place = options.after ?? options.before;
  if (options.after !== undefined && options.before !== undefined) return fail('give --after or --before, not both');
  if (place !== undefined && target.folder) {
    return fail('--after and --before name a place in one file: give the file of the rating range, not the folder');
  }
  if (options.rating !== undefined) {
    if (kind !== 'tactics') return fail('--rating is for tactics only: every other rated set takes measured ratings, and unrated sets need none');
    if (!/^[1-9]\d*$/.test(options.rating)) return fail(`--rating must be a whole number, not ${options.rating}`);
  }

  // The config: rating ranges and theme names come from it.
  const loaded = loadConfig(repo.configTexts());
  if (!loaded.config) {
    for (const finding of loaded.findings) out(formatFinding(finding));
    return fail('the config has errors');
  }
  const rules = setRules(loaded.config);
  const width = rules.ratingRangeWidth;
  if (theme !== undefined && !rules.themes.has(theme)) return fail(`${theme} is not a known theme`);
  if (target.file?.range && (target.file.range.low % width !== 0 || target.file.range.high !== target.file.range.low + width - 1)) {
    return fail(`${target.file.path} is not a rating range of ${width} points`);
  }

  // The input file.
  let inputText: string;
  try {
    inputText = readFileSync(options.input, 'utf8');
  } catch {
    return fail(`cannot read ${options.input}`);
  }
  const input = parseSetFile(inputText);
  if (input.records.length === 0) return fail(`${options.input} has no records`);

  // The place in the set file, when one file was named.
  let destination: { file: SetFile; index: number } | undefined;
  if (target.file) {
    const file = parseSetFile(repo.read(`sets/${target.file.path}`) ?? '');
    let index = file.records.length;
    if (place !== undefined) {
      const found = /^\d+$/.test(place)
        ? file.records[Number(place) - 1]
        : file.records.find((record) => tagValue(record.tags, 'Id') === place);
      if (!found) {
        return fail(`sets/${target.file.path} has no record ${/^\d+$/.test(place) ? `no. ${place}` : `with the Id ${place}`} (it has ${file.records.length})`);
      }
      index = found.number - (options.before !== undefined ? 1 : 0);
    }
    destination = { file, index };
  }

  // Every record is checked before anything is written.
  const store = indexStore(repo);
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const accepted: { tags: Tag[]; movetext: string; range: RatingRange | undefined; keepId: boolean; oldId: string | undefined; number: number }[] = [];

  for (const record of input.records) {
    const ref = tagValue(record.tags, 'SourceRef');
    const error = (message: string) => findings.push({ level: 'error', path: options.input, record: record.number, ref, line: record.line, message });

    const tags: FoundTag[] = [...record.tags];
    if (options.rating !== undefined && tagValue(tags, 'Rating') === undefined) {
      tags.push({ name: 'Rating', value: options.rating, line: record.line });
      if (tagValue(tags, 'RatingDeviation') === undefined) {
        tags.push({ name: 'RatingDeviation', value: String(loaded.config.routine.sets.estimated_rating_deviation), line: record.line });
      }
    }
    const rating = Number(tagValue(tags, 'Rating'));
    const range = target.file ? target.file.range : Number.isInteger(rating) && rating > 0 ? rangeOf(rating, width) : undefined;

    const check = checkRecord({ ...record, tags }, { kind, theme, range, rules, incoming: true });
    for (const finding of check.findings) findings.push({ ...finding, path: options.input, record: record.number, ref });

    if (check.id !== undefined) {
      const taken = store.ids.get(check.id);
      if (taken) error(`the Id ${check.id} is already used by ${taken}`);
      else if (seen.has(check.id)) error(`the Id ${check.id} is used twice in this file`);
      seen.add(check.id);
    }
    if (check.fen !== undefined) {
      const twin = (kind === 'benchmark' ? store.elsewhere : store.benchmark).get(positionKey(check.fen));
      if (twin) error(`the same position is in ${twin}: a benchmark position must be in no other set, so that it stays unseen`);
    }
    accepted.push({ tags, movetext: record.movetext, range, keepId: check.id !== undefined, oldId: tagValue(record.tags, 'Id'), number: record.number });
  }

  for (const finding of findings) out(formatFinding(finding));
  if (findings.some((finding) => finding.level === 'error')) {
    out('Nothing was added.');
    return 1;
  }

  // Stamp the Ids and sort the records into their files.
  const nextId = uuidV7Source();
  const perFile = new Map<string, { tags: Tag[]; movetext: string }[]>();
  for (const record of accepted) {
    let newId: string | undefined;
    if (!record.keepId) {
      newId = nextId();
      if (record.oldId !== undefined) out(`no. ${record.number}: the Id ${record.oldId} is not a UUID version 7 and was replaced by ${newId}`);
    }
    const path = target.file ? target.file.path : `${target.folder.path}/${rangeFileName(record.range!)}`;
    const list = perFile.get(path) ?? [];
    list.push({ tags: tidyTags(record.tags, newId), movetext: record.movetext });
    perFile.set(path, list);
  }

  for (const [path, records] of [...perFile].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const existing = repo.read(`sets/${path}`);
    const file = destination?.file ?? parseSetFile(existing ?? '');
    const index = destination?.index ?? file.records.length;
    const chunks: Chunk[] = file.records;
    const eol = existing === undefined || existing === '' ? '\n' : file.eol;
    insertBodies(chunks, index, records.map((record) => renderBody(record.tags, record.movetext, eol)), eol);
    repo.write(`sets/${path}`, renderChunks(file.prelude, chunks));

    const numbers = records.length === 1 ? `no. ${index + 1}` : `no. ${index + 1} to ${index + records.length}`;
    out(`sets/${path}: added ${records.length} position${records.length === 1 ? '' : 's'} as ${numbers}${existing === undefined ? ' (new file)' : ''}`);
  }
  return 0;
}

/** What is already in the store, to keep Ids unique and benchmark positions apart. */
function indexStore(repo: DataRepo): { ids: Map<string, string>; benchmark: Map<string, string>; elsewhere: Map<string, string> } {
  const ids = new Map<string, string>();
  const benchmark = new Map<string, string>();
  const elsewhere = new Map<string, string>();
  for (const path of repo.listSets().pgn) {
    const positions = classifySetFile(path).info?.kind === 'benchmark' ? benchmark : elsewhere;
    for (const record of parseSetFile(repo.read(`sets/${path}`) ?? '').records) {
      const where = `sets/${path} no. ${record.number}`;
      const id = tagValue(record.tags, 'Id');
      if (id !== undefined && isUuidV7(id) && !ids.has(id)) ids.set(id, where);
      const fen = tagValue(record.tags, 'FEN');
      if (fen !== undefined && !positions.has(positionKey(fen))) positions.set(positionKey(fen), where);
    }
  }
  return { ids, benchmark, elsewhere };
}
