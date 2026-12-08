// Today's Vision block as the drills it is made of. Each drill has its own
// minutes in the config, and the block is the drills still open: one that has
// passed leaves it. So the day's lists name each drill with the minutes it
// gets today.

import { DRILL_NAMES, dayNumber, drillMinutes, planVision, visionShares } from '../../core/drills/vision.ts';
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
  const routine = training.config!.routine;
  const runSeconds = routine.vision.run_minutes.quick * 60;
  const total = Math.max(1, Math.round(block.seconds / runSeconds));
  // The runs done today, in the order they were made.
  const runs = new Map<number, VisionDrill>();
  for (const line of training.vision) {
    if (line.day === view.day && line.drill !== 'knight') runs.set(Number(line.run), line.drill as VisionDrill);
  }
  const done = [...runs].sort((a, b) => a[0] - b[0]).map(([, drill]) => drill);
  const plan = planVision(training.state, routine, drillMinutes(training.config!.blocks, view.type), total, view.type, dayNumber(view.day));
  const upcoming = block.ended ? undefined : plan[done.length]?.run.drill;
  return visionShares(plan, done).map((share) => ({
    drill: share.drill,
    name: DRILL_NAMES[share.drill],
    seconds: share.runs * runSeconds,
    usedSeconds: share.done * runSeconds,
    over: block.ended !== undefined || share.done >= share.runs,
    next: share.drill === upcoming,
  }));
}
