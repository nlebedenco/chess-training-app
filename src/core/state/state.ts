// Where training stands, worked out from the record. Every figure here follows
// from the record's lines applied in time order, so it can always be rebuilt;
// the checkpoint in state/ is this same state written down, to save the replay.

import type { Config, Routine } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { isGrade, makeScheduler } from '../schedule/scheduler.ts';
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
}

export const rulesOf = (config: Config): Rules => ({ routine: config.routine, scheduler: makeScheduler(config) });

// Rolling counts

export const NEW_MATES = 'new:mates1';
export const newCalc = (set: string): string => `new:calc:${set.split('/')[0]}`;
export const newTheme = (theme: string): string => `new:theme:${theme}`;

/** How many results a rolling count keeps: the longest window any rule looks at. */
function tallyLength(name: string, routine: Routine): number {
  if (name === NEW_MATES) return routine.tactics.start.last;
  if (name.startsWith('new:calc:')) return Math.max(routine.calc.band.last, routine.calc.climb.last);
  if (name.startsWith('new:theme:')) return Math.max(routine.tactics.add_theme.last, routine.tactics.fading.min_puzzles);
  return routine.tactics.start.last;
}

function count(state: TrainingState, name: string, tally: Tally, routine: Routine): Tally[] {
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

/** The days on which a drill met its gate, the day in progress included once its run is complete. */
export function daysPassed(state: TrainingState, key: string, routine: Routine): string[] {
  const drill = state.gated.get(key);
  const gate = gateOf(key, routine);
  if (!drill || !gate) return [];
  const { run } = drill;
  return run && run.complete && !drill.passed.includes(run.day) && meetsGate(run, gate) ? [...drill.passed, run.day] : drill.passed;
}

/** Whether a drill has met its gate on as many days as it asks for. */
export function hasPassed(state: TrainingState, key: string, routine: Routine): boolean {
  const gate = gateOf(key, routine);
  return gate !== undefined && daysPassed(state, key, routine).length >= gate.days;
}

/** Closes the run of an earlier day: it counts if it met the gate. */
function settle(drill: GatedDrill, key: string, routine: Routine): void {
  const gate = gateOf(key, routine);
  const { run } = drill;
  if (run && gate && run.complete && !drill.passed.includes(run.day) && meetsGate(run, gate)) drill.passed.push(run.day);
  delete drill.run;
}

// Applying the record's lines

const seenBy = (state: TrainingState, device: string, time: string): void => {
  if (time > (state.through.get(device) ?? '')) state.through.set(device, time);
};

/** When the first line of a later day arrives, the day before it is over: what it left undone is noted for the backlog guard. */
function turnDay(state: TrainingState, day: string, rules: Rules): void {
  if (day <= state.day) return;
  if (state.day !== '') {
    const left: Record<string, number> = {};
    for (const drill of GUARDED_DRILLS) left[drill] = 0;
    for (const item of state.items.values()) {
      if (item.due !== undefined && item.due <= state.day && item.drill in left) left[item.drill]! += 1;
    }
    state.dayEnds = [...state.dayEnds, { day: state.day, left }].slice(-rules.routine.guards.backlog.unfinished_days);
  }
  state.day = day;
}

/** `retry` is the ungraded second try, `extra` a fresh ending position, `practice` never reaches the record. */
const GRADED_KINDS = new Set(['new', 'review', 'test', 'probe']);

export function applyAttempt(state: TrainingState, line: AttemptLine, rules: Rules): void {
  seenBy(state, line.device, line.time);
  turnDay(state, line.day, rules);
  const drill = drillOfSet(line.set);
  if (!drill || !GRADED_KINDS.has(line.kind) || line.result === 'skipped') return;

  const known = state.items.get(line.item);
  // A position is graded once a day: a second line, from another device that held the session too, counts like a retry.
  // A line older than the position's latest one was counted before.
  if (known && known.last >= line.day) return;
  const item: ItemState = known ?? { drill, set: line.set, first: line.day, last: line.day, seen: 0, streak: 0, result: '', grade: '' };
  item.set = line.set;
  item.last = line.day;
  item.seen += 1;
  item.result = line.result;
  item.grade = line.grade;
  state.items.set(line.item, item);

  if (drill === 'calc') {
    const calculated = line.result === 'calculated';
    item.streak = calculated ? item.streak + 1 : 0;
    if (calculated) {
      item.done = true;
      delete item.due;
    } else {
      delete item.done;
      item.due = addDays(line.day, rules.routine.calc.return_after_days);
    }
    if (line.kind === 'new') count(state, newCalc(line.set), { day: line.day, ok: calculated }, rules.routine);
    return;
  }

  const grade = isGrade(line.grade) ? line.grade : 'again';
  const inTime = grade === 'good' || grade === 'easy';
  item.streak = inTime ? item.streak + 1 : 0;

  const theme = themeOfSet(line.set);
  // A puzzle solved first try within its target is retired; a missed or slow one goes on the schedule.
  if (theme !== undefined && inTime && (known === undefined || known.retired === true)) {
    item.retired = true;
    delete item.due;
    delete item.card;
  } else {
    delete item.retired;
    const next = rules.scheduler.next(item.card, grade, line.time, line.day);
    item.card = next.card;
    item.due = next.due;
  }

  if (line.kind === 'new' && drill === 'mates1') {
    const tallies = count(state, NEW_MATES, { day: line.day, ok: line.result === 'right' }, rules.routine);
    const limits = rules.routine.mates1.new_per_day;
    const now = share(tallies, rules.routine.tactics.start.last);
    if (now.results >= limits.normal && now.share >= limits.raise_at) state.mates1Raised = true;
    else if (now.share < limits.drop_below) state.mates1Raised = false;
  }
  if (line.kind === 'new' && theme !== undefined) count(state, newTheme(theme), { day: line.day, ok: inTime }, rules.routine);
}

/** The key of a gated drill for a line of the Vision record. */
export const gatedKey = (line: Pick<VisionLine, 'drill' | 'side'>): string => (line.side === '' ? line.drill : `${line.drill}:${line.side}`);

export function applyVision(state: TrainingState, line: VisionLine, rules: Rules): void {
  seenBy(state, line.device, line.time);
  turnDay(state, line.day, rules);
  if (line.gate !== '1') return;
  const key = gatedKey(line);
  const drill = state.gated.get(key) ?? { passed: [] };
  state.gated.set(key, drill);
  if (drill.run && drill.run.day !== line.day) settle(drill, key, rules.routine);
  // A Vision run is written when it is over, so its lines are a whole run. A day of knight routes is whole once its block ended by itself.
  drill.run ??= { day: line.day, right: 0, wrong: 0, times: [], complete: line.drill !== 'knight' };
  if (line.ok === '1') drill.run.right += 1;
  else drill.run.wrong += 1;
  drill.run.times.push(Number(line.ms));
}

/** A session line changes one thing in the state: a day's knight routes count toward the gate once their block ended by itself. */
export function applySession(state: TrainingState, line: SessionLine, _rules: Rules): void {
  if (line.block === 'knight' && ['time', 'count', 'empty'].includes(line.ended_by)) {
    const run = state.gated.get('knight')?.run;
    if (run && run.day === line.day) run.complete = true;
  }
}

/**
 * The state that follows from these lines alone. Each list is in time order
 * already. `onDayEnd` is told when the last line of a training day was
 * applied, with the state as it stood then.
 */
export function replay(
  lines: { attempts: readonly AttemptLine[]; vision: readonly VisionLine[]; sessions: readonly SessionLine[] },
  rules: Rules,
  onDayEnd?: (day: string, state: TrainingState) => void,
  from: TrainingState = emptyState(),
): TrainingState {
  const state = from;
  const all: { time: string; day: string; apply: () => void }[] = [
    ...lines.attempts.map((line) => ({ time: line.time, day: line.day, apply: () => applyAttempt(state, line, rules) })),
    ...lines.vision.map((line) => ({ time: line.time, day: line.day, apply: () => applyVision(state, line, rules) })),
    ...lines.sessions.map((line) => ({ time: line.ended || line.started, day: line.day, apply: () => applySession(state, line, rules) })),
  ];
  all.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  let day = '';
  for (const line of all) {
    if (line.day > day) {
      if (day !== '') onDayEnd?.(day, state);
      day = line.day;
    }
    line.apply();
  }
  if (day !== '') onDayEnd?.(day, state);
  return state;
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
