// The Lichess puzzle database: one puzzle per line of a table, turned into a
// record of the input format. This is the one converter the project keeps,
// because every new batch of rated puzzles comes through it.
//
// A line holds: PuzzleId, FEN, Moves, Rating, RatingDeviation, Popularity,
// NbPlays, Themes, GameUrl, OpeningTags. The FEN is the position before the
// opponent's move; the moves are that move and then the solution, each as two
// squares.

import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { positionFromFen } from '../chess/position.ts';

export const LICHESS_SOURCE = 'Lichess puzzle database';

export interface LichessPuzzle {
  id: string;
  /** The position the solver sees. */
  fen: string;
  /** The opponent's move that led to it, as two squares. */
  lastMove: string;
  /** The solution in normal notation with move numbers. */
  movetext: string;
  rating: number;
  deviation: number;
  popularity: number;
  themes: string[];
}

/** The puzzle of one line of the table; nothing for the header, an empty line, or a line that does not hold a playable puzzle. */
export function readPuzzle(line: string): LichessPuzzle | undefined {
  const fields = line.split(',');
  if (fields.length < 8 || fields[0] === 'PuzzleId') return undefined;
  const [id, fen, moves, rating, deviation, popularity, , themes] = fields as [string, string, string, string, string, string, string, string];
  const start = positionFromFen(fen);
  if (!start.pos) return undefined;
  const pos = start.pos;
  const [first, ...solution] = moves.split(' ');
  const lead = first === undefined ? undefined : parseUci(first);
  if (!lead || !('from' in lead) || !pos.isLegal(lead) || solution.length === 0) return undefined;
  pos.play(lead);
  const shown = makeFen(pos.toSetup());

  const parts: string[] = [];
  let opens = true;
  for (const text of solution) {
    const move = parseUci(text);
    if (!move || !pos.isLegal(move)) return undefined;
    if (pos.turn === 'white') parts.push(`${pos.fullmoves}.`);
    else if (opens) parts.push(`${pos.fullmoves}...`);
    opens = false;
    parts.push(makeSan(pos, move));
    pos.play(move);
  }
  return {
    id,
    fen: shown,
    lastMove: first!.slice(0, 4),
    movetext: `${parts.join(' ')} *`,
    rating: Number(rating),
    deviation: Number(deviation),
    popularity: Number(popularity),
    themes: themes.split(' ').filter((theme) => theme !== ''),
  };
}

export interface PuzzleFilter {
  /** Themes a puzzle must all have. */
  all: readonly string[];
  /** Themes of which it must have at least one; none given, no such demand. */
  any: readonly string[];
  /** Themes it must not have. */
  none: readonly string[];
  rating: { low: number; high: number };
  minPopularity?: number;
}

/** Whether a line of the table can match, judged from its fields alone, before the position is worked out. */
export function lineMatches(line: string, filter: PuzzleFilter): boolean {
  const fields = line.split(',');
  if (fields.length < 8) return false;
  const rating = Number(fields[3]);
  if (!(rating >= filter.rating.low && rating <= filter.rating.high)) return false;
  if (filter.minPopularity !== undefined && !(Number(fields[5]) >= filter.minPopularity)) return false;
  const themes = new Set(fields[7]!.split(' '));
  return filter.all.every((theme) => themes.has(theme)) && (filter.any.length === 0 || filter.any.some((theme) => themes.has(theme))) && !filter.none.some((theme) => themes.has(theme));
}

/** The puzzle as a record of the input format, for `add` to check, stamp and file. */
export function puzzleRecord(puzzle: LichessPuzzle): string {
  return [
    `[SourceName "${LICHESS_SOURCE}"]`,
    `[SourceRef "${puzzle.id}"]`,
    `[Rating "${puzzle.rating}"]`,
    `[RatingDeviation "${puzzle.deviation}"]`,
    `[Themes "${puzzle.themes.join(' ')}"]`,
    `[LastMove "${puzzle.lastMove}"]`,
    `[FEN "${puzzle.fen}"]`,
    '',
    puzzle.movetext,
    '',
  ].join('\n');
}
