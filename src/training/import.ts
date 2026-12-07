// training import: takes puzzles from the Lichess puzzle database that match
// the themes and the rating range given, turns each into a record of the
// input format, and adds them to a rated set exactly as `add` would.
//
// The database is one file of about 310 MB, renewed by Lichess every month.
// It is downloaded once into .cache/ in the app repo, which git ignores.

import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import { parseSetFile } from '../core/pgn/setFile.ts';
import { tagValue } from '../core/pgn/tags.ts';
import { classifyAddTarget } from '../core/sets/layout.ts';
import { LICHESS_SOURCE, lineMatches, puzzleRecord, readPuzzle } from '../core/sets/lichess.ts';
import type { PuzzleFilter } from '../core/sets/lichess.ts';
import { runAdd } from './add.ts';
import type { DataRepo } from './dataRepo.ts';

export const DATABASE_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
/** The copy of the database on this PC, in the app repo. */
export const DATABASE_FILE = join(import.meta.dirname, '../../.cache/lichess/lichess_db_puzzle.csv.zst');

export interface ImportOptions {
  /** The rated set to add to: tactics/<theme>, win-material or benchmark. */
  target: string;
  /** Themes, separated by commas, that every puzzle must have. */
  theme?: string | undefined;
  /** Themes of which a puzzle must have at least one. */
  anyTheme?: string | undefined;
  /** Themes a puzzle must not have. */
  notTheme?: string | undefined;
  /** The rating range: 1000-1400. */
  rating?: string | undefined;
  count?: string | undefined;
  minPopularity?: string | undefined;
  /** Write the batch to this file instead of adding it. */
  out?: string | undefined;
}

/** The lines of a database file, read as it is unpacked: the whole of it never sits in memory. */
export function databaseLines(file: string): AsyncIterable<string> {
  return createInterface({ input: createReadStream(file).pipe(createZstdDecompress()), crlfDelay: Infinity });
}

/** Downloads the database, to a file beside its place first so that a broken download leaves nothing that looks whole. */
export async function fetchDatabase(file: string, out: (line: string) => void): Promise<void> {
  out(`Downloading ${DATABASE_URL} (about 310 MB) …`);
  const response = await fetch(DATABASE_URL);
  if (!response.ok || !response.body) throw new Error(`Lichess answered ${response.status}`);
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.part`;
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(partial));
  renameSync(partial, file);
  out(`Saved as ${file}`);
}

const list = (text: string | undefined): string[] => (text === undefined ? [] : text.split(',').map((item) => item.trim()).filter((item) => item !== ''));

/** The Lichess puzzle ids already in the set files under a folder of sets/. */
function puzzleIds(repo: DataRepo, folder: string): Set<string> {
  const ids = new Set<string>();
  for (const path of repo.files(`sets/${folder}`)) {
    if (!path.endsWith('.pgn')) continue;
    for (const record of parseSetFile(repo.read(path) ?? '').records) {
      const ref = tagValue(record.tags, 'SourceRef');
      if (ref !== undefined && tagValue(record.tags, 'SourceName') === LICHESS_SOURCE) ids.add(ref);
    }
  }
  return ids;
}

export async function runImport(repo: DataRepo, options: ImportOptions, out: (line: string) => void, lines: AsyncIterable<string>): Promise<number> {
  const fail = (message: string): number => {
    out(`training import: ${message}`);
    out('Nothing was imported.');
    return 1;
  };

  const targetPath = options.target.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^sets\//, '').replace(/\/+$/, '');
  const target = classifyAddTarget(targetPath);
  if (target.error !== undefined) return fail(`${options.target}: ${target.error}`);
  if (!target.folder) return fail('name a rated set: tactics/<theme>, win-material or benchmark. The puzzles are filed by their rating');
  const { kind, theme } = target.folder;

  const range = /^(\d+)-(\d+)$/.exec(options.rating ?? '');
  if (!range || Number(range[1]) > Number(range[2])) return fail('give the rating range with --rating, as in --rating 1000-1400');
  if (options.count === undefined || !/^[1-9]\d*$/.test(options.count)) return fail('give the number of puzzles with --count');
  if (options.minPopularity !== undefined && !/^-?\d+$/.test(options.minPopularity)) return fail(`--min-popularity must be a whole number, not ${options.minPopularity}`);
  const count = Number(options.count);
  const filter: PuzzleFilter = {
    all: [...(theme === undefined ? [] : [theme]), ...list(options.theme)],
    any: list(options.anyTheme),
    none: list(options.notTheme),
    rating: { low: Number(range[1]), high: Number(range[2]) },
    ...(options.minPopularity === undefined ? {} : { minPopularity: Number(options.minPopularity) }),
  };

  // Puzzles already in this set are skipped. The benchmark is kept apart: what is in it goes nowhere else, and the other way round.
  const present = puzzleIds(repo, targetPath);
  const apart = kind === 'benchmark' ? new Set([...puzzleIds(repo, 'tactics'), ...puzzleIds(repo, 'win-material')]) : puzzleIds(repo, 'benchmark');

  const records: string[] = [];
  let skipped = 0;
  let read = 0;
  for await (const line of lines) {
    read += 1;
    if (!lineMatches(line, filter)) continue;
    const id = line.slice(0, line.indexOf(','));
    if (present.has(id) || apart.has(id)) {
      skipped += 1;
      continue;
    }
    const puzzle = readPuzzle(line);
    if (!puzzle) continue;
    present.add(id);
    records.push(puzzleRecord(puzzle));
    if (records.length >= count) break;
  }
  if (records.length === 0) return fail(`no puzzle matched among ${read} lines${skipped > 0 ? `; ${skipped} matching ones are already in the data store` : ''}`);
  const found = `${records.length} ${records.length === 1 ? 'puzzle' : 'puzzles'} taken${records.length < count ? ` (${count} were asked for)` : ''}${skipped > 0 ? `; ${skipped} already in the data store were skipped` : ''}`;
  const text = records.join('\n');

  if (options.out !== undefined) {
    writeFileSync(options.out, text);
    out(`${found}, written to ${options.out}. Nothing was added: look the file over and hand it to training add.`);
    return 0;
  }
  out(found);
  const folder = mkdtempSync(join(tmpdir(), 'training-import-'));
  try {
    const input = join(folder, 'batch.pgn');
    writeFileSync(input, text);
    return runAdd(repo, { target: targetPath, input }, out);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The command as it is run: with the database on disk, downloaded when it is not there or a fresh one is asked for. */
export async function runImportFromDatabase(repo: DataRepo, options: ImportOptions & { refresh?: boolean | undefined }, out: (line: string) => void): Promise<number> {
  try {
    if (options.refresh || !existsSync(DATABASE_FILE)) await fetchDatabase(DATABASE_FILE, out);
  } catch (error) {
    out(`training import: the puzzle database could not be downloaded: ${(error as Error).message}`);
    return 1;
  }
  return runImport(repo, options, out, databaseLines(DATABASE_FILE));
}
