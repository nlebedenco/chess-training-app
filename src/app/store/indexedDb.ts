// The device's storage in the browser: one IndexedDB database with a table
// (object store) per kind of thing, each holding values by a text key.

import { TABLES } from '../../core/store/device.ts';
import type { Device, Table } from '../../core/store/device.ts';

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('the device storage failed'));
  });

const startingWith = (prefix: string): IDBKeyRange | undefined => (prefix === '' ? undefined : IDBKeyRange.bound(prefix, `${prefix}￿`));

export class BrowserDevice implements Device {
  private readonly database: IDBDatabase;

  private constructor(database: IDBDatabase) {
    this.database = database;
  }

  static open(name: string): Promise<BrowserDevice> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        for (const table of TABLES) {
          if (!request.result.objectStoreNames.contains(table)) request.result.createObjectStore(table);
        }
      };
      request.onsuccess = () => resolve(new BrowserDevice(request.result));
      request.onerror = () => reject(request.error ?? new Error('the device storage could not be opened'));
      request.onblocked = () => reject(new Error('the device storage is in use by another tab of the app'));
    });
  }

  get<T>(table: Table, key: string): Promise<T | undefined> {
    return done(this.read(table).get(key)) as Promise<T | undefined>;
  }

  async put(table: Table, key: string, value: unknown): Promise<void> {
    await done(this.write(table).put(value, key));
  }

  async delete(table: Table, key: string): Promise<void> {
    await done(this.write(table).delete(key));
  }

  async keys(table: Table, prefix = ''): Promise<string[]> {
    return (await done(this.read(table).getAllKeys(startingWith(prefix)))) as string[];
  }

  async entries<T>(table: Table, prefix = ''): Promise<[string, T][]> {
    const store = this.read(table);
    const [keys, values] = await Promise.all([done(store.getAllKeys(startingWith(prefix))), done(store.getAll(startingWith(prefix)))]);
    return keys.map((key, index) => [key as string, values[index] as T]);
  }

  async deletePrefix(table: Table, prefix: string): Promise<void> {
    const range = startingWith(prefix);
    await done(range ? this.write(table).delete(range) : this.write(table).clear());
  }

  async clear(): Promise<void> {
    const transaction = this.database.transaction([...TABLES], 'readwrite');
    await Promise.all(TABLES.map((table) => done(transaction.objectStore(table).clear())));
  }

  close(): void {
    this.database.close();
  }

  private read(table: Table): IDBObjectStore {
    return this.database.transaction(table, 'readonly').objectStore(table);
  }

  private write(table: Table): IDBObjectStore {
    return this.database.transaction(table, 'readwrite').objectStore(table);
  }
}
