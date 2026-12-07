// training check: reports every problem in the data store's config and sets.
// It changes nothing.

import { loadConfig, setRules } from '../core/config/load.ts';
import { formatFinding } from '../core/finding.ts';
import type { Finding } from '../core/finding.ts';
import { SetsChecker } from '../core/sets/checkStore.ts';
import type { DataRepo } from './dataRepo.ts';
import { earlierIds } from './git.ts';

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

  const earlier = earlierIds(repo.root, options.base);
  if (earlier.ids) checker.compareWithEarlier(earlier.ids, earlier.name);
  findings.push(...checker.findings);

  for (const finding of findings) out(formatFinding(finding));

  const errors = findings.filter((finding) => finding.level === 'error').length;
  const notes = findings.length - errors;
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  out(`${count(checker.records, 'position')} in ${count(checker.files, 'set file')}: ${count(errors, 'error')}, ${count(notes, 'note')}`);
  if (!loaded.config) out('The config has errors, so themes and rating ranges were not checked.');
  if (earlier.skipped !== undefined) out(`Ids were not compared with an earlier commit: ${earlier.skipped}.`);
  return errors > 0 ? 1 : 0;
}
