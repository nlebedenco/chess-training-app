// The figures behind the Progress screen: one function per line of the
// routine's "What to watch" table. Each works from what a device holds: the
// state, the record of the last weeks, and the history with a line per session.

import type { Config, Routine } from '../config/schema.ts';
import { parseTable } from '../record/csv.ts';
import { RATINGS_PATH, addDays } from '../record/files.ts';
import type { AttemptLine, VisionLine } from '../record/files.ts';
import { isGradedReview, recallOn } from '../session/guards.ts';
import type { Recall } from '../session/guards.ts';
import { cycleReview } from '../session/history.ts';
import type { CycleReview } from '../session/history.ts';
import type { HistoryLine } from '../state/checkpoint.ts';
import { endingOfSet, isMastered, median, themeOfSet } from '../state/state.ts';
import type { Drill, TrainingState } from '../state/state.ts';

// Training time

export interface SessionTime {
  day: string;
  session: string;
  type: string;
  minutes: number;
  counted: boolean;
}

export interface TrainingTime {
  /** The latest sessions, oldest first. */
  sessions: SessionTime[];
  /** Active minutes a session aims at: the cycle's target over its sessions. */
  sessionTarget: number;
  cycle: CycleReview;
  /** Counted sessions still to come before the next consolidation session. */
  untilConsolidation: number;
}

export function trainingTime(history: readonly HistoryLine[], today: string, config: Config, latest = 12): TrainingTime {
  const every = config.routine.session.consolidation_every;
  const counted = history.filter((line) => line.counted === '1').length;
  const next = counted + 1;
  return {
    sessions: history.slice(-latest).map((line) => ({ day: line.day, session: line.session, type: line.type, minutes: Number(line.active_s) / 60, counted: line.counted === '1' })),
    sessionTarget: config.profile.cycle_target_minutes / every,
    cycle: cycleReview(history, today, config),
    untilConsolidation: (every - (next % every)) % every,
  };
}

// Recall on reviews

export interface RecallTrend {
  recall: Recall;
  /** The same over each week of the window, the oldest first; the first may be shorter. */
  weeks: { from: string; to: string; reviews: number; right: number }[];
  /** The misses: wrong answers, and positions given up with "I don't know". */
  wrong: number;
  unknown: number;
}

export function recallTrend(attempts: readonly AttemptLine[], today: string, routine: Routine): RecallTrend {
  const days = routine.guards.recall.over_days;
  const first = addDays(today, -days + 1);
  const reviews = attempts.filter((line) => isGradedReview(line) && line.day >= first && line.day <= today);
  const weeks: RecallTrend['weeks'] = [];
  for (let to = today; to >= first; to = addDays(to, -7)) {
    const from = addDays(to, -6) < first ? first : addDays(to, -6);
    const mine = reviews.filter((line) => line.day >= from && line.day <= to);
    weeks.unshift({ from, to, reviews: mine.length, right: mine.filter((line) => line.grade !== 'again').length });
  }
  const misses = reviews.filter((line) => line.grade === 'again');
  const unknown = misses.filter((line) => line.result === 'unknown').length;
  return { recall: recallOn(attempts, today, days), weeks, wrong: misses.length - unknown, unknown };
}

// Positions mastered

/** The collection a set file belongs to, as the Progress and Practice screens name it. */
export function collectionOf(set: string): string {
  const theme = themeOfSet(set);
  // A name for the collection, not a path: the theme as Lichess writes it.
  if (theme !== undefined) return `tactics/${theme}`;
  if (set.startsWith('endings/')) return `endings/${endingOfSet(set)}`;
  if (set.startsWith('win-material/') || set.startsWith('benchmark/')) return set.split('/')[0]!;
  // The number a file's name begins with is its place in the folder, not part of the collection's name.
  return set.replace(/\.pgn$/, '').replace(/\/\d+-([^/]*)$/, '/$1');
}

export interface CollectionCount {
  collection: string;
  /** Positions shown at least once. */
  shown: number;
  mastered: number;
}

/** The positions with review dates, by collection: how many were shown and how many of them are mastered. */
export function masteredByCollection(state: TrainingState, today: string, routine: Routine): CollectionCount[] {
  const counts = new Map<string, CollectionCount>();
  for (const item of state.items.values()) {
    // Calculation positions have no review dates; their figures are on the Calculation card.
    if (item.drill === 'calc') continue;
    const collection = collectionOf(item.set);
    const count = counts.get(collection) ?? { collection, shown: 0, mastered: 0 };
    count.shown += 1;
    if (isMastered(item, today, routine)) count.mastered += 1;
    counts.set(collection, count);
  }
  return [...counts.values()].sort((a, b) => (a.collection < b.collection ? -1 : 1));
}

// Calculation

export interface CalcSplit {
  results: number;
  calculated: number;
  found: number;
  /** Missed, or given up. */
  missed: number;
}

/** How the latest new Calculation positions of a set folder went, as far as the device holds their lines. */
export function calcSplit(attempts: readonly AttemptLine[], folder: string, last: number): CalcSplit {
  const mine = attempts.filter((line) => line.block === 'calc' && line.kind === 'new' && line.set.startsWith(`${folder}/`)).slice(-last);
  const calculated = mine.filter((line) => line.result === 'calculated').length;
  const found = mine.filter((line) => line.result === 'found').length;
  return { results: mine.length, calculated, found, missed: mine.length - calculated - found };
}

// Vision

export interface SquareStat {
  asked: number;
  wrong: number;
  /** The median answer time in milliseconds; 0 when the square was never asked. */
  ms: number;
  /** The answer times added up, in milliseconds, each counted as the cap at most: what the drill's average is taken from. */
  total: number;
}

/**
 * What the record of the last weeks says about each square in one square drill, by square index (a1 is 0, h8 is 63).
 * `capMs` is the most an answer counts as in the average, as in the drill's gate.
 */
export function squareStats(lines: readonly VisionLine[], drill: string, side: string, capMs = Infinity): SquareStat[] {
  const times: number[][] = Array.from({ length: 64 }, () => []);
  const wrong = new Array<number>(64).fill(0);
  for (const line of lines) {
    if (line.drill !== drill || line.side !== side) continue;
    const square = squareIndex(line.asked);
    if (square === undefined) continue;
    times[square]!.push(Number(line.ms));
    if (line.ok !== '1') wrong[square]! += 1;
  }
  return times.map((list, square) => ({ asked: list.length, wrong: wrong[square]!, ms: median(list), total: list.reduce((sum, ms) => sum + Math.min(ms, capMs), 0) }));
}

const squareIndex = (name: string): number | undefined => (/^[a-h][1-8]$/.test(name) ? (name.charCodeAt(1) - 49) * 8 + (name.charCodeAt(0) - 97) : undefined);

/** How weak a square is, from 0 (answered right and in time) to 1: by the share missed and by how far over the target it is. */
export function weakness(stat: SquareStat, targetMs: number): number | undefined {
  if (stat.asked === 0) return undefined;
  const missed = stat.wrong / stat.asked;
  const slow = Math.min(1, Math.max(0, stat.ms / targetMs - 1));
  return Math.min(1, Math.max(missed * 2, slow));
}

export interface DrillFigures {
  answers: number;
  right: number;
  /** The median answer time in milliseconds. */
  ms: number;
  /** The days it was practiced on. */
  days: number;
}

/** A Vision or Knight-route drill over the record of the last weeks. */
export function drillFigures(lines: readonly VisionLine[], drill: string, side: string): DrillFigures {
  const mine = lines.filter((line) => line.drill === drill && line.side === side);
  return { answers: mine.length, right: mine.filter((line) => line.ok === '1').length, ms: median(mine.map((line) => Number(line.ms))), days: new Set(mine.map((line) => line.day)).size };
}

// Review load

export const LOAD_DRILLS = ['mates1', 'tactics', 'calc', 'endings'] as const satisfies readonly Drill[];

export interface LoadDay {
  day: string;
  /** Reviews that fall due on this day; on the first day, also everything due earlier and not done. */
  due: Record<(typeof LOAD_DRILLS)[number], number>;
}

/** The reviews due on each of the next days, by block, from the review dates as they stand. */
export function reviewLoad(state: TrainingState, today: string, days = 7): LoadDay[] {
  const load: LoadDay[] = Array.from({ length: days }, (_, offset) => ({ day: addDays(today, offset), due: { mates1: 0, tactics: 0, calc: 0, endings: 0 } }));
  const last = load.at(-1)!.day;
  for (const item of state.items.values()) {
    if (item.due === undefined || item.due > last) continue;
    const at = item.due <= today ? load[0]! : load.find((entry) => entry.day === item.due)!;
    at.due[item.drill] += 1;
  }
  return load;
}

// Game rating

export { RATINGS_PATH };

export interface GameRating {
  date: string;
  rating: number;
  /** Where the figure is from, or anything else you wrote beside it. */
  note: string;
}

/**
 * The game ratings in log/ratings.csv, entered in the app or by hand: a line of column names
 * with `date` and `rating` in it, then one line per entry. Other columns are
 * yours; one named `note` is shown. Lines that cannot be read are reported.
 */
export function readRatings(text: string | undefined): { ratings: GameRating[]; problems: string[] } {
  const ratings: GameRating[] = [];
  const problems: string[] = [];
  if (text === undefined || text.trim() === '') return { ratings, problems };
  const table = parseTable(text);
  const dateAt = table.columns.indexOf('date');
  const ratingAt = table.columns.indexOf('rating');
  const noteAt = table.columns.indexOf('note');
  if (dateAt < 0 || ratingAt < 0) return { ratings, problems: ['the first line has to name the columns, with date and rating among them'] };
  table.rows.forEach((row, index) => {
    const date = (row[dateAt] ?? '').trim();
    const rating = Number((row[ratingAt] ?? '').trim());
    const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
    if (!real) problems.push(`line ${index + 2}: ${date === '' ? 'no date' : `${date} is not a date written as 2026-12-07`}`);
    else if ((row[ratingAt] ?? '').trim() === '' || !Number.isInteger(rating) || rating <= 0) problems.push(`line ${index + 2}: the rating is not a whole number`);
    else ratings.push({ date, rating, note: noteAt < 0 ? '' : (row[noteAt] ?? '').trim() });
  });
  ratings.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { ratings, problems };
}
