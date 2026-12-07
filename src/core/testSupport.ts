// Shared by the tests: the made-up data store of the app repo.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The files under sample-data, as a map of path to text. */
export function sampleFiles(): Record<string, string> {
  const root = join(import.meta.dirname, '../../sample-data');
  const files: Record<string, string> = {};
  const walk = (folder: string, prefix: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(folder, entry.name), path);
      else files[path] = readFileSync(join(folder, entry.name), 'utf8').replaceAll('\r\n', '\n');
    }
  };
  walk(root, '');
  return files;
}

/** A source of numbers that looks random and is the same on every run. */
export function seeded(seed = 1): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
