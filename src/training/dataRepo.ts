// A clone of the data repo on disk, as the `training` command sees it.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CONFIG_FILES } from '../core/config/schema.ts';
import type { Config } from '../core/config/schema.ts';

/** The file that marks a folder as a data store. */
const MARKER = CONFIG_FILES.profile;

export class DataRepo {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  /** The data store that `folder` is, or is inside of. */
  static find(folder: string): DataRepo | undefined {
    let current = resolve(folder);
    for (;;) {
      if (existsSync(join(current, MARKER))) return new DataRepo(current);
      const parent = dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
  }

  /** The text of a file, by its path in the store with forward slashes; undefined when there is no such file. */
  read(path: string): string | undefined {
    try {
      return readFileSync(join(this.root, path), 'utf8');
    } catch {
      return undefined;
    }
  }

  write(path: string, text: string): void {
    const full = join(this.root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }

  configTexts(): Partial<Record<keyof Config, string>> {
    const texts: Partial<Record<keyof Config, string>> = {};
    for (const key of Object.keys(CONFIG_FILES) as (keyof Config)[]) {
      const text = this.read(CONFIG_FILES[key]);
      if (text !== undefined) texts[key] = text;
    }
    return texts;
  }

  remove(path: string): void {
    rmSync(join(this.root, path), { force: true });
  }

  /** Every file under a folder of the store, as paths in the store in name order. */
  files(folder: string): string[] {
    const found: string[] = [];
    const walk = (full: string, prefix: string) => {
      let entries;
      try {
        entries = readdirSync(full, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const path = prefix + entry.name;
        if (entry.isDirectory()) walk(join(full, entry.name), `${path}/`);
        else found.push(path);
      }
    };
    walk(join(this.root, folder), `${folder}/`);
    return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Every file under sets/, as paths relative to sets/ in name order: set files, and whatever else is there. */
  listSets(): { pgn: string[]; other: string[] } {
    const all = this.files('sets').map((path) => path.slice('sets/'.length));
    return { pgn: all.filter((path) => path.endsWith('.pgn')), other: all.filter((path) => !path.endsWith('.pgn')) };
  }
}
