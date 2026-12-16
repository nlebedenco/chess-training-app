// Vision beyond the squares: the levels and their drills, which run comes when,
// and the items of levels 2 to 4, all made by the app from geometry.
//
//   2. Lines: a diagonal or a rank named by its end squares; tap its squares in order.
//   3. Reach: a piece list as text and one yes-or-no question.
//   4. Hidden knight routes: start and target named, no board; key in each jump.

import { attacks } from 'chessops/attacks';
import { Board } from 'chessops/board';
import type { Color, Piece, Role, Square } from 'chessops/types';
import { makeSquare, squareFile, squareRank } from 'chessops/util';
import type { Blocks, Config, Routine, VisionDrill } from '../config/schema.ts';
import type { VisionLine } from '../record/files.ts';
import type { PlanOptions, SessionType } from '../session/plan.ts';
import { stepOf, tacticsOf } from '../state/levels.ts';
import { daysPassed, gateOf, hasPassed, hasSlipped, settled } from '../state/state.ts';
import type { TrainingState } from '../state/state.ts';
import { RUN_NAMES as SQUARE_NAMES, SQUARE_RUNS } from './squares.ts';
import type { Side } from './squares.ts';

export type { VisionDrill };

/** One run of the Vision block: a drill, from one side where the side matters. */
export interface VisionRun {
  drill: VisionDrill;
  side: Side | '';
}

/** The levels that are built, lowest first, each with its drills in the order they take turns. */
export const VISION_LEVELS: VisionRun[][] = [
  SQUARE_RUNS,
  [
    { drill: 'diagonals', side: 'white' },
    { drill: 'diagonals', side: 'black' },
    { drill: 'ranks', side: 'white' },
    { drill: 'ranks', side: 'black' },
  ],
  [{ drill: 'reach', side: '' }],
  [{ drill: 'hidden-knight', side: '' }],
];

/** The drills by name, whatever the side. */
export const DRILL_NAMES: Record<VisionDrill, string> = {
  find: 'Find square',
  name: 'Name square',
  colors: 'Square colors',
  diagonals: 'Diagonals',
  ranks: 'Ranks',
  reach: 'Reach',
  'hidden-knight': 'Hidden knight routes',
};

export const LEVEL_NAMES = ['Squares', 'Lines', 'Reach', 'Hidden knight routes'];

/** How many Vision levels the routine has: the parts of its Vision settings that have a gate of their own. Not all of them are built. */
export const visionLevelCount = (routine: Routine): number =>
  Object.values(routine.vision).filter((part) => typeof part === 'object' && part !== null && 'gate' in part).length;

/** The level at which the Knight routes block retires: hidden knight routes, counted from 0. */
const HIDDEN_KNIGHT_LEVEL = 3;

export const runKey = (run: VisionRun): string => (run.side === '' ? run.drill : `${run.drill}:${run.side}`);

export const RUN_NAMES: Record<string, string> = {
  ...SQUARE_NAMES,
  'diagonals:white': "Diagonals, White's side",
  'diagonals:black': "Diagonals, Black's side",
  'ranks:white': "Ranks, White's side",
  'ranks:black': "Ranks, Black's side",
  reach: 'Reach',
  'hidden-knight': 'Hidden knight routes',
};

/** A run's name as the title of its screen: the drill, and the side at the bottom where it has one ("Find square: White"). */
export const runTitle = (run: VisionRun): string => `${DRILL_NAMES[run.drill]}${run.side === '' ? '' : `: ${run.side === 'white' ? 'White' : 'Black'}`}`;

/** The level Vision works on, counted from 0: the lowest with a drill not yet passed, or the last one built. */
export function visionLevel(state: TrainingState, routine: Routine): number {
  const open = VISION_LEVELS.findIndex((runs) => runs.some((run) => !hasPassed(state, runKey(run), routine)));
  return open === -1 ? VISION_LEVELS.length - 1 : open;
}

/** Whether the Knight routes block has retired: Vision works on hidden knight routes, or is past them. */
export const knightRetired = (state: TrainingState, routine: Routine): boolean => visionLevel(state, routine) >= HIDDEN_KNIGHT_LEVEL;

/** The minutes of one run of each Vision drill in a session of this type, from the block limits. */
export function drillMinutes(blocks: Blocks, type: SessionType): Record<VisionDrill, number> {
  const minutes = {} as Record<VisionDrill, number>;
  for (const entry of blocks[type]) {
    if (entry.drill !== undefined && entry.minutes !== undefined) minutes[entry.drill] = entry.minutes;
  }
  return minutes;
}

/** The runs made on a day, in the order they were made, each by its drill and side. */
export function runsOn(lines: readonly VisionLine[], day: string): string[] {
  const runs = new Map<number, string>();
  for (const line of lines) {
    if (line.day === day && line.drill !== 'knight') runs.set(Number(line.run), line.side === '' ? line.drill : `${line.drill}:${line.side}`);
  }
  return [...runs].sort((a, b) => a[0] - b[0]).map(([, key]) => key);
}

const runOf = (key: string): VisionRun => {
  const [drill, side = ''] = key.split(':');
  return { drill: drill as VisionDrill, side: side as Side | '' };
};

/** Whether a drill had passed before `day`: what happens on a day does not change that day's block. */
function passedBefore(state: TrainingState, key: string, routine: Routine, day: string): boolean {
  const gate = gateOf(key, routine);
  return gate !== undefined && daysPassed(state, key, routine).filter((passed) => passed < day).length >= gate.days;
}

export interface PlannedRun {
  run: VisionRun;
  /** Why it is in today's block: the current level, a check of a passed drill, or a drill that slipped at its check. */
  reason: 'level' | 'check' | 'slipped';
  /** How long the run lasts on a day of the standard length: the minutes of its drill. */
  minutes: number;
  /** Whether it was made already. */
  done: boolean;
}

/**
 * The Vision block of `day`: the runs already made, given by `done`, then the
 * ones still to come. Each drill of the current level is taken once from each
 * of its sides not yet passed, for the drill's own minutes. Before them, a
 * drill that slipped at a check takes one run; and on a consolidation day
 * passed drills are checked, the one checked longest ago first, for no more
 * than half the time of the level's runs, and one at least.
 */
export function planVision(state: TrainingState, routine: Routine, minutes: Readonly<Record<VisionDrill, number>>, type: SessionType, day: string, done: readonly string[] = []): PlannedRun[] {
  const levels = VISION_LEVELS.findIndex((runs) => runs.some((run) => !passedBefore(state, runKey(run), routine, day)));
  const level = levels === -1 ? VISION_LEVELS.length - 1 : levels;
  const runs = VISION_LEVELS[level]!;
  const open = runs.filter((run) => !passedBefore(state, runKey(run), routine, day));
  const pool = open.length > 0 ? open : runs;
  const earlier = VISION_LEVELS.slice(0, level).flat();
  const isEarlier = (key: string): boolean => earlier.some((run) => runKey(run) === key);

  const plan: PlannedRun[] = done.map((key) => {
    const run = runOf(key);
    return { run, reason: isEarlier(key) ? 'check' : 'level', minutes: minutes[run.drill], done: true };
  });
  const coming = (run: VisionRun, reason: PlannedRun['reason']) => plan.push({ run, reason, minutes: minutes[run.drill], done: false });
  const left = (run: VisionRun): boolean => !done.includes(runKey(run));

  for (const run of earlier) {
    if (left(run) && hasSlipped(state, runKey(run), routine)) coming(run, 'slipped');
  }
  if (type === 'consolidation') {
    const lastSeen = (run: VisionRun): string => {
      const drill = state.gated.get(runKey(run));
      const now = drill ? settled(drill, runKey(run), routine) : undefined;
      return now?.checked ?? now?.passed.at(-1) ?? '';
    };
    const passed = earlier.filter((run) => left(run) && !hasSlipped(state, runKey(run), routine)).sort((a, b) => (lastSeen(a) < lastSeen(b) ? -1 : lastSeen(a) > lastSeen(b) ? 1 : 0));
    // What the earlier levels already take today counts against the checks' time.
    let room = pool.reduce((sum, run) => sum + minutes[run.drill], 0) / 2 - plan.filter((entry) => isEarlier(runKey(entry.run))).reduce((sum, entry) => sum + entry.minutes, 0);
    let none = !plan.some((entry) => isEarlier(runKey(entry.run)));
    for (const run of passed) {
      if (minutes[run.drill] > room && !none) break;
      coming(run, 'check');
      room -= minutes[run.drill];
      none = false;
    }
  }
  for (const run of pool) {
    if (left(run)) coming(run, 'level');
  }
  return plan;
}

/** How long the day's Vision block is on a day of the standard length, in seconds. */
export const visionSeconds = (plan: readonly PlannedRun[]): number => plan.reduce((sum, entry) => sum + entry.minutes, 0) * 60;

/** What the day's plan takes from where the training stands; `done` are the Vision runs already made on `day`. */
export const planOptions = (state: TrainingState, config: Config, day: string, done: readonly string[] = []): PlanOptions => ({
  visionSeconds: (type) => visionSeconds(planVision(state, config.routine, drillMinutes(config.blocks, type), type, day, done)),
  knightRetired: knightRetired(state, config.routine),
  tacticsClosed: tacticsOf(state).started === '',
});

/** The time a drill's answers are measured against, in seconds, at one of its time steps. */
export function targetSeconds(drill: VisionDrill, routine: Routine, step = 0): number {
  const { vision } = routine;
  switch (drill) {
    case 'find':
    case 'name':
    case 'colors': {
      const steps = vision.squares[drill].average_seconds;
      return steps[Math.min(step, steps.length - 1)]!;
    }
    case 'diagonals':
    case 'ranks':
      return vision.lines[drill].median_seconds;
    case 'reach':
      return vision.reach.median_seconds;
    case 'hidden-knight':
      return vision.hidden_knight.median_seconds;
  }
}

/**
 * How often each item of a drill should come up, by what was asked: an item
 * counts more the more often it was missed and the slower it was answered.
 * An item never asked has no entry; `pickWeighted` treats it as somewhat weak.
 */
export function itemWeights(lines: readonly VisionLine[], run: VisionRun, targetMs: number): Map<string, number> {
  const seen = new Map<string, { asked: number; wrong: number; ms: number }>();
  for (const line of lines) {
    if (line.drill !== run.drill || line.side !== run.side) continue;
    const entry = seen.get(line.asked) ?? { asked: 0, wrong: 0, ms: 0 };
    entry.asked += 1;
    if (line.ok !== '1') entry.wrong += 1;
    entry.ms += Number(line.ms);
    seen.set(line.asked, entry);
  }
  const weights = new Map<string, number>();
  for (const [asked, entry] of seen) {
    const slow = Math.min(2, Math.max(0, entry.ms / entry.asked / targetMs - 1));
    weights.set(asked, 1 + (4 * entry.wrong) / entry.asked + slow);
  }
  return weights;
}

/** One of the items: by weight, or evenly when `weights` is left out; never the one just asked. */
export function pickWeighted<T>(items: readonly T[], keyOf: (item: T) => string, random: () => number, previous?: string, weights?: ReadonlyMap<string, number>): T {
  const weightOf = (item: T): number => (keyOf(item) === previous && items.length > 1 ? 0 : weights ? (weights.get(keyOf(item)) ?? 2) : 1);
  const total = items.reduce((sum, item) => sum + weightOf(item), 0);
  let at = random() * total;
  for (const item of items) {
    at -= weightOf(item);
    if (at < 0) return item;
  }
  return items.at(-1)!;
}

// Level 2: lines

export interface BoardLine {
  /** The squares in the order they are to be tapped. */
  squares: Square[];
}

export const lineKey = (line: BoardLine): string => `${makeSquare(line.squares[0]!)}-${makeSquare(line.squares.at(-1)!)}`;

/** Every rank in both directions, or every diagonal of at least `minSquares` squares in both directions. */
export function boardLines(kind: 'diagonals' | 'ranks', minSquares: number): BoardLine[] {
  const lines: Square[][] = [];
  if (kind === 'ranks') {
    for (let rank = 0; rank < 8; rank++) lines.push(Array.from({ length: 8 }, (_, file) => rank * 8 + file));
  } else {
    for (const step of [9, 7]) {
      for (let start = 0; start < 64; start++) {
        const file = squareFile(start);
        const rank = squareRank(start);
        // A diagonal starts on the first rank, or on the edge file it runs away from.
        const starts = step === 9 ? rank === 0 || file === 0 : rank === 0 || file === 7;
        if (!starts) continue;
        const line: Square[] = [];
        for (let square = start; square < 64; square += step) {
          line.push(square);
          if (step === 9 ? squareFile(square) === 7 : squareFile(square) === 0) break;
        }
        if (line.length >= minSquares) lines.push(line);
      }
    }
  }
  return lines.flatMap((squares) => [{ squares }, { squares: [...squares].reverse() }]);
}

// Level 3: reach

export type ReachKind = 'check' | 'attack' | 'defended';

export interface ReachQuestion {
  /** What the record keeps: the step, the pieces, the side to move and the question. */
  asked: string;
  white: string;
  black: string;
  turn: Color;
  question: string;
  answer: boolean;
}

const LETTER: Record<Role, string> = { king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: '' };
const ROLE_NAMES: Record<Role, string> = { king: 'king', queen: 'queen', rook: 'rook', bishop: 'bishop', knight: 'knight', pawn: 'pawn' };
const ORDER: Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
const EXTRA: Role[] = ['queen', 'rook', 'bishop', 'knight', 'pawn'];

const pieceList = (board: Board, color: Color): string =>
  ORDER.flatMap((role) => [...board.pieces(color, role)].map((square) => `${LETTER[role]}${makeSquare(square)}`)).join(' ');

/** Whether a piece of `color` attacks `square`. */
function attackedBy(board: Board, color: Color, square: Square): boolean {
  for (const from of board[color]) {
    const piece = board.get(from)!;
    if (from !== square && attacks(piece, from, board.occupied).has(square)) return true;
  }
  return false;
}

function placement(random: () => number, pieces: number): { board: Board; turn: Color } | undefined {
  const board = Board.empty();
  const free = (): Square => {
    for (;;) {
      const square = Math.floor(random() * 64);
      if (!board.occupied.has(square)) return square;
    }
  };
  const white = free();
  board.set(white, { role: 'king', color: 'white' });
  const black = free();
  if (Math.max(Math.abs(squareFile(white) - squareFile(black)), Math.abs(squareRank(white) - squareRank(black))) <= 1) return undefined;
  board.set(black, { role: 'king', color: 'black' });
  for (let index = 0; index < pieces; index++) {
    const role = EXTRA[Math.floor(random() * EXTRA.length)]!;
    const square = free();
    if (role === 'pawn' && (squareRank(square) === 0 || squareRank(square) === 7)) return undefined;
    board.set(square, { role, color: random() < 0.5 ? 'white' : 'black' });
  }
  const turn: Color = random() < 0.5 ? 'white' : 'black';
  const other: Color = turn === 'white' ? 'black' : 'white';
  // Legal: the side that has just moved cannot have left its king attacked.
  if (attackedBy(board, turn, board.kingOf(other)!)) return undefined;
  return { board, turn };
}

/** A question about a random legal placement of the two kings and `pieces` more pieces, with yes and no about equally likely. */
export function makeReach(random: () => number, pieces: number): ReachQuestion {
  const kinds: ReachKind[] = ['check', 'attack', 'defended'];
  const kind = kinds[Math.floor(random() * kinds.length)]!;
  const wanted = random() < 0.5;
  let fallback: ReachQuestion | undefined;
  for (let round = 0; round < 400; round++) {
    const placed = placement(random, pieces);
    if (!placed) continue;
    const { board, turn } = placed;
    const asked = (question: string): string => `${pieces}p: ${pieceList(board, 'white')} / ${pieceList(board, 'black')} / ${turn === 'white' ? 'w' : 'b'} / ${question}`;
    const sideName = turn === 'white' ? 'White' : 'Black';
    const base = { white: pieceList(board, 'white'), black: pieceList(board, 'black'), turn };
    let made: ReachQuestion;
    if (kind === 'check') {
      const other: Color = turn === 'white' ? 'black' : 'white';
      made = { ...base, asked: asked('check'), question: `${sideName} is to move. Is it check?`, answer: attackedBy(board, other, board.kingOf(turn)!) };
    } else {
      const others = [...board.occupied].filter((square) => kind === 'attack' || board.get(square)!.role !== 'king');
      const from = others[Math.floor(random() * others.length)]!;
      const piece: Piece = board.get(from)!;
      const name = `${ROLE_NAMES[piece.role]} on ${makeSquare(from)}`;
      if (kind === 'defended') {
        made = { ...base, asked: asked(`defended ${makeSquare(from)}`), question: `Is the ${name} defended?`, answer: attackedBy(board, piece.color, from) };
      } else {
        const reach = [...attacks(piece, from, board.occupied)];
        let target: Square;
        if (wanted && reach.length > 0) target = reach[Math.floor(random() * reach.length)]!;
        else {
          do target = Math.floor(random() * 64);
          while (target === from);
        }
        made = { ...base, asked: asked(`attack ${makeSquare(from)} ${makeSquare(target)}`), question: `Does the ${name} attack ${makeSquare(target)}?`, answer: reach.includes(target) };
      }
    }
    if (made.answer === wanted) return made;
    fallback ??= made;
  }
  return fallback!;
}

/** The number of pieces besides the kings that Reach is at. */
export const reachPieces = (state: TrainingState, routine: Routine): number => stepOf(state, 'reach', routine).step;
