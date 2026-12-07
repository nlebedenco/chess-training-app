// Review dates. The FSRS method (the ts-fsrs library) turns each grade into the
// next review date; its numbers come from config/scheduler.yaml and the
// routine's target recall and longest gap. Reviews are counted in whole days,
// as the routine does: a position is due on a day, not at a time of day.

import { fsrs, Rating, State } from 'ts-fsrs';
import type { Card as FsrsCard } from 'ts-fsrs';
import type { Config } from '../config/schema.ts';
import { addDays } from '../record/files.ts';

export const GRADES = ['again', 'hard', 'good', 'easy'] as const;
export type Grade = (typeof GRADES)[number];

export const isGrade = (value: string): value is Grade => (GRADES as readonly string[]).includes(value);

/** What the scheduler remembers about one position. */
export interface Card {
  /** How long the memory lasts, in days. */
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  /** The time of the last graded attempt, as the record wrote it. */
  last: string;
  /** Days from the last graded attempt to the next review. */
  scheduled: number;
}

export interface Scheduled {
  card: Card;
  /** The day of the next review. */
  due: string;
}

export interface Scheduler {
  /** The card after a graded attempt at `time` on the device's day `day`. Leave `card` out for a first attempt. */
  next(card: Card | undefined, grade: Grade, time: string, day: string): Scheduled;
}

const RATINGS = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy } as const;

export function makeScheduler(config: Pick<Config, 'routine' | 'scheduler'>): Scheduler {
  const method = fsrs({
    w: config.scheduler.parameters,
    request_retention: config.routine.scheduler.target_recall,
    maximum_interval: config.routine.scheduler.longest_gap_days,
    // No random spread, so that a replay of the record gives the same dates; no steps of minutes, since reviews go by days.
    enable_fuzz: false,
    enable_short_term: false,
  });
  return {
    next(card, grade, time, day) {
      const now = new Date(time);
      const before: FsrsCard = card
        ? {
            due: new Date(Date.parse(card.last) + card.scheduled * 86_400_000),
            stability: card.stability,
            difficulty: card.difficulty,
            scheduled_days: card.scheduled,
            learning_steps: 0,
            reps: card.reps,
            lapses: card.lapses,
            state: State.Review,
            last_review: new Date(card.last),
          }
        : { due: now, stability: 0, difficulty: 0, scheduled_days: 0, learning_steps: 0, reps: 0, lapses: 0, state: State.New };
      const after = method.next(before, now, RATINGS[grade]).card;
      const scheduled = Math.max(1, Math.round(after.scheduled_days));
      return {
        card: { stability: after.stability, difficulty: after.difficulty, reps: after.reps, lapses: after.lapses, last: time, scheduled },
        due: addDays(day, scheduled),
      };
    },
  };
}
