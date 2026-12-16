// What the routine's guards say today, in words: shown under the day's plan
// and on the Progress screen.

import type { ReactNode } from 'react';
import type { Routine } from '../../core/config/schema.ts';
import type { Guards } from '../../core/session/guards.ts';
import { GUARDED_DRILLS } from '../../core/state/state.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { withUnit } from '../units.ts';

/** One list item per guard that is active; none when all is well. */
export function guardNotes(guards: Guards, routine: Routine): ReactNode[] {
  const notes: ReactNode[] = [];
  if (guards.recall.active) {
    notes.push(
      <li key="recall">
        Recall guard: recall on reviews is {Math.round(guards.recall.share * 100)}% over the last {routine.guards.recall.over_days} days, below {Math.round(routine.guards.recall.below * 100)}%. The daily limits for new items are halved.
      </li>,
    );
  }
  for (const drill of GUARDED_DRILLS) {
    const backlog = guards.backlog[drill];
    if (!backlog.active) continue;
    notes.push(
      <li key={drill}>
        Backlog guard, {BLOCK_NAMES[drill]}: {backlog.unfinished ? `due reviews were left unfinished ${routine.guards.backlog.unfinished_days} days running` : backlog.limitReviews > 0 ? `${backlog.due} reviews are due` : `${backlog.due} reviews due would take about ${withUnit(Math.round(backlog.estimateSeconds / 60), 'minutes')}`}. No new items until the backlog clears.
      </li>,
    );
  }
  return notes;
}
