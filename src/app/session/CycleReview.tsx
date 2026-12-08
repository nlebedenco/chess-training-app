// The look back at the cycle: after the last block of a consolidation
// session, and on the Routine screen for the rest of that day.

import { recallOn } from '../../core/session/guards.ts';
import { cycleReview } from '../../core/session/history.ts';
import type { Training } from '../../core/training/training.ts';

const percent = (share: number): string => `${Math.round(share * 100)}%`;
const hours = (minutes: number): string => `${(minutes / 60).toFixed(1)} h`;

export function CycleReview({ training, day }: { training: Training; day: string }) {
  const config = training.config!;
  const review = cycleReview(training.history(), day, config);
  const recall = recallOn(training.attempts, day, config.routine.guards.recall.over_days);
  const change = review.masteredBefore === undefined ? undefined : review.mastered - review.masteredBefore;
  return (
    <section className="panel">
      <h2>Cycle review</h2>
      <dl className="facts">
        <dt>Training time</dt>
        <dd className="digits">
          {hours(review.activeMinutes)} of about {hours(review.targetMinutes)}, in {review.sessions.length} of {review.of} sessions over {review.days} {review.days === 1 ? 'day' : 'days'}
        </dd>
        <dt>Recall on reviews</dt>
        <dd className="digits">
          {recall.reviews === 0 ? 'no reviews yet' : `${percent(recall.share)} of ${recall.reviews} in the last ${config.routine.guards.recall.over_days} days`} · target {percent(config.routine.scheduler.target_recall)}
        </dd>
        <dt>Positions mastered</dt>
        <dd className="digits">
          {review.mastered}
          {change === undefined ? '' : ` · ${change >= 0 ? '+' : '−'}${Math.abs(change)} since the last cycle`}
        </dd>
        <dt>Mixed test</dt>
        <dd className="digits">
          {review.test.items === 0 ? <span className="muted">Not taken yet</span> : `${percent(review.test.right / review.test.items)} (${review.test.right} of ${review.test.items}) over the last ${review.test.cycles} ${review.test.cycles === 1 ? 'cycle' : 'cycles'}`}
        </dd>
      </dl>
    </section>
  );
}
