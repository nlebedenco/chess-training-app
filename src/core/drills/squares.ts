// Vision level 1: the squares of the board. Squares come at random, the ones
// missed or answered slowly more often, and never the same square twice running.

import type { Square } from 'chessops/types';
import { makeSquare, parseSquare, squareFile, squareRank } from 'chessops/util';
import type { Routine } from '../config/schema.ts';
import type { VisionLine } from '../record/files.ts';
import type { TrainingState } from '../state/state.ts';
import { hasPassed } from '../state/state.ts';

export const SQUARE_DRILLS = ['find', 'name', 'colors'] as const;
export type SquareDrill = (typeof SQUARE_DRILLS)[number];
export type Side = 'white' | 'black';

/** One run of the Vision block: a drill from one side. Square colors has no side. */
export interface VisionRun {
  drill: SquareDrill;
  side: Side | '';
}

/** The runs of level 1 in the order of the routine. */
export const SQUARE_RUNS: VisionRun[] = [
  { drill: 'find', side: 'white' },
  { drill: 'find', side: 'black' },
  { drill: 'name', side: 'white' },
  { drill: 'name', side: 'black' },
  { drill: 'colors', side: '' },
];

export const runKey = (run: VisionRun): string => (run.side === '' ? run.drill : `${run.drill}:${run.side}`);

export const RUN_NAMES: Record<string, string> = {
  'find:white': "Find square, White's side",
  'find:black': "Find square, Black's side",
  'name:white': "Name square, White's side",
  'name:black': "Name square, Black's side",
  colors: 'Square colors',
};

export const isLight = (square: Square): boolean => (squareFile(square) + squareRank(square)) % 2 === 1;

export const targetSeconds = (drill: SquareDrill, routine: Routine): number => routine.vision.squares[drill].average_seconds[0]!;

/**
 * The runs that fill a Vision block of `count` runs: the drills of the level
 * that are not passed yet take turns, so a passed drill's runs go to the ones
 * still open. With every drill passed they all take turns again.
 */
export function planRuns(state: TrainingState, routine: Routine, count: number): VisionRun[] {
  const open = SQUARE_RUNS.filter((run) => !hasPassed(state, runKey(run), routine));
  const pool = open.length > 0 ? open : SQUARE_RUNS;
  return Array.from({ length: count }, (_, index) => pool[index % pool.length]!);
}

/**
 * How often each square should come up, from the answers of the last weeks: a
 * square counts more the more often it was missed and the slower it was answered.
 */
export function squareWeights(lines: readonly VisionLine[], run: VisionRun, targetMs: number): number[] {
  const asked = new Array<number>(64).fill(0);
  const wrong = new Array<number>(64).fill(0);
  const time = new Array<number>(64).fill(0);
  for (const line of lines) {
    if (line.drill !== run.drill || line.side !== run.side) continue;
    const square = parseSquare(line.asked);
    if (square === undefined) continue;
    asked[square]! += 1;
    if (line.ok !== '1') wrong[square]! += 1;
    time[square]! += Number(line.ms);
  }
  return asked.map((count, square) => {
    // A square never asked is treated as somewhat weak, so that it is met soon.
    if (count === 0) return 2;
    const slow = Math.min(2, Math.max(0, time[square]! / count / targetMs - 1));
    return 1 + (4 * wrong[square]!) / count + slow;
  });
}

/** The next square: by weight, or evenly when `weights` is left out; never the one just asked. */
export function pickSquare(random: () => number, previous: Square | undefined, weights?: readonly number[]): Square {
  let total = 0;
  for (let square = 0; square < 64; square++) if (square !== previous) total += weights?.[square] ?? 1;
  let at = random() * total;
  for (let square = 0; square < 64; square++) {
    if (square === previous) continue;
    at -= weights?.[square] ?? 1;
    if (at < 0) return square;
  }
  return previous === 63 ? 62 : 63;
}

export const squareName = makeSquare;
