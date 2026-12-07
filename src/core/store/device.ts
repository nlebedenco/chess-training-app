// The device's own storage, as the rest of the code sees it: a few named
// tables of values by key. In the browser it is IndexedDB; in the tests and
// the `training` command it is memory.

export const TABLES = [
  'meta', // the store's state as last seen, and small settings of this device
  'folders', // each folder's listing, by path
  'files', // each fetched file's fingerprint and, for files kept as text, its text
  'sets', // what was read from each set file, by its path under sets/
  'positions', // each usable position, by set file and place in it
  'ids', // where each position is, by its Id
  'outbox', // changes waiting to be pushed, oldest first
] as const;
export type Table = (typeof TABLES)[number];

export interface Device {
  get<T>(table: Table, key: string): Promise<T | undefined>;
  put(table: Table, key: string, value: unknown): Promise<void>;
  delete(table: Table, key: string): Promise<void>;
  /** The keys that start with `prefix`, in order. */
  keys(table: Table, prefix?: string): Promise<string[]>;
  /** The keys that start with `prefix` and their values, in key order. */
  entries<T>(table: Table, prefix?: string): Promise<[string, T][]>;
  /** Removes every key that starts with `prefix`. */
  deletePrefix(table: Table, prefix: string): Promise<void>;
  /** Empties every table. */
  clear(): Promise<void>;
}

export class MemoryDevice implements Device {
  private readonly tables = new Map<Table, Map<string, unknown>>(TABLES.map((table) => [table, new Map()]));

  async get<T>(table: Table, key: string): Promise<T | undefined> {
    const value = this.tables.get(table)!.get(key);
    return value === undefined ? undefined : (structuredClone(value) as T);
  }

  async put(table: Table, key: string, value: unknown): Promise<void> {
    this.tables.get(table)!.set(key, structuredClone(value));
  }

  async delete(table: Table, key: string): Promise<void> {
    this.tables.get(table)!.delete(key);
  }

  async keys(table: Table, prefix = ''): Promise<string[]> {
    return [...this.tables.get(table)!.keys()].filter((key) => key.startsWith(prefix)).sort();
  }

  async entries<T>(table: Table, prefix = ''): Promise<[string, T][]> {
    const rows = this.tables.get(table)!;
    return (await this.keys(table, prefix)).map((key) => [key, structuredClone(rows.get(key)) as T]);
  }

  async deletePrefix(table: Table, prefix: string): Promise<void> {
    const rows = this.tables.get(table)!;
    for (const key of [...rows.keys()]) if (key.startsWith(prefix)) rows.delete(key);
  }

  async clear(): Promise<void> {
    for (const rows of this.tables.values()) rows.clear();
  }
}
