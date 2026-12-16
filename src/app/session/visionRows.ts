// Today's Vision block as the drills it is made of. Each drill has its own
// minutes in the config, the length of one run, and is taken once from each
// side still open: a side that has passed leaves the block. So the day's
// lists name each drill with the minutes it gets today.

import { DRILL_NAMES, drillMinutes, planVision, runsOn, visionSeconds } from '../../core/drills/vision.ts';
import type { VisionDrill } from '../../core/drills/vision.ts';
import type { SessionView } from '../../core/session/session.ts';
import type { Training } from '../../core/training/training.ts';

export interface VisionRow {
  drill: VisionDrill;
  name: string;
  /** The seconds its runs take today, and the seconds of those already done. */
  seconds: number;
  usedSeconds: number;
  /** Whether its runs are all done, or the block is over. */
  over: boolean;
  /** Whether the next run is one of its own. */
  next: boolean;
}

export function visionRows(training: Training, view: SessionView): VisionRow[] {
  const block = view.blocks.find((entry) => entry.block === 'vision');
  if (!block) return [];
  const config = training.config!;
  const plan = planVision(training.state, config.routine, drillMinutes(config.blocks, view.type), view.type, view.day, runsOn(training.vision, view.day));
  // A block already started keeps the time it began with: each run is longer or shorter in step.
  const full = visionSeconds(plan);
  const scale = full > 0 && block.seconds !== undefined ? block.seconds / full : 1;
  const upcoming = block.ended ? undefined : plan.find((entry) => !entry.done)?.run.drill;
  // A drill comes where its first run does, the two sides together.
  const rows = new Map<VisionDrill, VisionRow>();
  for (const entry of plan) {
    const { drill } = entry.run;
    const row = rows.get(drill) ?? { drill, name: DRILL_NAMES[drill], seconds: 0, usedSeconds: 0, over: true, next: drill === upcoming };
    const seconds = Math.round(entry.minutes * 60 * scale);
    row.seconds += seconds;
    if (entry.done) row.usedSeconds += seconds;
    else if (block.ended === undefined) row.over = false;
    rows.set(drill, row);
  }
  return [...rows.values()];
}
