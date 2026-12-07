// The arrangement of files under sets/ in the data store. Folder and file names
// say what a file holds, so no index file is needed.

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

const RANGE_FILE = /^(\d+)-(\d+)\.pgn$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type Classified = { info: SetFileInfo; error?: undefined } | { info?: undefined; error: string };

/** Says what a file under sets/ is, from its path alone. */
export function classifySetFile(path: string): Classified {
  const parts = path.split('/');
  const file = parts.at(-1)!;
  const kind = SET_FOLDERS[parts[0]!];
  if (!kind) return { error: `it is in no set: the folders under sets/ are ${Object.keys(SET_FOLDERS).join(', ')}` };
  if (parts.length < 2 || !file.endsWith('.pgn')) return { error: `it is not a .pgn file in sets/${parts[0]}` };
  if (!parts.every((part) => NAME.test(part))) {
    return { error: 'folder and file names use letters, digits, dots, dashes and underscores only' };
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
    return { info: { kind, path, range, ...(kind === 'tactics' ? { theme: parts[1]! } : {}) } };
  }

  const pawnEnding = kind === 'ending' && parts.length === 3 && parts[1] === 'pawn';
  if (parts.length !== 2 && !pawnEnding) {
    return { error: kind === 'ending' ? 'an ending file is directly in sets/endings or in sets/endings/pawn' : `this set has no sub-folders: the file belongs directly in sets/${parts[0]}` };
  }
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
      if (parts.length !== 2 || !NAME.test(parts[1]!)) return { error: 'for tactics, name the theme folder: tactics/<theme>' };
      return { folder: { kind, path, theme: parts[1]! } };
    }
    if (parts.length !== 1) return { error: `name the set folder (${parts[0]}) or one of its files` };
    return { folder: { kind, path } };
  }
  const classified = classifySetFile(path);
  return classified.info ? { file: classified.info } : { error: classified.error };
}
