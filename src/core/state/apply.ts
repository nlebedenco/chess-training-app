// Applying the record's lines to the state, one at a time and in time order.
// The same functions serve the replay of the whole record and each answer as
// it is given, so the two always agree.

import type { Routine } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { isGrade } from '../schedule/scheduler.ts';
import { endDay, noteDayOfAttempt, noteGraded, noteSession, noteVision, reachStep, startDay } from './levels.ts';
import { GUARDED_DRILLS, NEW_MATES, count, drillOfSet, emptyState, newCalc, newTheme, settled, share, themeOfSet } from './state.ts';
import type { GatedDrill, ItemState, Rules, TrainingState } from './state.ts';

/** The target time of a pattern position, by its set. */
export function targetSecondsOf(set: string, routine: Routine): number {
  if (set.startsWith('mates-in-1/')) return routine.mates1.target_seconds;
  const theme = themeOfSet(set);
  const wave = theme === undefined ? undefined : routine.tactics.waves.find((item) => item.themes.includes(theme));
  return wave?.target_seconds ?? routine.tactics.own_games.target_seconds;
}

/** Counts the run of an earlier day and puts it away. */
function settle(drill: GatedDrill, key: string, routine: Routine): void {
  const next = settled(drill, key, routine);
  drill.passed = next.passed;
  if (next.checked === undefined) delete drill.checked;
  else drill.checked = next.checked;
  if (next.slip === undefined) delete drill.slip;
  else drill.slip = next.slip;
  if (next.step === undefined) delete drill.step;
  else drill.step = next.step;
  delete drill.run;
}

const seenBy = (state: TrainingState, device: string, time: string): void => {
  if (time > (state.through.get(device) ?? '')) state.through.set(device, time);
};

/** When the first line of a later day arrives, the day before it is over: what it left undone is noted, and what follows from it is decided. */
export function turnDay(state: TrainingState, day: string, rules: Rules): void {
  if (day <= state.day) return;
  if (state.day !== '') {
    const left: Record<string, number> = {};
    for (const drill of GUARDED_DRILLS) left[drill] = 0;
    for (const item of state.items.values()) {
      if (item.due !== undefined && item.due <= state.day && item.drill in left) left[item.drill]! += 1;
    }
    state.dayEnds = [...state.dayEnds, { day: state.day, left }].slice(-rules.routine.guards.backlog.unfinished_days);
    endDay(state, rules);
  }
  state.day = day;
  startDay(state, day);
}

/**
 * The state as a session on `today` finds it. While no line of today is
 * written yet, the last training day is not closed in the state itself; this
 * gives the state with that day closed, and leaves the state as it is.
 */
export function stateOn(state: TrainingState, today: string, rules: Rules): TrainingState {
  if (state.day === '' || today <= state.day) return state;
  const view: TrainingState = { ...state, more: structuredClone(state.more), tallies: new Map(state.tallies), dayEnds: [...state.dayEnds] };
  turnDay(view, today, rules);
  return view;
}

/**
 * `retry` is the ungraded second try, and `practice` never reaches the record. `extra` is a random ending
 * position on its first showing: it is graded only when it is failed, see below.
 */
const GRADED_KINDS = new Set(['new', 'review', 'test', 'probe']);

export function applyAttempt(state: TrainingState, line: AttemptLine, rules: Rules): void {
  applyLine(state, line, rules);
  // A position deleted from its set counts as tried, and is on no schedule.
  if (rules.removed.has(line.item)) state.items.delete(line.item);
}

function applyLine(state: TrainingState, line: AttemptLine, rules: Rules): void {
  seenBy(state, line.device, line.time);
  turnDay(state, line.day, rules);
  noteDayOfAttempt(state, line);
  const drill = drillOfSet(line.set);
  // A random ending position that is solved never comes back; a failed one goes on the schedule, and from
  // then on it is reviewed like any other position.
  const failedExtra = line.kind === 'extra' && drill === 'endings' && line.grade === 'again';
  if (!drill || (!GRADED_KINDS.has(line.kind) && !failedExtra) || line.result === 'skipped') return;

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
  const leave = () => {
    item.retired = true;
    delete item.due;
    delete item.card;
  };
  // A puzzle solved first try within its target is never scheduled. A position that is off the schedule
  // and right within its target again, in the mixed test, stays off.
  if (inTime && (known?.retired === true || (theme !== undefined && known === undefined))) {
    leave();
  } else {
    // A missed or slow one goes on the schedule, or back on it.
    delete item.retired;
    const next = rules.scheduler.next(item.card, grade, line.time, line.day);
    const { due_in_days, last_right } = rules.routine.scheduler.mastered;
    // Mastered: the latest attempts were all right within the target, and the next review would be far
    // enough away. The position leaves the schedule, so that the schedule cannot grow without end.
    if (item.streak >= last_right && next.card.scheduled >= due_in_days) leave();
    else {
      item.card = next.card;
      item.due = next.due;
    }
  }

  if (line.kind === 'new' && drill === 'mates1') {
    const tallies = count(state, NEW_MATES, { day: line.day, ok: line.result === 'right' }, rules.routine);
    const limits = rules.routine.mates1.new_per_day;
    const now = share(tallies, rules.routine.tactics.start.last);
    if (now.results >= limits.normal && now.share >= limits.raise_at) state.mates1Raised = true;
    else if (now.share < limits.drop_below) state.mates1Raised = false;
  }
  if (line.kind === 'new' && theme !== undefined) count(state, newTheme(theme), { day: line.day, ok: inTime }, rules.routine);
  noteGraded(state, line, rules, targetSecondsOf(line.set, rules.routine));
}

/** The key of a gated drill for a line of the Vision record. */
export const gatedKey = (line: Pick<VisionLine, 'drill' | 'side'>): string => (line.side === '' ? line.drill : `${line.drill}:${line.side}`);

export function applyVision(state: TrainingState, line: VisionLine, rules: Rules): void {
  seenBy(state, line.device, line.time);
  turnDay(state, line.day, rules);
  noteVision(state, line, rules.routine);
  // A drill that grows in steps counts toward its gate only at its last step.
  const atLastStep = line.drill !== 'reach' || reachStep(line.asked) === rules.routine.vision.reach.pieces.max;
  if (line.gate !== '1' || !atLastStep) return;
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

/**
 * A session line changes two things in the state: a day's knight routes count
 * toward the gate once their block ended by itself, and the day in hand knows
 * its session type and active time.
 */
export function applySession(state: TrainingState, line: SessionLine, rules: Rules): void {
  turnDay(state, line.day, rules);
  noteSession(state, line);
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
  // A state read from a checkpoint may still hold a position that was deleted from its set since.
  for (const id of rules.removed) state.items.delete(id);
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
