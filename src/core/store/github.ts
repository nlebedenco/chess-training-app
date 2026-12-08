// The data store as a private GitHub repo, reached with a personal access
// token. Fingerprints are git's own: a file's is its blob, a folder's its tree.
// A commit is three requests (tree, commit, branch), and the last one only
// succeeds if nobody else pushed in between.

import { StoreError } from './provider.ts';
import type { Author, Entry, FileChange, Head, Provider, StoreInfo } from './provider.ts';

const API = 'https://api.github.com';

/** `owner/name`, as GitHub writes a repository. */
export const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;

/** The kinds of personal access token GitHub issues, by how they start, with the length of each. */
const TOKEN_KINDS = [
  { prefix: 'github_pat_', length: 93 },
  { prefix: 'ghp_', length: 40 },
] as const;

/**
 * What can be seen to be wrong with a token GitHub rejected, as a sentence for
 * the screen: a character no token has, a wrong start or a wrong length.
 * Nothing when it looks like a token, which says nothing about its letters.
 */
export function tokenHint(token: string): string | undefined {
  const odd = [...token].find((character) => !/[A-Za-z0-9_]/.test(character));
  if (odd !== undefined) return `It contains "${odd}", which no GitHub token has: a token is made of letters, digits and underscores.`;
  const kind = TOKEN_KINDS.find((entry) => token.startsWith(entry.prefix));
  if (!kind) {
    const meant = TOKEN_KINDS.find((entry) => token.toLowerCase().startsWith(entry.prefix));
    if (meant) return `It must start with "${meant.prefix}" in small letters.`;
    return `A GitHub token starts with ${TOKEN_KINDS.map((entry) => `"${entry.prefix}"`).join(' or ')}.`;
  }
  if (token.length !== kind.length) return `It has ${token.length} characters, and a token that starts with "${kind.prefix}" has ${kind.length}.`;
  return undefined;
}

interface Repo {
  default_branch: string;
  size: number;
  created_at: string;
}

export class GitHubProvider implements Provider {
  private readonly repository: string;
  private readonly token: string;
  private readonly request: typeof fetch;
  private repo: Repo | undefined;

  /** `request` is the browser's fetch; tests pass their own. */
  constructor(repository: string, token: string, request: typeof fetch = (input, init) => fetch(input, init)) {
    this.repository = repository;
    this.token = token;
    this.request = request;
  }

  async head(): Promise<Head> {
    // The default branch is asked for once per start, so a renamed branch is followed without a setting.
    const branch = (await this.repoInfo()).default_branch;
    const response = await this.call('GET', `/branches/${encodeURIComponent(branch)}`, undefined, [404]);
    if (response.status === 404) throw new StoreError('empty', 'the repository is empty');
    const body = (await response.json()) as { commit: { sha: string; commit: { tree: { sha: string }; committer: { date: string } } } };
    return { commit: body.commit.sha, root: body.commit.commit.tree.sha, date: body.commit.commit.committer.date };
  }

  async list(folder: string): Promise<Entry[]> {
    const response = await this.call('GET', `/git/trees/${folder}`);
    const body = (await response.json()) as { tree: { path: string; type: string; sha: string }[]; truncated: boolean };
    if (body.truncated) throw new StoreError('other', 'a folder has more files than GitHub lists in one answer');
    return body.tree
      .filter((item) => item.type === 'blob' || item.type === 'tree')
      .map((item) => ({ name: item.path, folder: item.type === 'tree', fingerprint: item.sha }));
  }

  async fetch(file: string): Promise<string> {
    const response = await this.call('GET', `/git/blobs/${file}`, undefined, [], 'application/vnd.github.raw+json');
    return response.text();
  }

  async commit(base: Head, files: readonly FileChange[], message: string, author: Author): Promise<Head> {
    const branch = (await this.repoInfo()).default_branch;
    const tree = (await (
      await this.call('POST', '/git/trees', {
        base_tree: base.root,
        tree: files.map((file) => ({ path: file.path, mode: '100644', type: 'blob', content: file.text })),
      })
    ).json()) as { sha: string };
    const date = new Date().toISOString();
    const commit = (await (
      await this.call('POST', '/git/commits', { message, tree: tree.sha, parents: [base.commit], author: { ...author, date } })
    ).json()) as { sha: string };
    // Without `force`, GitHub moves the branch only if the new commit follows the branch's current one.
    const moved = await this.call('PATCH', `/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: false }, [422]);
    if (moved.status === 422) throw new StoreError('refused', 'the repository changed in between');
    return { commit: commit.sha, root: tree.sha, date };
  }

  async canWrite(): Promise<boolean> {
    // GitHub does not say what a fine-grained token may do, so the only way to know is to write.
    // An empty blob that no commit refers to is invisible in the repo and is cleaned up by GitHub.
    const response = await this.call('POST', '/git/blobs', { content: '', encoding: 'utf-8' }, [403, 404]);
    return response.ok;
  }

  async info(): Promise<StoreInfo> {
    this.repo = undefined;
    const repo = await this.repoInfo();
    return { sizeKb: repo.size, createdAt: repo.created_at };
  }

  private async repoInfo(): Promise<Repo> {
    this.repo ??= (await (await this.call('GET', '')).json()) as Repo;
    return this.repo;
  }

  /** One request to the repo's part of the API. Statuses in `accepted` are returned; other failures throw. */
  private async call(method: string, path: string, body?: unknown, accepted: readonly number[] = [], accept = 'application/vnd.github+json'): Promise<Response> {
    // A character that cannot go into a request would be taken for a lost connection.
    if (/[^\x21-\x7E]/.test(this.token)) throw new StoreError('token', 'the token cannot be sent', tokenHint(this.token));
    let response: Response;
    try {
      response = await this.request(`${API}/repos/${this.repository}${path}`, {
        method,
        headers: {
          Accept: accept,
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      throw new StoreError('offline', 'GitHub cannot be reached');
    }
    if (response.ok || accepted.includes(response.status)) return response;

    const message = await response
      .json()
      .then((answer: { message?: string }) => answer.message ?? '')
      .catch(() => '');
    const limited = response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after') || /rate limit/i.test(message);
    if (response.status === 401) throw new StoreError('token', 'GitHub rejected the token', tokenHint(this.token));
    if (limited) throw new StoreError('slow-down', 'GitHub asked for fewer requests');
    if (response.status === 403) throw new StoreError('no-write', message || 'the token is not allowed to do this');
    if (response.status === 404) throw new StoreError('not-found', 'no such repository, or the token cannot see it');
    if (response.status === 409 && /empty/i.test(message)) throw new StoreError('empty', 'the repository is empty');
    throw new StoreError('other', `GitHub answered ${response.status}${message ? `: ${message}` : ''}`);
  }
}
