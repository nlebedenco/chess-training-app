// What a timed drill asks of a day's run, in words.

import type { Gate } from '../core/state/state.ts';
import { duration } from './units.ts';

/** What a run must show for its day to count: "96% right with an average under 1.5 s". */
export function targetText(gate: Gate): string {
  const time = gate.averageSeconds !== undefined ? ` with an average under ${duration(gate.averageSeconds)}` : gate.medianSeconds !== undefined ? ` with a median under ${duration(gate.medianSeconds)}` : '';
  return `${Math.round(gate.correct * 100)}% right${time}`;
}
