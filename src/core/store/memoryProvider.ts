// A data store held in memory, with the same behavior as the real one: folder
// and file fingerprints, and commits that are refused when the store moved on.
// The tests run against it, and so does the app when it is served for development.

import { fingerprintOf, StoreError } from './provider.ts';
import type { Author, Entry, FileChange, Head, Provider, StoreInfo } from './provider.ts';

export interface MemoryCommit {
  message: string;
  author: Author;
  paths: string[];
}

interface Folder {
  entries: Entry[];
}

export class MemoryProvider implements Provider {
  /** Every file of the store, by path. */
  readonly files = new Map<string, string>();
  /** The commits made through `commit`, oldest first. */
  readonly commits: MemoryCommit[] = [];
  /** Counts of the requests made, for tests that check how little is fetched. */
  readonly requests = { head: 0, list: 0, fetch: 0, commit: 0 };

  /** Set to make every request fail as if there were no connection. */
  offline = false;
  /** Set to make the token read-only. */
  readOnly = false;
  /** Called with each new state; the development store uses it to keep its files. */
  onChange: (() => void) | undefined;

  private readonly createdAt: string;
  private readonly now: () => Date;
  private folders = new Map<string, Folder>();
  private blobs = new Map<string, string>();
  private current: Head | undefined;

  constructor(files: Readonly<Record<string, string>> = {}, now: () => Date = () => new Date()) {
    this.now = now;
    this.createdAt = now().toISOString();
    for (const [path, text] of Object.entries(files)) this.files.set(path, text);
  }

  async head(): Promise<Head> {
    this.reach();
    this.requests.head += 1;
    if (this.files.size === 0) throw new StoreError('empty', 'the store is empty');
    this.current ??= await this.snapshot();
    return this.current;
  }

  async list(folder: string): Promise<Entry[]> {
    this.reach();
    this.requests.list += 1;
    const found = this.folders.get(folder);
    if (!found) throw new StoreError('other', `no folder has the fingerprint ${folder}`);
    return found.entries.map((entry) => ({ ...entry }));
  }

  async fetch(file: string): Promise<string> {
    this.reach();
    this.requests.fetch += 1;
    const text = this.blobs.get(file);
    if (text === undefined) throw new StoreError('other', `no file has the fingerprint ${file}`);
    return text;
  }

  async commit(base: Head, files: readonly FileChange[], message: string, author: Author): Promise<Head> {
    this.reach();
    this.requests.commit += 1;
    if (this.readOnly) throw new StoreError('no-write', 'the token may not write to this store');
    const head = this.current ?? (this.files.size > 0 ? await this.snapshot() : undefined);
    if (head && head.commit !== base.commit) throw new StoreError('refused', 'the store changed in between');
    for (const file of files) {
      if (file.text === undefined) this.files.delete(file.path);
      else this.files.set(file.path, file.text);
    }
    this.commits.push({ message, author, paths: files.map((file) => file.path) });
    this.current = await this.snapshot();
    this.onChange?.();
    return this.current;
  }

  async canWrite(): Promise<boolean> {
    this.reach();
    return !this.readOnly;
  }

  async info(): Promise<StoreInfo> {
    this.reach();
    let bytes = 0;
    for (const text of this.files.values()) bytes += text.length;
    return { sizeKb: Math.ceil(bytes / 1024), createdAt: this.createdAt };
  }

  /** Changes files as someone else would: you with a push of your own, or another device. */
  async write(files: Readonly<Record<string, string | undefined>>, message = 'outside change'): Promise<Head> {
    for (const [path, text] of Object.entries(files)) {
      if (text === undefined) this.files.delete(path);
      else this.files.set(path, text);
    }
    this.commits.push({ message, author: { name: 'someone else', email: 'else@example.invalid' }, paths: Object.keys(files) });
    this.current = await this.snapshot();
    this.onChange?.();
    return this.current;
  }

  private reach(): void {
    if (this.offline) throw new StoreError('offline', 'the store cannot be reached');
  }

  /** Works out every folder's fingerprint for the files as they are now. */
  private async snapshot(): Promise<Head> {
    const blobs = new Map<string, string>();
    const folders = new Map<string, Folder>();
    const children = new Map<string, Map<string, string | null>>([['', new Map()]]);
    for (const path of this.files.keys()) {
      const parts = path.split('/');
      let folder = '';
      parts.forEach((part, index) => {
        const last = index === parts.length - 1;
        children.get(folder)!.set(part, last ? path : null);
        if (!last) {
          folder = folder === '' ? part : `${folder}/${part}`;
          if (!children.has(folder)) children.set(folder, new Map());
        }
      });
    }

    const fingerprintFolder = async (folder: string): Promise<string> => {
      const entries: Entry[] = [];
      for (const [name, filePath] of [...children.get(folder)!].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        if (filePath === null) {
          entries.push({ name, folder: true, fingerprint: await fingerprintFolder(folder === '' ? name : `${folder}/${name}`) });
        } else {
          const text = this.files.get(filePath)!;
          const fingerprint = await fingerprintOf(text);
          blobs.set(fingerprint, text);
          entries.push({ name, folder: false, fingerprint });
        }
      }
      const fingerprint = await fingerprintOf(entries.map((entry) => `${entry.folder ? 'd' : 'f'} ${entry.fingerprint} ${entry.name}`).join('\n'));
      folders.set(fingerprint, { entries });
      return fingerprint;
    };

    const root = await fingerprintFolder('');
    this.blobs = blobs;
    this.folders = folders;
    // Named after the content alone, so that a store loaded again from the same files is in the same state.
    return { commit: `commit-${root}`, root, date: this.now().toISOString() };
  }
}
