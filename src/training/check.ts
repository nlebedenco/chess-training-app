// training check: reports every problem in the data store's config and sets,
// and in the game ratings kept by hand.
// It changes nothing.

import { loadConfig, setRules } from '../core/config/load.ts';
import { formatFinding } from '../core/finding.ts';
import type { Finding } from '../core/finding.ts';
import { RATINGS_PATH, readRatings } from '../core/progress/progress.ts';
import { REMOVED_PATH, readRemoved } from '../core/record/files.ts';
import { SetsChecker } from '../core/sets/checkStore.ts';
import { checkpointDrift, recordLines } from '../core/state/rebuild.ts';
import type { DataRepo } from './dataRepo.ts';
import { earlierIds } from './git.ts';
import { recordTexts } from './rebuild.ts';

export interface CheckOptions {
  /** The commit to compare Ids and FENs with; by default what was last pushed. */
  base?: string;
}

export function runCheck(repo: DataRepo, options: CheckOptions, out: (line: string) => void): number {
  const loaded = loadConfig(repo.configTexts());
  const findings: Finding[] = [...loaded.findings];

  const checker = new SetsChecker(loaded.config ? setRules(loaded.config) : undefined);
  const sets = repo.listSets();
  for (const path of sets.other) checker.addOtherFile(path);
  for (const path of sets.pgn) checker.addSetFile(path, repo.read(`sets/${path}`) ?? '');

  const removed = readRemoved(repo.read(REMOVED_PATH));
  const earlier = earlierIds(repo.root, options.base);
  if (earlier.ids) checker.compareWithEarlier(earlier.ids, earlier.name);
  // A record deleted from a set is noted as deleted, so that it leaves the schedule on every device.
  checker.compareDeleted(earlier.paths ?? new Map(), removed, earlier.name ?? 'an earlier commit', REMOVED_PATH);
  findings.push(...checker.findings);

  // The checkpoint against the record: after a record line was corrected by hand, the checkpoint has to be rebuilt.
  if (loaded.config) {
    const stored = new Map(repo.files('state').map((path) => [path, repo.read(path) ?? '']));
    for (const path of checkpointDrift(recordLines(recordTexts(repo)), loaded.config, stored, removed)) {
      findings.push({ level: 'note', path, message: 'does not say what the record gives (run: training rebuild)' });
    }
  }

  // The game ratings are written by hand: a line the app cannot read is left out of the Progress screen.
  for (const problem of readRatings(repo.read(RATINGS_PATH)).problems) findings.push({ level: 'note', path: RATINGS_PATH, message: problem });

  for (const finding of findings) out(formatFinding(finding));

  const errors = findings.filter((finding) => finding.level === 'error').length;
  const notes = findings.length - errors;
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  out(`${count(checker.records, 'position')} in ${count(checker.files, 'set file')}: ${count(errors, 'error')}, ${count(notes, 'note')}`);
  if (!loaded.config) out('The config has errors, so themes and rating ranges were not checked.');
  if (earlier.skipped !== undefined) out(`Ids were not compared with an earlier commit: ${earlier.skipped}.`);
  return errors > 0 ? 1 : 0;
}
