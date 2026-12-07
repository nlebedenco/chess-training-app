// One line per session with its headline figures, for the long-range charts
// and for counting sessions: a session takes its place in the sequence once
// it reaches the routine's active minutes.

import type { Config, Routine } from '../config/schema.ts';
import { daysBetween } from '../record/files.ts';
import type { AttemptLine, SessionLine } from '../record/files.ts';
import type { HistoryLine } from '../state/checkpoint.ts';
import { isMastered } from '../state/state.ts';
import type { TrainingState } from '../state/state.ts';
import { isGradedReview } from './guards.ts';

/** The history line of a training day, from its lines and the state as it stood when the day was over. */
export function historyLine(
  day: string,
  sessions: readonly SessionLine[],
  attempts: readonly AttemptLine[],
  state: TrainingState,
  routine: Routine,
): HistoryLine | undefined {
  const lines = sessions.filter((line) => line.day === day).sort((a, b) => (a.started < b.started ? -1 : 1));
  const first = lines[0];
  if (!first) return undefined;
  const mine = attempts.filter((line) => line.day === day);
  const active = lines.filter((line) => line.block !== 'break').reduce((sum, line) => sum + Number(line.active_s || 0), 0);
  const reviews = mine.filter(isGradedReview);
  const tests = mine.filter((line) => line.kind === 'test');
  const calcNew = mine.filter((line) => line.kind === 'new' && line.block === 'calc');
  const count = (lines: readonly unknown[]): string => String(lines.length);
  return {
    day,
    session: first.session,
    type: first.type,
    length: first.length,
    active_s: String(active),
    counted: active >= routine.session.counts_after_minutes * 60 ? '1' : '',
    reviews: count(reviews),
    reviews_right: count(reviews.filter((line) => line.grade !== 'again')),
    new_items: count(mine.filter((line) => line.kind === 'new')),
    mastered: count([...state.items.values()].filter((item) => isMastered(item, day, routine))),
    test_items: count(tests),
    test_right: count(tests.filter((line) => line.grade !== 'again')),
    calc_new: count(calcNew),
    calc_calculated: count(calcNew.filter((line) => line.result === 'calculated')),
  };
}

/** Counted sessions before a day. */
export const countedBefore = (history: readonly HistoryLine[], day: string): number => history.filter((line) => line.day < day && line.counted === '1').length;

export interface CycleReview {
  /** The counted sessions of the cycle so far, oldest first. */
  sessions: HistoryLine[];
  /** How many sessions a cycle has. */
  of: number;
  activeMinutes: number;
  targetMinutes: number;
  /** Days from the cycle's first session to its latest. */
  days: number;
  mastered: number;
  /** Positions mastered when the cycle before this one ended; nothing for the first cycle. */
  masteredBefore?: number;
  /** The mixed test over the last cycles the routine looks at. */
  test: { right: number; items: number; cycles: number };
}

/**
 * The cycle that the session of `day` belongs to, from the history: a cycle
 * is five standard sessions and the consolidation session that closes them.
 */
export function cycleReview(history: readonly HistoryLine[], day: string, config: Config): CycleReview {
  const every = config.routine.session.consolidation_every;
  const counted = history.filter((line) => line.counted === '1' && line.day <= day);
  const closes = (line: HistoryLine): boolean => Number(line.session) % every === 0;
  // The cycle in progress starts after the last consolidation session before the latest session.
  const latest = counted.at(-1);
  const before = counted.slice(0, -1);
  const lastClose = before.findLastIndex(closes);
  const sessions = latest ? counted.slice(lastClose + 1) : [];
  const tests = counted.filter((line) => closes(line) && Number(line.test_items) > 0).slice(-config.routine.consolidation.mixed_test.rolling_cycles);
  const first = sessions[0];
  const previous = lastClose >= 0 ? before[lastClose] : undefined;
  return {
    sessions,
    of: every,
    activeMinutes: sessions.reduce((sum, line) => sum + Number(line.active_s), 0) / 60,
    targetMinutes: config.profile.cycle_target_minutes,
    days: first && latest ? daysBetween(first.day, latest.day) + 1 : 0,
    mastered: latest ? Number(latest.mastered) : 0,
    ...(previous ? { masteredBefore: Number(previous.mastered) } : {}),
    test: { right: tests.reduce((sum, line) => sum + Number(line.test_right), 0), items: tests.reduce((sum, line) => sum + Number(line.test_items), 0), cycles: tests.length },
  };
}
