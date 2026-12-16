// Today's session as the record tells it. Every sitting on a block writes one
// line to the session file, when it starts and again when it ends; where the
// session stands follows from today's lines alone, so another device that has
// them knows as much as the one that wrote them.

import type { BlockName, Config } from '../config/schema.ts';
import type { SessionLine } from '../record/files.ts';
import { planDay } from './plan.ts';
import type { PlanOptions, PlannedBlock, SessionType } from './plan.ts';

/** The ways a block is over for the day. A pause, a move to another device and midnight end only a sitting. */
export const FINAL_ENDS = ['time', 'count', 'empty', 'skipped'] as const;
const isFinal = (endedBy: string): boolean => (FINAL_ENDS as readonly string[]).includes(endedBy);

export interface BlockProgress extends PlannedBlock {
  /** Active seconds over all sittings so far. */
  usedSeconds: number;
  /** Positions, runs or routes over all sittings so far. */
  items: number;
  /** How the block ended, once it is over for the day. */
  ended?: string;
}

export interface SessionView {
  day: string;
  number: number;
  type: SessionType;
  /** Whether any sitting was started today. */
  started: boolean;
  blocks: BlockProgress[];
  /** The block that is next or in progress; none when the day's blocks are all over. */
  current?: BlockProgress;
  /** Active seconds of the session so far. */
  activeSeconds: number;
  /** The sitting started last, whoever started it. */
  latest?: SessionLine;
}

const byStart = (lines: readonly SessionLine[]): SessionLine[] => [...lines].sort((a, b) => (a.started < b.started ? -1 : a.started > b.started ? 1 : 0));

/**
 * Calculation's time: its own, plus the minutes Mate in 1 and Tactics left
 * unused whichever way they ended, up to the routine's cap. None when
 * Calculation is limited by its positions; a block limited by its positions
 * has no minutes to leave.
 */
export function calcSeconds(blocks: readonly BlockProgress[], config: Config): number | undefined {
  const calc = blocks.find((block) => block.block === 'calc');
  if (calc?.seconds === undefined) return undefined;
  let freed = 0;
  for (const block of blocks) {
    if ((block.block === 'mates1' || block.block === 'tactics') && block.ended !== undefined && block.seconds !== undefined) freed += Math.max(0, block.seconds - block.usedSeconds);
  }
  const cap = Math.max(calc.seconds, config.routine.session.calculation_max_minutes * 60);
  return Math.min(cap, calc.seconds + Math.round(freed));
}

/**
 * Where today's session stands. `lines` are today's session lines; `otherwise`
 * says what the session would be if none was started yet. `done` counts what
 * a block has done today; without it the counts of the lines are added up.
 */
export function sessionView(
  config: Config,
  day: string,
  lines: readonly SessionLine[],
  otherwise: { number: number; type: SessionType },
  options: PlanOptions,
  done?: (block: BlockName) => number,
): SessionView {
  const today = byStart(lines.filter((line) => line.day === day));
  const first = today[0];
  const number = first ? Number(first.session) : otherwise.number;
  const type: SessionType = first ? (first.type === 'consolidation' ? 'consolidation' : 'standard') : otherwise.type;

  const blocks: BlockProgress[] = planDay(config, type, options).map((planned) => {
    const mine = today.filter((line) => line.block === planned.block);
    const started = mine[0];
    // A block that was started keeps the limits it was started with, whatever the config says now.
    const limits: PlannedBlock = started
      ? {
          block: planned.block,
          ...(started.planned_s === '' ? {} : { seconds: Number(started.planned_s) }),
          ...(started.planned_items === '' ? {} : { positions: Number(started.planned_items) }),
          ...(planned.reviewsOnly ? { reviewsOnly: true } : {}),
        }
      : planned;
    const ended = mine.findLast((line) => isFinal(line.ended_by))?.ended_by;
    return {
      ...limits,
      usedSeconds: mine.reduce((sum, line) => sum + Number(line.active_s || 0), 0),
      items: done ? done(planned.block) : mine.reduce((sum, line) => sum + Number(line.items || 0), 0),
      ...(ended === undefined ? {} : { ended }),
    };
  });

  const calc = blocks.find((block) => block.block === 'calc');
  if (calc && !today.some((line) => line.block === 'calc')) calc.seconds = calcSeconds(blocks, config) ?? calc.seconds;

  const current = blocks.find((block) => block.ended === undefined);
  const latest = today.at(-1);
  return {
    day,
    number,
    type,
    started: today.length > 0,
    blocks,
    ...(current ? { current } : {}),
    // The record of earlier versions has lines for a break, which was no training.
    activeSeconds: today.filter((line) => line.block !== 'break').reduce((sum, line) => sum + Number(line.active_s || 0), 0),
    ...(latest ? { latest } : {}),
  };
}

/** Who has the session: the device whose sitting is the latest in the record. */
export type Holding =
  | { by: 'nobody' }
  /** This device; `open` when its sitting was never closed, as after the app was killed. */
  | { by: 'this'; open: boolean; line: SessionLine }
  /** Another device; `open` when its sitting shows no pause. */
  | { by: 'other'; open: boolean; line: SessionLine };

export function holding(view: SessionView, device: string): Holding {
  const { latest } = view;
  if (!latest) return { by: 'nobody' };
  return { by: latest.device === device ? 'this' : 'other', open: latest.ended === '', line: latest };
}

/** The line that opens a sitting on a block. */
export function openLine(view: SessionView, block: BlockProgress, facts: { started: string; device: string; app: string }): SessionLine {
  return {
    day: view.day,
    session: String(view.number),
    type: view.type,
    // Earlier versions wrote the day length here; a day has none any more, and the column stays for the file's sake.
    length: '',
    block: block.block,
    planned_s: block.seconds === undefined ? '' : String(block.seconds),
    planned_items: block.positions === undefined ? '' : String(block.positions),
    active_s: '0',
    started: facts.started,
    ended: '',
    items: '0',
    ended_by: '',
    device: facts.device,
    app: facts.app,
  };
}

/** The same line once its sitting is over. */
export function closeLine(line: SessionLine, facts: { ended: string; activeSeconds: number; items: number; endedBy: string }): SessionLine {
  return { ...line, ended: facts.ended, active_s: String(Math.round(facts.activeSeconds)), items: String(facts.items), ended_by: facts.endedBy };
}

/** The sittings of a device that were never closed: the app was killed, or midnight passed. */
export const openLines = (lines: readonly SessionLine[], device: string): SessionLine[] => lines.filter((line) => line.device === device && line.ended === '');

export const BLOCK_ORDER: readonly BlockName[] = ['vision', 'knight', 'mates1', 'tactics', 'mixed', 'calc', 'endings'];
