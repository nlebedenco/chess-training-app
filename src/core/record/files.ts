// The files of the record (log/) and how changes to each are combined when
// two devices wrote. The app never asks git to merge: it applies its own
// changes on top of the file as the store has it, by a fixed rule per kind.

import { formatRow, formatTable, linesOf, parseRow, rowsByName } from './csv.ts';

/**
 * One line per attempt on a position. A line says everything a replay needs,
 * so the record can be replayed without the set files: `set` is the set file
 * the item is in, `form` how a repeat was shown (as stored when empty, swapped
 * or mirrored), `rating` and `rd` a rated puzzle's rating and its deviation.
 */
export const ATTEMPT_COLUMNS = [
  'time',
  'day',
  'block',
  'kind',
  'set',
  'item',
  'form',
  'result',
  'grade',
  'ms',
  'moves',
  'par',
  'rating',
  'rd',
  'note',
  'device',
] as const;
/** One line per Vision or Knight-route answer. */
export const VISION_COLUMNS = ['time', 'day', 'drill', 'side', 'run', 'gate', 'asked', 'answer', 'ok', 'ms', 'device'] as const;
/** One line per block per sitting. */
export const SESSION_COLUMNS = [
  'day',
  'session',
  'type',
  'length',
  'block',
  'planned_s',
  'planned_items',
  'active_s',
  'started',
  'ended',
  'items',
  'ended_by',
  'device',
  'app',
] as const;

export type AttemptLine = Record<(typeof ATTEMPT_COLUMNS)[number], string>;
export type VisionLine = Record<(typeof VISION_COLUMNS)[number], string>;
export type SessionLine = Record<(typeof SESSION_COLUMNS)[number], string>;

export type RecordKind = 'attempts' | 'vision' | 'sessions';

interface Rule {
  columns: readonly string[];
  /** The columns that say which line this is. Two lines with the same values there are the same line. */
  identity: readonly string[];
  /** The column the lines are ordered by. */
  order: string;
}

const RULES: Record<RecordKind, Rule> = {
  // A line is identified by its time to the millisecond, its device and its item, so nothing is added twice.
  attempts: { columns: ATTEMPT_COLUMNS, identity: ['time', 'device', 'item'], order: 'time' },
  vision: { columns: VISION_COLUMNS, identity: ['time', 'device', 'asked'], order: 'time' },
  // A device's newer version of its own line replaces its older one.
  sessions: { columns: SESSION_COLUMNS, identity: ['day', 'session', 'block', 'started', 'device'], order: 'started' },
};

const two = (value: number): string => String(value).padStart(2, '0');

/** A day as the record writes it, on the device's own clock: 2026-12-07. */
export const dayOf = (date: Date): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** The day `days` after a day (before it, when negative). */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return dayOf(new Date(year, month - 1, date + days));
}

/** Whole days from one day to another. */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string) => {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number];
    return Date.UTC(year, month - 1, date);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

export const attemptsPath = (day: string): string => `log/attempts/${day.slice(0, 7)}/${day.slice(8)}.csv`;
export const visionPath = (day: string): string => `log/vision/${day.slice(0, 7)}/${day.slice(8)}.csv`;
export const sessionsPath = (day: string): string => `log/sessions/${day.slice(0, 7)}.csv`;
/** Your game rating, entered every few months on the Progress screen, or by hand. */
export const RATINGS_PATH = 'log/ratings.csv';

/**
 * When the record was reset, one line each time: the time and the device that did it. A device that finds a
 * line it has not seen drops its copy of the record and whatever of it was still waiting to be sent.
 */
export const RESET_PATH = 'log/reset.csv';
const RESET_COLUMNS = ['time', 'device'] as const;

/** The file with one more reset. */
export const withReset = (text: string | undefined, line: { time: string; device: string }): string => formatTable(RESET_COLUMNS, [...linesOf(text ?? '').slice(1), formatLine(RESET_COLUMNS, line)]);

/**
 * What a reset erases: the record of the training and the checkpoint made from it. The other files under log/ stay:
 * the game ratings, which no training made, and the positions deleted from the sets.
 */
export const RECORD_FOLDERS = ['log/attempts', 'log/vision', 'log/sessions', 'state'] as const;

/**
 * The positions deleted from the sets, one line each: the day it was noted, the position's Id and the set
 * file it was in. A position named here is on no schedule, whatever the record says of it: its attempts stay
 * in the record, and it never comes back for review. `training fix` writes the file when a record is gone
 * from a set file.
 */
export const REMOVED_PATH = 'log/removed.csv';
export const REMOVED_COLUMNS = ['day', 'item', 'set'] as const;
export type RemovedLine = Record<(typeof REMOVED_COLUMNS)[number], string>;

/** The lines of the file of deleted positions; none when there is no file. */
export const removedLines = (text: string | undefined): RemovedLine[] => (text === undefined ? [] : rowsByName(text, REMOVED_COLUMNS).filter((line) => line.item !== ''));

/** The Ids of the deleted positions. */
export const readRemoved = (text: string | undefined): Set<string> => new Set(removedLines(text).map((line) => line.item));

/** The file's text for these lines. */
export const removedText = (lines: readonly RemovedLine[]): string => formatTable(REMOVED_COLUMNS, lines.map((line) => formatLine(REMOVED_COLUMNS, line)));

const DAY_FILE = /^log\/(attempts|vision)\/(\d{4}-\d{2})\/(\d{2})\.csv$/;
const MONTH_FILE = /^log\/sessions\/(\d{4}-\d{2})\.csv$/;

/** What a path under log/ is: which kind of record, and which day or month. */
export function recordFile(path: string): { kind: RecordKind; day?: string; month: string } | undefined {
  const day = DAY_FILE.exec(path);
  if (day) return { kind: day[1] as RecordKind, day: `${day[2]}-${day[3]}`, month: day[2]! };
  const month = MONTH_FILE.exec(path);
  return month ? { kind: 'sessions', month: month[1]! } : undefined;
}

export const formatLine = <K extends string>(columns: readonly K[], line: Record<K, string>): string => formatRow(columns.map((column) => line[column]));

/**
 * A record file with this device's waiting lines applied on top of the file as
 * the store has it: every line from both is kept, in order, and a line that is
 * already there is replaced by the waiting one, never added twice.
 */
export function mergeRecord(kind: RecordKind, stored: string | undefined, waiting: readonly string[]): string {
  const rule = RULES[kind];
  const [header, ...storedLines] = linesOf(stored ?? '');
  // A file written with other columns (an older or newer format) is not this code's to rewrite.
  const columns = header === undefined ? [...rule.columns] : parseRow(header);
  const at = (name: string) => columns.indexOf(name);
  const identityOf = (row: string[]) => rule.identity.map((name) => row[at(name)] ?? '').join('\u0000');

  const rows = new Map<string, { row: string[]; line: string }>();
  for (const line of storedLines) {
    const row = parseRow(line);
    rows.set(identityOf(row), { row, line });
  }
  for (const line of waiting) {
    const ours = parseRow(line);
    // Waiting lines are in this code's columns; the file may have them in another order.
    const row = columns.map((column) => ours[rule.columns.indexOf(column)] ?? '');
    rows.set(identityOf(row), { row, line: formatRow(row) });
  }

  const order = at(rule.order);
  const sorted = [...rows.values()].sort((a, b) => {
    const left = a.row[order] ?? '';
    const right = b.row[order] ?? '';
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return formatTable(
    columns,
    sorted.map((item) => item.line),
  );
}
