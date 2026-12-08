// The seam between the app and a data store. Everything the app needs from
// the store is three things: list files with their fingerprints, fetch a file,
// and commit several files at once only if nothing changed in between.
// GitHub is the one real implementation; another can be added if it offers
// the same three things to a browser page.

/** The state of the whole store at one moment. */
export interface Head {
  /** Names this state: a commit. */
  commit: string;
  /** The fingerprint of the store's root folder in this state. */
  root: string;
  /** When this state was written, as an ISO time. */
  date: string;
}

/** One file or folder in a folder's listing. */
export interface Entry {
  name: string;
  folder: boolean;
  /** Changes exactly when the file's content, or anything inside the folder, changes. */
  fingerprint: string;
}

export interface FileChange {
  /** Path in the store, with forward slashes. */
  path: string;
  text: string;
}

export interface Author {
  name: string;
  email: string;
}

export interface StoreInfo {
  /** The store's size as its provider reports it, in kilobytes. */
  sizeKb: number;
  /** When the store was created, as an ISO time. */
  createdAt: string;
}

/** Why a request to the store failed. */
export type StoreErrorKind =
  | 'offline' // the provider could not be reached
  | 'token' // the provider rejected the token
  | 'not-found' // no such store, or the token cannot see it
  | 'empty' // the store exists and has nothing in it
  | 'no-write' // the token may read but not write
  | 'refused' // the commit was refused because the store changed in between
  | 'slow-down' // the provider asked for fewer requests
  | 'other';

export class StoreError extends Error {
  readonly kind: StoreErrorKind;
  /** What the person can do about it, in a sentence for the screen, where the provider can tell. */
  readonly hint: string | undefined;

  constructor(kind: StoreErrorKind, message: string, hint?: string) {
    super(message);
    this.name = 'StoreError';
    this.kind = kind;
    this.hint = hint;
  }
}

export const isStoreError = (error: unknown, kind?: StoreErrorKind): error is StoreError =>
  error instanceof StoreError && (kind === undefined || error.kind === kind);

export interface Provider {
  /** The store's current state. */
  head(): Promise<Head>;
  /** The files and folders directly inside the folder with this fingerprint. */
  list(folder: string): Promise<Entry[]>;
  /** The text of the file with this fingerprint. */
  fetch(file: string): Promise<string>;
  /**
   * Writes the files in one commit on top of `base`. Fails with a `refused`
   * error, and writes nothing, when the store is no longer at `base`.
   */
  commit(base: Head, files: readonly FileChange[], message: string, author: Author): Promise<Head>;
  /** Whether the token may write. Changes nothing a reader of the store can see. */
  canWrite(): Promise<boolean>;
  info(): Promise<StoreInfo>;
}

/** The fingerprint git gives a file's content: what GitHub lists, and what the device computes for files it wrote. */
export async function fingerprintOf(text: string): Promise<string> {
  const content = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${content.length}\0`);
  const bytes = new Uint8Array(header.length + content.length);
  bytes.set(header);
  bytes.set(content, header.length);
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
