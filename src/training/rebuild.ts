// training rebuild: replays the whole record and rewrites the checkpoint. It
// writes under state/ only, and only the files whose content changes.

import { loadConfig } from '../core/config/load.ts';
import { formatFinding } from '../core/finding.ts';
import { REMOVED_PATH, readRemoved, recordFile } from '../core/record/files.ts';
import { SCHEDULE_FOLDER, STATUS_PATH } from '../core/state/checkpoint.ts';
import { checkpointFiles, recordLines } from '../core/state/rebuild.ts';
import type { DataRepo } from './dataRepo.ts';

/** The record files of a data repo, each with its text. */
export const recordTexts = (repo: DataRepo): [string, string][] =>
  repo
    .files('log')
    .filter((path) => recordFile(path) !== undefined)
    .map((path) => [path, repo.read(path) ?? '']);

const unix = (text: string | undefined): string | undefined => text?.replace(/\r\n/g, '\n');
/** A status file without the line that says when it was written. */
const undated = (text: string | undefined): string | undefined => unix(text)?.replace(/^written: .*\n/m, '');

export function runRebuild(repo: DataRepo, out: (line: string) => void, now: () => Date = () => new Date()): number {
  const loaded = loadConfig(repo.configTexts());
  if (!loaded.config) {
    for (const finding of loaded.findings) out(formatFinding(finding));
    out('training rebuild: the config has errors, so the record cannot be replayed. Nothing was written.');
    return 1;
  }
  const texts = recordTexts(repo);
  // A position deleted from the sets is on no schedule.
  const files = checkpointFiles(recordLines(texts), loaded.config, now().toISOString(), readRemoved(repo.read(REMOVED_PATH)));

  let changed = 0;
  for (const [path, text] of files) {
    const before = repo.read(path);
    // A status that says the same as before keeps the time it was written.
    if (path === STATUS_PATH ? undated(before) === undated(text) : unix(before) === text) continue;
    repo.write(path, text);
    out(`${path}: ${before === undefined ? 'written' : 'rewritten'}`);
    changed += 1;
  }
  // The schedule of a set that the record no longer names.
  for (const path of repo.files(SCHEDULE_FOLDER)) {
    if (files.has(path)) continue;
    repo.remove(path);
    out(`${path}: removed`);
    changed += 1;
  }

  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  out(`${count(texts.length, 'record file')} replayed: ${changed === 0 ? 'the checkpoint already says the same' : `${count(changed, 'checkpoint file')} changed`}`);
  if (changed > 0) out('Commit and push state/ so that every device starts from it.');
  return 0;
}
