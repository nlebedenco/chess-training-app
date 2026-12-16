// The data store as a private GitHub repo, reached with a personal access
// token. Fingerprints are git's own: a file's is its blob, a folder's its tree.
// A commit is three requests (tree, commit, branch), and the last one only
// succeeds if nobody else pushed in between.

import { StoreError } from './provider.ts';
import type { Author, Entry, FileChange, Head, Provider, StoreInfo } from './provider.ts';

const API = 'https://api.github.com';

/** `owner/name`, as GitHub writes a repository. */
export const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;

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
        // A file named with no blob is taken out of the tree.
        tree: files.map((file) => ({ path: file.path, mode: '100644', type: 'blob', ...(file.text === undefined ? { sha: null } : { content: file.text }) })),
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

  /** Whether GitHub accepts the token at all, asked without naming a repository. The question does not count toward the hourly allowance. */
  private async tokenAccepted(): Promise<boolean> {
    try {
      const response = await this.request(`${API}/rate_limit`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`, 'X-GitHub-Api-Version': '2022-11-28' },
        cache: 'no-store',
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** One request to the repo's part of the API. Statuses in `accepted` are returned; other failures throw. */
  private async call(method: string, path: string, body?: unknown, accepted: readonly number[] = [], accept = 'application/vnd.github+json'): Promise<Response> {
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
    if (response.status === 401) {
      // GitHub gives this answer to a good token too, when the repository named is not one the token is for.
      // So the token is asked about on its own before it is blamed.
      if (await this.tokenAccepted()) throw new StoreError('not-found', 'no such repository, or the token cannot see it');
      throw new StoreError('token', 'GitHub rejected the token');
    }
    if (limited) throw new StoreError('slow-down', 'GitHub asked for fewer requests');
    if (response.status === 403) throw new StoreError('no-write', message || 'the token is not allowed to do this');
    if (response.status === 404) throw new StoreError('not-found', 'no such repository, or the token cannot see it');
    if (response.status === 409 && /empty/i.test(message)) throw new StoreError('empty', 'the repository is empty');
    throw new StoreError('other', `GitHub answered ${response.status}${message ? `: ${message}` : ''}`);
  }
}
