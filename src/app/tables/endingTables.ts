import { TablebaseError } from '../../core/drills/tablebase.ts';
import type { TableAnswer, Tablebase } from '../../core/drills/tablebase.ts';
import type { TableReply, TableRequest } from './endingTables.worker.ts';

/** The ending tables of the device, built and asked in a background thread that is started on first use. */
export function deviceTables(): Tablebase {
  let worker: Worker | undefined;
  let serial = 0;
  const waiting = new Map<number, { resolve: (answer: TableAnswer) => void; reject: (error: Error) => void }>();

  const start = (): Worker => {
    const started = new Worker(new URL('./endingTables.worker.ts', import.meta.url), { type: 'module' });
    started.onmessage = (event: MessageEvent<TableReply>) => {
      const request = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.error !== undefined) request?.reject(new TablebaseError(event.data.error));
      else request?.resolve(event.data.answer);
    };
    started.onerror = (event) => {
      for (const request of waiting.values()) request.reject(new TablebaseError(event.message || 'The tables on this device could not be built.'));
      waiting.clear();
      worker = undefined;
    };
    return started;
  };

  return {
    probe: (fen) =>
      new Promise((resolve, reject) => {
        worker ??= start();
        serial += 1;
        waiting.set(serial, { resolve, reject });
        worker.postMessage({ id: serial, fen } satisfies TableRequest);
      }),
  };
}
