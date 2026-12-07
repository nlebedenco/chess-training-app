// training fix: tidies set files after they were edited by hand. It stamps an
// Id where one is missing or is not a UUID version 7, puts tags in the agreed
// order, adds SetUp "1", and moves a record whose Rating left its file's range.
// It never touches a valid Id, a FEN, or the order of a file's records.

import { loadConfig, setRules } from '../core/config/load.ts';
import { insertBodies, parseSetFile, removeChunk, renderBody, renderChunks } from '../core/pgn/setFile.ts';
import type { Chunk, Eol, SetRecord } from '../core/pgn/setFile.ts';
import { tagValue, tidyTags } from '../core/pgn/tags.ts';
import { classifySetFile, rangeFileName, rangeOf } from '../core/sets/layout.ts';
import { isUuidV7, uuidV7Source } from '../core/uuid.ts';
import type { DataRepo } from './dataRepo.ts';

interface OpenFile {
  prelude: string;
  records: SetRecord[];
  chunks: Chunk[];
  eol: Eol;
  changed: boolean;
}

export function runFix(repo: DataRepo, out: (line: string) => void): number {
  const loaded = loadConfig(repo.configTexts());
  const width = loaded.config ? setRules(loaded.config).ratingRangeWidth : undefined;
  if (width === undefined) out('The config has errors, so no record is moved between rating ranges (see: training check).');

  const files = new Map<string, OpenFile>();
  const open = (path: string): OpenFile => {
    let file = files.get(path);
    if (!file) {
      const text = repo.read(`sets/${path}`);
      const parsed = parseSetFile(text ?? '');
      file = { prelude: parsed.prelude, records: parsed.records, chunks: [...parsed.records], eol: parsed.eol, changed: text === undefined };
      files.set(path, file);
    }
    return file;
  };

  const nextId = uuidV7Source();
  let fixed = 0;

  for (const path of repo.listSets().pgn) {
    const file = open(path);
    const info = classifySetFile(path).info;
    const range = info?.range;
    const rangeIsValid = range !== undefined && width !== undefined && range.low % width === 0 && range.high === range.low + width - 1;

    for (const record of file.records) {
      const where = `sets/${path} no. ${record.number}`;
      if (record.problems.length > 0) {
        out(`${where}: left alone, because line ${record.problems[0]!.line} is not a tag`);
        continue;
      }
      const done: string[] = [];

      // Id: a new one where there is none or the one there is no UUID version 7.
      const ids = record.tags.filter((tag) => tag.name === 'Id');
      let newId: string | undefined;
      if (ids.length === 0) {
        newId = nextId();
        done.push(`new Id ${newId}`);
      } else if (ids.length === 1 && !isUuidV7(ids[0]!.value)) {
        newId = nextId();
        done.push(`the Id ${ids[0]!.value} is not a UUID version 7 and was replaced by ${newId}`);
      }

      // Tag order and SetUp.
      const tidy = tidyTags(record.tags, newId);
      const same = tidy.length === record.tags.length && tidy.every((tag, index) => tag.name === record.tags[index]!.name && tag.value === record.tags[index]!.value);
      if (!same) {
        if (newId === undefined) done.push('tags tidied');
        record.body = renderBody(tidy, record.movetext, file.eol);
        file.changed = true;
      }

      // A rating outside the file's range: to the end of the file it belongs in.
      const rating = tagValue(tidy, 'Rating');
      if (rangeIsValid && rating !== undefined && /^[1-9]\d*$/.test(rating) && (Number(rating) < range.low || Number(rating) > range.high)) {
        const folder = path.slice(0, path.lastIndexOf('/'));
        const targetPath = `${folder}/${rangeFileName(rangeOf(Number(rating), width))}`;
        const target = open(targetPath);
        insertBodies(target.chunks, target.chunks.length, [record.body.replace(/\r?\n/g, target.eol)], target.eol);
        removeChunk(file.chunks, file.chunks.indexOf(record), file.eol);
        target.changed = file.changed = true;
        done.push(`moved to the end of sets/${targetPath}, where its Rating ${rating} belongs`);
      }

      if (done.length > 0) {
        fixed += 1;
        out(`${where}: ${done.join('; ')}`);
      }
    }
  }

  let written = 0;
  for (const [path, file] of files) {
    if (!file.changed) continue;
    repo.write(`sets/${path}`, renderChunks(file.prelude, file.chunks));
    written += 1;
  }
  out(fixed === 0 ? 'Nothing to fix.' : `Fixed ${fixed} record${fixed === 1 ? '' : 's'} in ${written} file${written === 1 ? '' : 's'}.`);
  return 0;
}
