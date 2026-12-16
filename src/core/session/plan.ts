// The day's plan: which blocks run today, in which order, and what limits
// each. A block has one limit, its time or its number of positions. The block
// list and its limits come from config/blocks.yaml as they stand: a shorter or
// longer day is made by changing them in Settings.

import type { BlockName, Config } from '../config/schema.ts';

export type SessionType = 'standard' | 'consolidation';

export interface PlannedBlock {
  block: BlockName;
  /** The block's time; none when its limit is a number of positions. */
  seconds?: number;
  /** The most positions the block shows; none when its limit is its time. */
  positions?: number;
  reviewsOnly?: boolean;
}

export interface PlanOptions {
  /** How long the Vision block of a session of this type is today: its runs together. */
  visionSeconds(type: SessionType): number;
  /** Once Vision works on hidden knight routes, the Knight routes block is gone. */
  knightRetired?: boolean;
  /** Until Tactics opens it has no block, and its minutes go to Calculation, up to the routine's cap, where both are limited by time. */
  tacticsClosed?: boolean;
}

/** The blocks of the day, in the order they run. */
export function planDay(config: Config, type: SessionType, options: PlanOptions): PlannedBlock[] {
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
      ...(entry.minutes === undefined ? {} : { seconds: entry.minutes * 60 }),
      ...(entry.positions === undefined ? {} : { positions: entry.positions }),
      ...(entry.reviews_only ? { reviewsOnly: true } : {}),
    });
  }

  if (options.knightRetired) blocks = blocks.filter((entry) => entry.block !== 'knight');
  const closed = options.tacticsClosed ? blocks.find((entry) => entry.block === 'tactics') : undefined;
  if (closed) blocks = blocks.filter((entry) => entry !== closed);

  const calc = blocks.find((entry) => entry.block === 'calc');
  if (closed?.seconds !== undefined && calc?.seconds !== undefined) {
    const cap = Math.max(calc.seconds, session.calculation_max_minutes * 60);
    calc.seconds = Math.min(cap, calc.seconds + closed.seconds);
  }
  return blocks;
}

/** The session number and type of the next session after `counted` counted ones. */
export function sessionAfter(counted: number, config: Config): { number: number; type: SessionType } {
  const number = counted + 1;
  return { number, type: number % config.routine.session.consolidation_every === 0 ? 'consolidation' : 'standard' };
}
