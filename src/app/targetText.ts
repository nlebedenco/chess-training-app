// What a timed drill asks of a day's run, in words.

import type { Gate } from '../core/state/state.ts';

/** What a run must show for its day to count: "96% right with an average under 1.5 s". */
export function targetText(gate: Gate): string {
  const time = gate.averageSeconds !== undefined ? ` with an average under ${gate.averageSeconds} s` : gate.medianSeconds !== undefined ? ` with a median under ${gate.medianSeconds} s` : '';
  return `${Math.round(gate.correct * 100)}% right${time}`;
}
