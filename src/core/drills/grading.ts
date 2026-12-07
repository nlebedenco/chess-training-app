// The routine's grade table: what an answer is worth to the review scheduler.

import type { Routine } from '../config/schema.ts';
import type { Grade } from '../schedule/scheduler.ts';

/** How an attempt on a pattern position ended. `unknown` is "I don't know": a miss, kept apart from a wrong move. */
export type Answer = 'right' | 'wrong' | 'unknown';

/** Mates in 1, tactics and own-game positions: by the answer and its time against the target. */
export function gradeTimed(answer: Answer, ms: number, targetSeconds: number, rules: Routine['grading']): Grade {
  if (answer !== 'right') return 'again';
  const target = targetSeconds * 1000;
  if (ms > target) return 'hard';
  return ms < target / rules.easy_under_target_divided_by ? 'easy' : 'good';
}

export type EndingResult = 'easy' | 'good' | 'slower' | 'failed' | 'unknown';

/** How an attempt on an ending went. */
export interface EndingPlay {
  /** Whether the task was fulfilled: mate given, or the position brought to a passed, won ending. */
  solved: boolean;
  /** Your moves. */
  moves: number;
  /** The shortest possible number of moves against perfect defence. */
  par: number;
  /** Thinking time over all your moves. */
  ms: number;
}

/** The most moves that still count as Good, and as solved at all. */
export function endingLimits(par: number, rules: Routine['endings']): { good: number; slower: number } {
  return {
    good: Math.floor(Math.max(par + rules.good.par_plus, par * rules.good.par_times)),
    slower: Math.min(Math.floor(par * rules.slower.par_times), rules.slower.max_moves),
  };
}

export function gradeEnding(play: EndingPlay, rules: Routine['endings']): EndingResult {
  const limits = endingLimits(play.par, rules);
  if (!play.solved || play.moves > limits.slower) return 'failed';
  if (play.moves <= play.par && play.ms < play.moves * rules.easy_seconds_per_move * 1000) return 'easy';
  return play.moves <= limits.good ? 'good' : 'slower';
}

export const ENDING_GRADES: Record<EndingResult, Grade> = { easy: 'easy', good: 'good', slower: 'hard', failed: 'again', unknown: 'again' };

/** How a Calculation attempt ended. */
export type CalcResult = 'calculated' | 'found' | 'missed' | 'unknown';
