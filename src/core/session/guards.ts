// The routine's two guards, worked out from the record: the backlog guard of
// each block with reviews, and the recall guard over all of them.

import type { Routine } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine } from '../record/files.ts';
import { GUARDED_DRILLS, drillOfSet, dueItems, median } from '../state/state.ts';
import type { GuardedDrill, TrainingState } from '../state/state.ts';

export interface Recall {
  reviews: number;
  right: number;
  /** The share answered right; 1 while there are no reviews to judge by. */
  share: number;
}

/** A review with a grade: mates in 1, tactics, own-game positions and endings. Calculation's returns are not graded. */
export const isGradedReview = (line: AttemptLine): boolean => line.kind === 'review' && line.grade !== '';

/** Recall on reviews over the `days` days up to today. */
export function recallOn(attempts: readonly AttemptLine[], today: string, days: number): Recall {
  const from = addDays(today, -days);
  const reviews = attempts.filter((line) => isGradedReview(line) && line.day > from && line.day <= today);
  const right = reviews.filter((line) => line.grade !== 'again').length;
  return { reviews: reviews.length, right, share: reviews.length === 0 ? 1 : right / reviews.length };
}

export interface Backlog {
  active: boolean;
  /** Reviews due today. */
  due: number;
  /** The time they are expected to take, from the median time of a review in the last days. */
  estimateSeconds: number;
  /** That median time of one review, in seconds; 0 while there are no reviews to go by. */
  secondsEach: number;
  /** The most that estimate may be before the guard holds new items back; 0 for a block limited by its positions. */
  limitSeconds: number;
  /** For a block limited by its positions: the most reviews that may be due before the guard holds new items back; 0 otherwise. */
  limitReviews: number;
  /** Whether due reviews were left unfinished on each of the last training days the guard looks at. */
  unfinished: boolean;
}

export interface Guards {
  recall: Recall & { active: boolean };
  backlog: Record<GuardedDrill, Backlog>;
}

/**
 * The guards as they stand today. `limits` gives each guarded block's limit
 * today, its time or its positions; a block that does not run today is judged
 * by its standard limit. The backlog is weighed against whichever the block
 * has: the time the reviews due would take against its time, or their number
 * against its positions.
 */
export function guardsOn(
  state: TrainingState,
  attempts: readonly AttemptLine[],
  today: string,
  routine: Routine,
  limits: Partial<Record<GuardedDrill, { seconds?: number | undefined; positions?: number | undefined }>>,
): Guards {
  const rules = routine.guards;
  const recall = recallOn(attempts, today, rules.recall.over_days);
  const from = addDays(today, -rules.backlog.median_over_days);
  const backlog = {} as Record<GuardedDrill, Backlog>;
  for (const drill of GUARDED_DRILLS) {
    const due = dueItems(state, drill, today).length;
    const times = attempts.filter((line) => isGradedReview(line) && line.day > from && drillOfSet(line.set) === drill).map((line) => Number(line.ms));
    const secondsEach = median(times) / 1000;
    const estimateSeconds = due * secondsEach;
    const limitSeconds = (limits[drill]?.seconds ?? 0) * rules.backlog.share_of_block;
    const limitReviews = limitSeconds > 0 ? 0 : (limits[drill]?.positions ?? 0) * rules.backlog.share_of_block;
    const ends = state.dayEnds.filter((end) => end.day < today).slice(-rules.backlog.unfinished_days);
    const unfinished = ends.length >= rules.backlog.unfinished_days && ends.every((end) => (end.left[drill] ?? 0) > 0);
    const over = (limitSeconds > 0 && estimateSeconds > limitSeconds) || (limitReviews > 0 && due > limitReviews);
    backlog[drill] = { active: over || unfinished, due, estimateSeconds, secondsEach, limitSeconds, limitReviews, unfinished };
  }
  return { recall: { ...recall, active: recall.reviews > 0 && recall.share < rules.recall.below }, backlog };
}

/** A daily limit for new items under the recall guard: halved, and never below the routine's floor. */
export function guardedLimit(limit: number, guards: Guards, routine: Routine): number {
  if (!guards.recall.active) return limit;
  const { new_limit_times, new_limit_min } = routine.guards.recall;
  return Math.min(limit, Math.max(new_limit_min, Math.floor(limit * new_limit_times)));
}
