// The number of positions each block has today, for the screens that show it.

import { useEffect, useRef, useState } from 'react';
import type { BlockName } from '../../core/config/schema.ts';
import type { SessionView } from '../../core/session/session.ts';
import { dayTotals } from '../../core/training/totals.ts';
import type { Training } from '../../core/training/training.ts';

/** Worked out again whenever `key` changes. Until the first one is there, nothing is known, and what was known stays until the next one is. */
export function useDayTotals(training: Training, view: SessionView, key: unknown): ReadonlyMap<BlockName, number> | undefined {
  const [totals, setTotals] = useState<ReadonlyMap<BlockName, number>>();
  const latest = useRef(view);
  latest.current = view;
  useEffect(() => {
    let current = true;
    // What cannot be read now leaves the numbers as they are.
    dayTotals(training, latest.current).then(
      (next) => current && setTotals(next),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [training, key]);
  return totals;
}
