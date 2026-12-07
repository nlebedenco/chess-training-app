import type { SetReader } from '../../core/store/dataStore.ts';
import type { SetFileRead } from '../../core/sets/readSet.ts';
import type { ReadRequest } from './setReader.worker.ts';

/** A reader of set files that works in a background thread, started on first use. */
export function backgroundSetReader(): SetReader {
  let worker: Worker | undefined;
  let serial = 0;
  const waiting = new Map<number, { resolve: (read: SetFileRead) => void; reject: (error: Error) => void }>();

  const start = (): Worker => {
    const started = new Worker(new URL('./setReader.worker.ts', import.meta.url), { type: 'module' });
    started.onmessage = (event: MessageEvent<{ id: number; read: SetFileRead }>) => {
      waiting.get(event.data.id)?.resolve(event.data.read);
      waiting.delete(event.data.id);
    };
    started.onerror = (event) => {
      for (const request of waiting.values()) request.reject(new Error(event.message || 'a set file could not be read'));
      waiting.clear();
      worker = undefined;
    };
    return started;
  };

  return (path, text, rules) =>
    new Promise((resolve, reject) => {
      worker ??= start();
      serial += 1;
      waiting.set(serial, { resolve, reject });
      worker.postMessage({ id: serial, path, text, rules } satisfies ReadRequest);
    });
}
