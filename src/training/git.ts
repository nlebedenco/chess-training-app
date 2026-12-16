// What `training check` asks of git: the Ids and FENs that set files had at an
// earlier commit, to verify that no Id's FEN was changed since.

import { spawnSync } from 'node:child_process';
import { idsAndFens } from '../core/sets/checkStore.ts';

function git(root: string, args: string[]): string | undefined {
  const result = spawnSync('git', ['-C', root, '-c', 'core.quotepath=false', ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return result.status === 0 ? result.stdout : undefined;
}

export type Earlier =
  | { ids: Map<string, string>; paths: Map<string, string>; name: string; skipped?: undefined }
  | { skipped: string; ids?: undefined; paths?: undefined; name?: undefined };

/**
 * The Id and FEN of every record in the set files that differ from `base`,
 * and the set file each Id was in.
 * Without `base`, the comparison is with what was last pushed, or failing that
 * with the last commit.
 */
export function earlierIds(root: string, base: string | undefined): Earlier {
  if (git(root, ['rev-parse', '--is-inside-work-tree'])?.trim() !== 'true') {
    return { skipped: 'the folder is not a git repository' };
  }
  const resolve = (rev: string) => git(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])?.trim();

  let commit: string | undefined;
  let name: string;
  if (base !== undefined) {
    commit = resolve(base);
    name = base;
    if (!commit) return { skipped: `git knows no commit ${base}` };
  } else {
    commit = resolve('@{upstream}');
    name = 'the last push';
    if (!commit) {
      commit = resolve('HEAD');
      name = 'the last commit';
    }
    if (!commit) return { skipped: 'the repository has no commit yet' };
  }

  const changed = git(root, ['diff', '--name-status', '--no-renames', '--relative', commit, '--', 'sets']);
  if (changed === undefined) return { skipped: `git could not compare with ${name}` };

  const ids = new Map<string, string>();
  const paths = new Map<string, string>();
  for (const line of changed.split('\n')) {
    const [status, path] = line.split('\t');
    if (!path || !path.endsWith('.pgn') || (status !== 'M' && status !== 'D')) continue;
    const text = git(root, ['show', `${commit}:./${path}`]);
    if (text === undefined) continue;
    const here = new Map<string, string>();
    idsAndFens(text, here);
    for (const [id, fen] of here) {
      ids.set(id, fen);
      paths.set(id, path);
    }
  }
  return { ids, paths, name };
}
