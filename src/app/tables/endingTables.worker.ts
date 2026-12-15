// The ending tables of the device, off the main thread: a table takes a few
// seconds to build, and the screen must not freeze meanwhile. A table is built
// the first time a position of its ending is asked about, and kept in the
// browser's storage, so that each device builds it once.

import { buildEndingTable, smallerTables, tableTablebase } from '../../core/drills/endingTables.ts';
import type { EndingTable } from '../../core/drills/endingTables.ts';
import type { TableAnswer } from '../../core/drills/tablebase.ts';

export interface TableRequest {
  id: number;
  fen: string;
}

export type TableReply = { id: number; answer: TableAnswer; error?: undefined } | { id: number; error: string; answer?: undefined };

const DATABASE = 'chess-training-tables';
const STORE = 'tables';
/** Raised when a table's content changes, so that one kept by an older version of the app is built again. */
const VERSION = 1;

interface Kept extends EndingTable {
  version: number;
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('the device storage failed'));
  });

let database: Promise<IDBDatabase> | undefined;
const storage = (): Promise<IDBDatabase> =>
  (database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('the device storage could not be opened'));
  }));

async function kept(letters: string): Promise<EndingTable | undefined> {
  const found = (await done((await storage()).transaction(STORE, 'readonly').objectStore(STORE).get(letters))) as Kept | undefined;
  const size = 16 * 64 ** (letters.length + 1);
  if (found?.version !== VERSION || found.letters !== letters || found.attackerToMove?.length !== size || found.defenderToMove?.length !== size) return undefined;
  return found;
}

async function keep(table: EndingTable): Promise<void> {
  await done((await storage()).transaction(STORE, 'readwrite').objectStore(STORE).put({ ...table, version: VERSION } satisfies Kept, table.letters));
}

const tables = new Map<string, Promise<EndingTable>>();

async function load(letters: string): Promise<EndingTable> {
  // Without storage the table is built again at each start of the app.
  const found = await kept(letters).catch(() => undefined);
  if (found) return found;
  const smaller: EndingTable[] = [];
  for (const name of smallerTables(letters)) smaller.push(await tableOf(name));
  const table = buildEndingTable(letters, smaller);
  void keep(table).catch(() => undefined);
  return table;
}

function tableOf(letters: string): Promise<EndingTable> {
  let table = tables.get(letters);
  if (!table) {
    table = load(letters);
    tables.set(letters, table);
    // A table that could not be built is tried again at the next question.
    table.catch(() => tables.delete(letters));
  }
  return table;
}

const tablebase = tableTablebase(tableOf);

addEventListener('message', (event: MessageEvent<TableRequest>) => {
  const { id, fen } = event.data;
  tablebase.probe(fen).then(
    (answer) => postMessage({ id, answer } satisfies TableReply),
    (error: unknown) => postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies TableReply),
  );
});
