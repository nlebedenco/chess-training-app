// The arrangement of files under sets/ in the data store. Folder and file names
// say what a file holds, so no index file is needed.
//
// The files of a folder are used in an order, and the order is in their names
// by one rule: a file of a set that is not filed by rating begins with a
// number and a dash, as in 1-polgar.pgn and 2-lichess.pgn, and the files are
// taken by that number, the smallest first. A file of a rated set is named by
// its rating range.
//
// Names under sets/ are in lower case: letters, digits, and a dash between the
// words of a name. A theme's folder is its name written that way, so the theme
// Lichess calls discoveredAttack is in tactics/discovered-attack.

export type SetKind =
  | 'mate1'
  | 'mate2'
  | 'mate3'
  | 'own-game'
  | 'ending'
  | 'tactics'
  | 'win-material'
  | 'benchmark'
  | 'opening';

export interface RatingRange {
  low: number;
  high: number;
}

export interface SetFileInfo {
  kind: SetKind;
  /** Path under sets/, with forward slashes. */
  path: string;
  /** Tactics: the theme folder the file is in. */
  theme?: string;
  /** Rated sets: the rating range in the file's name. */
  range?: RatingRange;
}

/** The folder of each kind of set, directly under sets/. */
export const SET_FOLDERS: Record<string, SetKind> = {
  'mates-in-1': 'mate1',
  'mates-in-2': 'mate2',
  'mates-in-3': 'mate3',
  'own-games': 'own-game',
  endings: 'ending',
  tactics: 'tactics',
  'win-material': 'win-material',
  benchmark: 'benchmark',
  openings: 'opening',
};

/** Rated sets are filed by rating range, and every record needs a Rating. */
export const isRated = (kind: SetKind): boolean => kind === 'tactics' || kind === 'win-material' || kind === 'benchmark';

/** Number of moves of the mate, for the mate sets. */
export const mateMoves = (kind: SetKind): number | undefined => ({ mate1: 1, mate2: 2, mate3: 3 })[kind as string];

/** A theme's folder: its name as Lichess writes it, in lower case with a dash before each word. discoveredAttack is in discovered-attack. */
export const themeFolder = (theme: string): string => theme.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The theme a folder holds, as Lichess writes it: discovered-attack holds discoveredAttack. */
export const themeOfFolder = (folder: string): string => folder.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

const RANGE_FILE = /^(\d+)-(\d+)\.pgn$/;
/** A file that has its place in its folder in its name: a number, a dash, and a name. */
const ORDERED_FILE = /^(\d+)-[a-z0-9]+(-[a-z0-9]+)*\.pgn$/;

/** The number a file's name begins with, which says where it comes in its folder; none for a name without one. */
export function orderOf(path: string): number | undefined {
  const match = ORDERED_FILE.exec(path.split('/').at(-1)!);
  return match ? Number(match[1]) : undefined;
}

/** The order of set files: by folder, and within a folder by the number their names begin with, then by name. */
export function compareSetPaths(a: string, b: string): number {
  const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  if (folder(a) !== folder(b)) return folder(a) < folder(b) ? -1 : 1;
  const [left, right] = [orderOf(a), orderOf(b)];
  if (left !== undefined && right !== undefined && left !== right) return left - right;
  return a < b ? -1 : a > b ? 1 : 0;
}
/** A folder's name: lower-case letters and digits, with a dash between words. */
const FOLDER = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A file's name, written the same way. */
const FILE = /^[a-z0-9]+(-[a-z0-9]+)*\.pgn$/;

export type Classified = { info: SetFileInfo; error?: undefined } | { info?: undefined; error: string };

/** Says what a file under sets/ is, from its path alone. */
export function classifySetFile(path: string): Classified {
  const parts = path.split('/');
  const file = parts.at(-1)!;
  const kind = SET_FOLDERS[parts[0]!];
  if (!kind) return { error: `it is in no set: the folders under sets/ are ${Object.keys(SET_FOLDERS).join(', ')}` };
  if (parts.length < 2 || !file.endsWith('.pgn')) return { error: `it is not a .pgn file in sets/${parts[0]}` };
  if (!parts.slice(0, -1).every((part) => FOLDER.test(part)) || !FILE.test(file)) {
    return { error: 'folder and file names are in lower case: letters, digits, and a dash between words, such as discovered-attack' };
  }

  if (isRated(kind)) {
    const depth = kind === 'tactics' ? 3 : 2;
    if (parts.length !== depth) {
      return {
        error: kind === 'tactics' ? 'a tactics file is sets/tactics/<theme>/<range>.pgn' : `a file of this set is sets/${parts[0]}/<range>.pgn`,
      };
    }
    const match = RANGE_FILE.exec(file);
    if (!match) return { error: 'the file name must be a rating range, such as 1200-1299.pgn' };
    const range = { low: Number(match[1]), high: Number(match[2]) };
    return { info: { kind, path, range, ...(kind === 'tactics' ? { theme: themeOfFolder(parts[1]!) } : {}) } };
  }

  const pawnEnding = kind === 'ending' && parts.length === 3 && parts[1] === 'pawn';
  if (parts.length !== 2 && !pawnEnding) {
    return { error: kind === 'ending' ? 'an ending file is directly in sets/endings or in sets/endings/pawn' : `this set has no sub-folders: the file belongs directly in sets/${parts[0]}` };
  }
  if (!ORDERED_FILE.test(file)) return { error: 'the file name must begin with the number that says where the file comes in its folder, and a dash, such as 1-polgar.pgn' };
  return { info: { kind, path } };
}

/** The range of `width` rating points that holds this rating. */
export function rangeOf(rating: number, width: number): RatingRange {
  const low = Math.floor(rating / width) * width;
  return { low, high: low + width - 1 };
}

export const rangeFileName = (range: RatingRange): string => `${range.low}-${range.high}.pgn`;

/**
 * What `training add` may be given as the place to add to: a set file, or for
 * a rated set its folder, in which case each record goes to the file of its rating.
 */
export type AddTarget =
  | { file: SetFileInfo; folder?: undefined; error?: undefined }
  | { folder: { kind: SetKind; path: string; theme?: string }; file?: undefined; error?: undefined }
  | { error: string; file?: undefined; folder?: undefined };

export function classifyAddTarget(path: string): AddTarget {
  const parts = path.split('/');
  const kind = SET_FOLDERS[parts[0]!];
  if (kind && isRated(kind) && !path.endsWith('.pgn')) {
    if (kind === 'tactics') {
      if (parts.length !== 2 || !FOLDER.test(parts[1]!)) return { error: 'for tactics, name the theme folder in lower case with dashes: tactics/<theme>, such as tactics/discovered-attack' };
      return { folder: { kind, path, theme: themeOfFolder(parts[1]!) } };
    }
    if (parts.length !== 1) return { error: `name the set folder (${parts[0]}) or one of its files` };
    return { folder: { kind, path } };
  }
  const classified = classifySetFile(path);
  return classified.info ? { file: classified.info } : { error: classified.error };
}
