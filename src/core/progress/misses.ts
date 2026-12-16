// The misses of the record: every graded attempt at a position that was
// answered wrong, given up or failed, or found only on the board where it was
// to be calculated. The Misses screen lists them, so that a
// position can be found again and practiced.

import type { AttemptLine } from '../record/files.ts';
import { drillOfSet } from '../state/state.ts';
import type { Drill } from '../state/state.ts';
import { sourceName } from '../training/practice.ts';

/** One missed attempt. */
export interface Miss {
  /** What tells this attempt from every other. */
  key: string;
  time: string;
  day: string;
  drill: Drill;
  set: string;
  /** The position's Id; for a random ending position, its FEN. */
  item: string;
  /** The form it was shown in. */
  form: string;
  /** The collection it is from, as Practice names it. */
  collection: string;
  /** What the record noted: the move played, the line that failed, how an ending was lost. */
  note: string;
  ms: number;
  /** For an ending: the moves made, and the shortest mate. */
  moves?: number;
  par?: number;
}

/** The second try of a day is not graded, and its position is listed by its first. */
const COUNTED = new Set(['new', 'review', 'test', 'probe', 'extra']);
/** Calculation's "found on the board" is here too: the exercise was to calculate the position, and that failed. */
const MISSED = new Set(['wrong', 'unknown', 'missed', 'found', 'failed']);

const keyOf = (line: AttemptLine): string => `${line.time} ${line.device} ${line.item}`;

/** The misses among lines of the record, in the order of the lines. */
export function missesOf(lines: readonly AttemptLine[]): Miss[] {
  const misses: Miss[] = [];
  for (const line of lines) {
    const drill = drillOfSet(line.set);
    if (!drill || !COUNTED.has(line.kind) || !MISSED.has(line.result)) continue;
    const moves = Number(line.moves);
    const par = Number(line.par);
    misses.push({
      key: keyOf(line),
      time: line.time,
      day: line.day,
      drill,
      set: line.set,
      item: line.item,
      form: line.form,
      collection: sourceName(drill, line.set).name,
      note: line.note,
      ms: Number(line.ms) || 0,
      ...(drill === 'endings' && line.moves !== '' && Number.isFinite(moves) ? { moves } : {}),
      ...(drill === 'endings' && line.par !== '' && Number.isFinite(par) ? { par } : {}),
    });
  }
  return misses;
}

/** Two lists of misses as one, each attempt once. */
export function joinMisses(...lists: readonly (readonly Miss[])[]): Miss[] {
  const seen = new Set<string>();
  const all: Miss[] = [];
  for (const miss of lists.flat()) {
    if (seen.has(miss.key)) continue;
    seen.add(miss.key);
    all.push(miss);
  }
  return all;
}

export interface MissFilter {
  drill?: Drill | undefined;
  /** The first and the last day, each included, as 2026-12-14. */
  from?: string | undefined;
  to?: string | undefined;
}

export function filterMisses(misses: readonly Miss[], filter: MissFilter): Miss[] {
  return misses.filter(
    (miss) => (filter.drill === undefined || miss.drill === filter.drill) && (!filter.from || miss.day >= filter.from) && (!filter.to || miss.day <= filter.to),
  );
}

export const MISS_COLUMNS = ['time', 'drill', 'collection', 'ms'] as const;
export type MissColumn = (typeof MISS_COLUMNS)[number];
export interface MissOrder {
  by: MissColumn;
  descending: boolean;
}

/** The order the Misses screen opens in: the latest miss first. */
export const LATEST_FIRST: MissOrder = { by: 'time', descending: true };

/** The drills in the order of the session. */
const DRILL_ORDER: Drill[] = ['mates1', 'tactics', 'calc', 'endings'];

/** Misses in the order asked for; those the column does not tell apart, the latest first. */
export function sortMisses(misses: readonly Miss[], order: MissOrder): Miss[] {
  const compare = (a: Miss, b: Miss): number => {
    if (order.by === 'time') return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
    if (order.by === 'ms') return a.ms - b.ms;
    if (order.by === 'drill') return DRILL_ORDER.indexOf(a.drill) - DRILL_ORDER.indexOf(b.drill);
    return a.collection.localeCompare(b.collection);
  };
  const sign = order.descending ? -1 : 1;
  return [...misses].sort((a, b) => sign * compare(a, b) || (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
}
