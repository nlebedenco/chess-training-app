// Where training stands, worked out from the record. Every figure here follows
// from the record's lines applied in time order, so it can always be rebuilt;
// the checkpoint in state/ is this same state written down, to save the replay.

import type { Config, Routine } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import { makeScheduler } from '../schedule/scheduler.ts';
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

/** The theme a tactics file is filed under. */
export const themeOfSet = (set: string): string | undefined => (set.startsWith('tactics/') ? set.split('/')[1] : undefined);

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
  /** How many of the latest graded attempts in a row were right within the target (endings: Good or better; Calculation: calculated). */
  streak: number;
  /** The result and grade of the latest graded attempt. */
  result: string;
  grade: string;
  /** The day of the next review. Absent when it has none: a retired puzzle, a calculated position. */
  due?: string;
  card?: Card;
  /** A tactics puzzle solved first try within its target: it is not scheduled. */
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
  /** A passed drill that missed its gate at a check: the days it has met the gate since. Absent while it has not slipped. */
  slip?: string[];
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
}

export const rulesOf = (config: Config): Rules => ({ routine: config.routine, scheduler: makeScheduler(config), puzzleRating: config.profile.puzzle_rating });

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
}

/** The gate of a gated drill, by its key. */
export function gateOf(key: string, routine: Routine): Gate | undefined {
  const [drill] = key.split(':') as [string];
  const { vision } = routine;
  switch (drill) {
    case 'knight':
      return { correct: routine.knight.gate.correct, days: routine.knight.gate.days, medianSeconds: routine.knight.gate.median_seconds };
    case 'find':
    case 'name':
    case 'colours':
      return { ...vision.squares.gate, medianSeconds: vision.squares[drill].median_seconds };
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

/** Whether a day's answers meet a gate. */
export function meetsGate(run: Pick<GateRun, 'right' | 'wrong' | 'times'>, gate: Gate): boolean {
  const answers = run.right + run.wrong;
  if (answers === 0 || run.right / answers < gate.correct) return false;
  return gate.medianSeconds === undefined || median(run.times) < gate.medianSeconds * 1000;
}

/**
 * A gated drill as it stands once the run in hand is counted. Until the drill
 * has passed, a run that meets the gate adds its day. Once it has passed, a
 * run is a check: missing the gate there makes the drill slip, and it stays
 * slipped until it has met the gate on the routine's number of days.
 */
export function settled(drill: GatedDrill, key: string, routine: Routine): GatedDrill {
  const next: GatedDrill = { passed: [...drill.passed], ...(drill.checked === undefined ? {} : { checked: drill.checked }), ...(drill.slip ? { slip: [...drill.slip] } : {}) };
  const gate = gateOf(key, routine);
  const { run } = drill;
  if (!run || !gate || !run.complete) return next;
  const met = meetsGate(run, gate);
  if (next.passed.length < gate.days) {
    if (met && !next.passed.includes(run.day)) next.passed.push(run.day);
    return next;
  }
  next.checked = run.day;
  if (!next.slip) {
    if (!met) next.slip = [];
  } else if (met) {
    if (!next.slip.includes(run.day)) next.slip.push(run.day);
    if (next.slip.length >= routine.vision.slipped_pass_days) delete next.slip;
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

/** Whether a passed drill missed its gate at a check and has not made up for it yet. */
export function hasSlipped(state: TrainingState, key: string, routine: Routine): boolean {
  const drill = state.gated.get(key);
  return drill !== undefined && settled(drill, key, routine).slip !== undefined;
}

// Reading the state

/** Mastered: the next review is far enough away and the latest attempts were all right within the target. */
export function isMastered(item: ItemState, today: string, routine: Routine): boolean {
  const { due_in_days, last_right } = routine.scheduler.mastered;
  return item.due !== undefined && item.due >= addDays(today, due_in_days) && item.streak >= last_right;
}

/** The scheduled positions of a drill that are due on `today`, the one longest due first. */
export function dueItems(state: TrainingState, drill: Drill, today: string): [id: string, item: ItemState][] {
  return [...state.items]
    .filter(([, item]) => item.drill === drill && item.due !== undefined && item.due <= today)
    .sort(([leftId, left], [rightId, right]) => (left.due! < right.due! ? -1 : left.due! > right.due! ? 1 : leftId < rightId ? -1 : 1));
}
