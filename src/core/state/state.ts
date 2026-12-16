// Where training stands, worked out from the record. Every figure here follows
// from the record's lines applied in time order, so it can always be rebuilt;
// the checkpoint in state/ is this same state written down, to save the replay.

import type { Config, Routine } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import { makeScheduler } from '../schedule/scheduler.ts';
import { themeOfFolder } from '../sets/layout.ts';
import type { Card, Scheduler } from '../schedule/scheduler.ts';

/** The drills that keep a schedule of positions. */
export type Drill = 'mates1' | 'tactics' | 'calc' | 'endings';

const DRILL_OF_FOLDER: Record<string, Drill> = {
  'mates-in-1': 'mates1',
  'own-games': 'tactics',
  tactics: 'tactics',
  'mates-in-2': 'calc',
  'mates-in-3': 'calc',
  'win-material': 'calc',
  endings: 'endings',
};

/** The drill a set file belongs to, by its path under sets/. The benchmark belongs to none: it is never scheduled. */
export const drillOfSet = (set: string): Drill | undefined => DRILL_OF_FOLDER[set.split('/')[0]!];

/** The theme a tactics file is filed under, as Lichess writes it: tactics/discovered-attack/1400-1499.pgn holds discoveredAttack. */
export const themeOfSet = (set: string): string | undefined => (set.startsWith('tactics/') ? themeOfFolder(set.split('/')[1] ?? '') : undefined);

/** The name of an ending by its file: endings/2-rook.pgn is "rook", endings/pawn/1-king-pawn.pgn is "king-pawn". */
export const endingOfSet = (set: string): string =>
  set
    .split('/')
    .at(-1)!
    .replace(/\.pgn$/, '')
    .replace(/^\d+-/, '');

/** What is known about one position that was shown. */
export interface ItemState {
  drill: Drill;
  /** The set file it is in, as a path under sets/. */
  set: string;
  /** The day it was first shown. */
  first: string;
  /** The day of its latest graded attempt. */
  last: string;
  /** Graded attempts so far. */
  seen: number;
  /** How many of the latest graded attempts in a row were right within the target (endings: the grade good or better, "Fair" on screen; Calculation: calculated). */
  streak: number;
  /** The result and grade of the latest graded attempt. */
  result: string;
  grade: string;
  /** The day of the next review. Absent when it has none: a position off the schedule, a calculated position. */
  due?: string;
  card?: Card;
  /** Off the schedule: a tactics puzzle solved first try within its target, or a position that was mastered. */
  retired?: boolean;
  /** A Calculation position that was calculated: it is finished. */
  done?: boolean;
}

/** One result in a rolling count such as "the last 40 new positions". */
export interface Tally {
  day: string;
  ok: boolean;
}

/** The answers of a day that count toward a drill's gate. */
export interface GateRun {
  day: string;
  right: number;
  wrong: number;
  times: number[];
  /** Whether the run was carried through, so that its figures mean something. */
  complete: boolean;
}

/** A drill that is passed by meeting a target on a number of days. */
export interface GatedDrill {
  /** The days on which the target was met. */
  passed: string[];
  run?: GateRun;
  /** A passed drill: the day of its latest run that counted, which is a check. */
  checked?: string;
  /** A passed drill that missed what a check asked: the days it has met it since. Absent while the drill is not back in the daily block. */
  slip?: string[];
  /** How many tighter time steps the drill has met since it passed. Absent while it has met none. */
  step?: number;
}

/** The drills whose due reviews the backlog guard watches. */
export const GUARDED_DRILLS = ['mates1', 'tactics', 'endings'] as const;
export type GuardedDrill = (typeof GUARDED_DRILLS)[number];

/** How many reviews of each guarded drill were still due when a training day was over. */
export interface DayEnd {
  day: string;
  left: Record<string, number>;
}

export interface TrainingState {
  items: Map<string, ItemState>;
  /** Rolling counts by name, oldest result first. */
  tallies: Map<string, Tally[]>;
  /** Vision drills by drill and side ("find:white"), and "knight". */
  gated: Map<string, GatedDrill>;
  /** Whether the daily number of new mates in 1 is raised. */
  mates1Raised: boolean;
  /** The time of the latest line applied, per device. */
  through: Map<string, string>;
  /** The latest training day a line was applied for. */
  day: string;
  /** The latest training days before that one, as many as the backlog guard looks at. */
  dayEnds: DayEnd[];
  /** What the later levels keep, by name: plain values that go into the checkpoint as they are. */
  more: Map<string, unknown>;
}

export const emptyState = (): TrainingState => ({
  items: new Map(),
  tallies: new Map(),
  gated: new Map(),
  mates1Raised: false,
  through: new Map(),
  day: '',
  dayEnds: [],
  more: new Map(),
});

/** What a replay needs besides the lines. */
export interface Rules {
  routine: Routine;
  scheduler: Scheduler;
  /** Where the puzzle rating starts. */
  puzzleRating: { start: number; deviation: number };
  /** The Ids of positions deleted from the sets: they are on no schedule, whatever the record says of them. */
  removed: ReadonlySet<string>;
}

export const rulesOf = (config: Config, removed: ReadonlySet<string> = new Set()): Rules => ({
  routine: config.routine,
  scheduler: makeScheduler(config),
  puzzleRating: config.profile.puzzle_rating,
  removed,
});

// Rolling counts

export const NEW_MATES = 'new:mates1';
export const newCalc = (set: string): string => `new:calc:${set.split('/')[0]}`;
export const newTheme = (theme: string): string => `new:theme:${theme}`;

/** How many results a rolling count keeps: the longest window any rule looks at. */
export function tallyLength(name: string, routine: Routine): number {
  if (name === NEW_MATES) return routine.tactics.start.last;
  if (name.startsWith('new:calc:')) return Math.max(routine.calc.band.last, routine.calc.climb.last);
  if (name.startsWith('new:theme:')) return Math.max(routine.tactics.add_theme.last, routine.tactics.fading.min_puzzles);
  return routine.tactics.start.last;
}

export function count(state: TrainingState, name: string, tally: Tally, routine: Routine): Tally[] {
  const list = [...(state.tallies.get(name) ?? []), tally].slice(-tallyLength(name, routine));
  state.tallies.set(name, list);
  return list;
}

/** The share of right results among the last `last` of a rolling count, and what it rests on. */
export function share(tallies: readonly Tally[] | undefined, last: number): { share: number; results: number; days: number } {
  const window = (tallies ?? []).slice(-last);
  const right = window.filter((tally) => tally.ok).length;
  return { share: window.length === 0 ? 0 : right / window.length, results: window.length, days: new Set(window.map((tally) => tally.day)).size };
}

// Gates

export interface Gate {
  correct: number;
  days: number;
  medianSeconds?: number;
  /** The average time an answer may take, with each answer counted as `capSeconds` at most. */
  averageSeconds?: number;
  capSeconds?: number;
}

const SQUARES = ['find', 'name', 'colors'] as const;
const isSquares = (drill: string): drill is (typeof SQUARES)[number] => (SQUARES as readonly string[]).includes(drill);

/** How many time steps a gated drill has: one, unless its time tightens after it has passed. */
export function stepsOf(key: string, routine: Routine): number {
  const [drill] = key.split(':') as [string];
  return isSquares(drill) ? routine.vision.squares[drill].average_seconds.length : 1;
}

/** The gate of a gated drill, by its key, at one of its time steps: the first is the one the drill passes at. */
export function gateOf(key: string, routine: Routine, step = 0): Gate | undefined {
  const [drill] = key.split(':') as [string];
  const { vision } = routine;
  switch (drill) {
    case 'knight':
      return { correct: routine.knight.gate.correct, days: routine.knight.gate.days, medianSeconds: routine.knight.gate.median_seconds };
    case 'find':
    case 'name':
    case 'colors': {
      const steps = vision.squares[drill].average_seconds;
      return { ...vision.squares.gate, averageSeconds: steps[Math.min(step, steps.length - 1)]!, capSeconds: vision.squares.answer_cap_seconds };
    }
    case 'diagonals':
    case 'ranks':
      return { ...vision.lines.gate, medianSeconds: vision.lines[drill].median_seconds };
    case 'reach':
      return { ...vision.reach.gate, medianSeconds: vision.reach.median_seconds };
    case 'hidden-knight':
      return { ...vision.hidden_knight.gate, medianSeconds: vision.hidden_knight.median_seconds };
    default:
      return undefined;
  }
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The average of times in milliseconds, each counted as `capMs` at most, so that one long pause does not decide it. */
export function average(values: readonly number[], capMs = Infinity): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + Math.min(value, capMs), 0) / values.length;
}

/** Whether a day's answers meet a gate. */
export function meetsGate(run: Pick<GateRun, 'right' | 'wrong' | 'times'>, gate: Gate): boolean {
  const answers = run.right + run.wrong;
  if (answers === 0 || run.right / answers < gate.correct) return false;
  if (gate.averageSeconds !== undefined && average(run.times, (gate.capSeconds ?? Infinity) * 1000) >= gate.averageSeconds * 1000) return false;
  return gate.medianSeconds === undefined || median(run.times) < gate.medianSeconds * 1000;
}

/**
 * A gated drill as it stands once the run in hand is counted. Until the drill
 * has passed, a run that meets the gate at its first time step adds its day.
 * Once it has passed, a run is a check, and a check asks for the next time
 * step while the drill has one left. Meeting it there takes the step. Missing
 * it brings the drill back into the daily block, where it stays until it has
 * met what was asked on the routine's number of days.
 */
export function settled(drill: GatedDrill, key: string, routine: Routine): GatedDrill {
  const last = stepsOf(key, routine) - 1;
  const step = Math.min(drill.step ?? 0, last);
  const next: GatedDrill = {
    passed: [...drill.passed],
    ...(drill.checked === undefined ? {} : { checked: drill.checked }),
    ...(drill.slip ? { slip: [...drill.slip] } : {}),
    ...(step > 0 ? { step } : {}),
  };
  const gate = gateOf(key, routine);
  const { run } = drill;
  if (!run || !gate || !run.complete) return next;
  if (next.passed.length < gate.days) {
    if (meetsGate(run, gate) && !next.passed.includes(run.day)) next.passed.push(run.day);
    return next;
  }
  const asked = Math.min(step + 1, last);
  const met = meetsGate(run, gateOf(key, routine, asked)!);
  next.checked = run.day;
  if (!next.slip) {
    if (!met) next.slip = [];
    else if (asked > 0) next.step = asked;
  } else if (met) {
    if (!next.slip.includes(run.day)) next.slip.push(run.day);
    if (next.slip.length >= routine.vision.slipped_pass_days) {
      delete next.slip;
      if (asked > 0) next.step = asked;
    }
  }
  return next;
}

/** The days on which a drill met its gate, the day in progress included once its run is complete. */
export function daysPassed(state: TrainingState, key: string, routine: Routine): string[] {
  const drill = state.gated.get(key);
  return drill ? settled(drill, key, routine).passed : [];
}

/** Whether a drill has met its gate on as many days as it asks for. */
export function hasPassed(state: TrainingState, key: string, routine: Routine): boolean {
  const gate = gateOf(key, routine);
  return gate !== undefined && daysPassed(state, key, routine).length >= gate.days;
}

/** Whether a passed drill missed what a check asked and has not made up for it yet: it is back in the daily block. */
export function hasSlipped(state: TrainingState, key: string, routine: Routine): boolean {
  const drill = state.gated.get(key);
  return drill !== undefined && settled(drill, key, routine).slip !== undefined;
}

/** The days a drill that is back in the daily block has met what it is asked for. Nothing while it is not back. */
export function daysBack(state: TrainingState, key: string, routine: Routine): string[] | undefined {
  const drill = state.gated.get(key);
  return drill ? settled(drill, key, routine).slip : undefined;
}

/** The time step a drill has met: the first until it takes a tighter one at a check. */
export function stepOf(state: TrainingState, key: string, routine: Routine): number {
  const drill = state.gated.get(key);
  return drill ? (settled(drill, key, routine).step ?? 0) : 0;
}

/** The time step a drill's next run is measured at: the first until it has passed, then the one after the last it met, while there is one. */
export function askedStep(state: TrainingState, key: string, routine: Routine): number {
  if (!hasPassed(state, key, routine)) return 0;
  return Math.min(stepOf(state, key, routine) + 1, stepsOf(key, routine) - 1);
}

// Reading the state

/**
 * Mastered: the latest attempts were all right within the target, and the next review is far enough away.
 * A position leaves the schedule when an attempt makes it mastered (see `applyAttempt`), and it stays
 * mastered from then on, until it is missed or slow in the mixed test. The review date is still looked at
 * for a position that was scheduled before that rule.
 */
export function isMastered(item: ItemState, today: string, routine: Routine): boolean {
  const { due_in_days, last_right } = routine.scheduler.mastered;
  if (item.streak < last_right) return false;
  return item.retired === true || (item.due !== undefined && item.due >= addDays(today, due_in_days));
}

/** Whether a scheduled ending position is a random one: it is known by its FEN, a position of a set file by its Id. */
export const isRandomEnding = (id: string): boolean => id.includes('/');

/** The scheduled positions of a drill that are due on `today`, the one longest due first. */
export function dueItems(state: TrainingState, drill: Drill, today: string): [id: string, item: ItemState][] {
  return [...state.items]
    .filter(([, item]) => item.drill === drill && item.due !== undefined && item.due <= today)
    .sort(([leftId, left], [rightId, right]) => (left.due! < right.due! ? -1 : left.due! > right.due! ? 1 : leftId < rightId ? -1 : 1));
}
