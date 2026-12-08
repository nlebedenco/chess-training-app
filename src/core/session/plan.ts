// The day's plan: which blocks run today, in which order, and how long each
// may take. The block list and its limits come from config/blocks.yaml, for a
// day of the standard length; other lengths scale them, and a short day keeps
// only what fits, by the routine's priority.

import type { BlockName, Config } from '../config/schema.ts';

export type SessionType = 'standard' | 'consolidation';

export interface PlannedBlock {
  block: BlockName;
  seconds: number;
  /** The most positions the block shows; none when left out. */
  positions?: number;
  reviewsOnly?: boolean;
}

/** The blocks whose reviews can be taken alone, on a short day. */
const WITH_REVIEWS: readonly BlockName[] = ['mates1', 'tactics'];

function scaled(block: PlannedBlock, factor: number): PlannedBlock {
  return {
    ...block,
    seconds: Math.round(block.seconds * factor),
    ...(block.positions === undefined ? {} : { positions: Math.max(1, Math.round(block.positions * factor)) }),
  };
}

export interface PlanOptions {
  /** How long the Vision block of a session of this type is today, on a day of the standard length: its runs together. */
  visionSeconds(type: SessionType): number;
  /** Once Vision works on hidden knight routes, the Knight routes block is gone. */
  knightRetired?: boolean;
  /** Until Tactics opens it has no block, and its minutes go to Calculation, up to the routine's cap. */
  tacticsClosed?: boolean;
}

/** The blocks of a day of `length` minutes, in the order they run. */
export function planDay(config: Config, type: SessionType, length: number, options: PlanOptions): PlannedBlock[] {
  const { session } = config.routine;
  let blocks: PlannedBlock[] = [];
  for (const entry of config.blocks[type]) {
    if (entry.block === 'vision') {
      // One block, where its first drill is listed, as long as today's runs together.
      if (!blocks.some((block) => block.block === 'vision')) blocks.push({ block: 'vision', seconds: options.visionSeconds(type) });
      continue;
    }
    blocks.push({
      block: entry.block,
      seconds: entry.minutes * 60,
      ...(entry.positions === undefined ? {} : { positions: entry.positions }),
      ...(entry.reviews_only ? { reviewsOnly: true } : {}),
    });
  }

  if (options.knightRetired) blocks = blocks.filter((entry) => entry.block !== 'knight');
  const closed = options.tacticsClosed ? blocks.find((entry) => entry.block === 'tactics') : undefined;
  if (closed) blocks = blocks.filter((entry) => entry !== closed);

  if (length > session.short_day_at_most) {
    // The limits are scaled in proportion; the break stays as it is.
    const factor = length / session.standard_length;
    const day = blocks.map((entry) => (entry.block === 'break' ? entry : scaled(entry, factor)));
    const calc = day.find((entry) => entry.block === 'calc');
    if (closed && calc) {
      const cap = Math.max(calc.seconds, session.calculation_max_minutes * 60);
      calc.seconds = Math.min(cap, calc.seconds + Math.round(closed.seconds * factor));
    }
    return day;
  }

  // A short day: no breaks, and the time is filled in the routine's priority.
  let left = length * 60;
  const given: PlannedBlock[] = [];
  for (const name of session.short_day_priority) {
    if (left <= 0) break;
    const full = blocks.find((entry) => entry.block === name);
    if (!full) continue;
    const reviewsOnly = full.reviewsOnly || WITH_REVIEWS.includes(name);
    const entry: PlannedBlock = { ...full, ...(reviewsOnly ? { reviewsOnly: true } : {}) };
    if (left >= full.seconds) {
      given.push(entry);
      left -= full.seconds;
    } else if (left >= full.seconds * session.short_day_drop_below_share) {
      given.push(scaled(entry, left / full.seconds));
      left = 0;
    } else {
      // Too little for this block: it is dropped, and its time goes to the block before it.
      const before = given.pop();
      if (before) given.push(scaled(before, (before.seconds + left) / before.seconds));
      left = 0;
    }
  }
  // They run in the order of the day, not in the order they were chosen.
  return blocks.flatMap((entry) => given.filter((block) => block.block === entry.block));
}

/** The session number and type of the next session after `counted` counted ones. */
export function sessionAfter(counted: number, config: Config): { number: number; type: SessionType } {
  const number = counted + 1;
  return { number, type: number % config.routine.session.consolidation_every === 0 ? 'consolidation' : 'standard' };
}
