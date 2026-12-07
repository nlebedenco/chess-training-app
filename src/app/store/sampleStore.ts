// A made-up data store for trying the app while developing it: the files of
// sample-data/, held in this browser and changed only by this browser. It is
// loaded only when the app is served for development and is not in the
// published app.

import { MemoryProvider } from '../../core/store/memoryProvider.ts';

const KEY = 'chess-training.sample-store';
let provider: Promise<MemoryProvider> | undefined;

async function load(): Promise<MemoryProvider> {
  let files: Record<string, string> | undefined;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved !== null) files = JSON.parse(saved) as Record<string, string>;
  } catch {
    files = undefined;
  }
  if (!files) {
    files = {};
    const sources = import.meta.glob('/sample-data/**/*', { query: '?raw', import: 'default' });
    for (const [path, read] of Object.entries(sources)) {
      files[path.slice('/sample-data/'.length)] = ((await read()) as string).replaceAll('\r\n', '\n');
    }
  }
  const store = new MemoryProvider(files);
  store.onChange = () => localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(store.files)));
  return store;
}

/** The one made-up store of this page. */
export const sampleProvider = (): Promise<MemoryProvider> => (provider ??= load());

/** Puts the made-up store back to the files of sample-data/. */
export function resetSampleStore(): void {
  localStorage.removeItem(KEY);
  provider = undefined;
}
