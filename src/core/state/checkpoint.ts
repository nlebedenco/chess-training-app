// The checkpoint (state/): the state written down, so that a device starts
// from it and applies only the record's lines written since. It can always be
// worked out again from the record.
//
//   state/status.yaml            gates, rolling counts and how far the record was applied
//   state/schedule/<set>.csv     one line per position shown, in a file per set file
//   state/history.csv            one line per session: the headline figures

import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { formatRow, formatTable, rowsByName } from '../record/csv.ts';
import { drillOfSet, emptyState } from './state.ts';
import type { ItemState, Tally, TrainingState } from './state.ts';

z.config({ jitless: true });

export const STATUS_PATH = 'state/status.yaml';
export const HISTORY_PATH = 'state/history.csv';
export const SCHEDULE_FOLDER = 'state/schedule';

/** The schedule file of a set file: sets/mates-in-1/polgar.pgn has state/schedule/mates-in-1/polgar.csv. */
export const schedulePath = (set: string): string => `${SCHEDULE_FOLDER}/${set.replace(/\.pgn$/, '')}.csv`;
export const setOfSchedule = (path: string): string => `${path.slice(SCHEDULE_FOLDER.length + 1).replace(/\.csv$/, '')}.pgn`;

export const SCHEDULE_COLUMNS = [
  'item',
  'first',
  'last',
  'seen',
  'streak',
  'result',
  'grade',
  'due',
  'stability',
  'difficulty',
  'reps',
  'lapses',
  'reviewed',
  'scheduled',
  'retired',
  'done',
] as const;

const flag = (value: boolean | undefined): string => (value ? '1' : '');

/** The schedule file of one set file: its positions that were shown, in the order of their Ids. */
export function scheduleText(items: readonly (readonly [string, ItemState])[]): string {
  const sorted = [...items].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return formatTable(
    SCHEDULE_COLUMNS,
    sorted.map(([id, item]) =>
      formatRow([
        id,
        item.first,
        item.last,
        String(item.seen),
        String(item.streak),
        item.result,
        item.grade,
        item.due ?? '',
        item.card ? String(item.card.stability) : '',
        item.card ? String(item.card.difficulty) : '',
        item.card ? String(item.card.reps) : '',
        item.card ? String(item.card.lapses) : '',
        item.card ? item.card.last : '',
        item.card ? String(item.card.scheduled) : '',
        flag(item.retired),
        flag(item.done),
      ]),
    ),
  );
}

/** The positions of a schedule file. A file of a set that belongs to no drill holds nothing. */
export function readSchedule(set: string, text: string): [string, ItemState][] {
  const drill = drillOfSet(set);
  if (!drill) return [];
  return rowsByName(text, SCHEDULE_COLUMNS).map((row) => {
    const item: ItemState = {
      drill,
      set,
      first: row.first,
      last: row.last,
      seen: Number(row.seen),
      streak: Number(row.streak),
      result: row.result,
      grade: row.grade,
    };
    if (row.due !== '') item.due = row.due;
    if (row.reviewed !== '') {
      item.card = {
        stability: Number(row.stability),
        difficulty: Number(row.difficulty),
        reps: Number(row.reps),
        lapses: Number(row.lapses),
        last: row.reviewed,
        scheduled: Number(row.scheduled),
      };
    }
    if (row.retired === '1') item.retired = true;
    if (row.done === '1') item.done = true;
    return [row.item, item];
  });
}

/** The positions of a state by the set file they are in. */
export function itemsBySet(state: TrainingState): Map<string, [string, ItemState][]> {
  const bySet = new Map<string, [string, ItemState][]>();
  for (const entry of state.items) bySet.set(entry[1].set, [...(bySet.get(entry[1].set) ?? []), entry]);
  return bySet;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const statusSchema = z.object({
  version: z.literal(1),
  /** When the checkpoint was written. */
  written: z.string(),
  /** The latest training day it covers. */
  day: z.union([day, z.literal('')]),
  /** The time of the latest record line it covers, per device. */
  through: z.record(z.string(), z.string()),
  /** Sessions counted so far. */
  sessions: z.number().int().min(0),
  mates1_raised: z.boolean(),
  /** Rolling counts: per name, a list of "day results", a 1 for each right result and a 0 for each other. */
  tallies: z.record(z.string(), z.array(z.string())),
  gated: z.record(
    z.string(),
    z.object({
      passed: z.array(day),
      run: z.object({ day, right: z.number(), wrong: z.number(), times: z.array(z.number()), complete: z.boolean() }).optional(),
      /** A passed drill: the day of its latest check, and when it slipped there, the days it has met its gate since. */
      checked: day.optional(),
      slip: z.array(day).optional(),
      /** The tighter time steps it has met since it passed. */
      step: z.number().int().min(1).optional(),
    }),
  ),
  day_ends: z.array(z.object({ day, left: z.record(z.string(), z.number()) })),
  /** What later levels add: kept as it is by a version of the app that does not know it. */
  more: z.record(z.string(), z.unknown()).optional(),
});

export type Status = z.infer<typeof statusSchema>;

function packTallies(tallies: readonly Tally[]): string[] {
  const packed: string[] = [];
  let current = '';
  for (const tally of tallies) {
    if (tally.day !== current) {
      packed.push(`${tally.day} `);
      current = tally.day;
    }
    packed[packed.length - 1] += tally.ok ? '1' : '0';
  }
  return packed;
}

function unpackTallies(packed: readonly string[]): Tally[] {
  return packed.flatMap((entry) => {
    const [on = '', results = ''] = entry.split(' ');
    return [...results].map((result) => ({ day: on, ok: result === '1' }));
  });
}

const HEADER = `# The checkpoint: where training stands as of the record lines named under
# "through". Written by the app at the end of each session; worked out again
# from the record by Rebuild. Not to be edited by hand.
`;

/** The status file for a state. */
export function statusText(state: TrainingState, facts: { written: string; sessions: number }): string {
  const status: Status = {
    version: 1,
    written: facts.written,
    day: state.day,
    through: Object.fromEntries([...state.through].sort()),
    sessions: facts.sessions,
    mates1_raised: state.mates1Raised,
    tallies: Object.fromEntries([...state.tallies].sort().map(([name, tallies]) => [name, packTallies(tallies)])),
    gated: Object.fromEntries(
      [...state.gated].sort().map(([key, drill]) => [key, { passed: drill.passed, ...(drill.run ? { run: { ...drill.run } } : {}), ...(drill.checked === undefined ? {} : { checked: drill.checked }), ...(drill.slip ? { slip: drill.slip } : {}), ...(drill.step ? { step: drill.step } : {}) }]),
    ),
    day_ends: state.dayEnds,
    ...(state.more.size > 0 ? { more: Object.fromEntries([...state.more].sort()) } : {}),
  };
  return HEADER + stringify(status, { lineWidth: 0 });
}

/** The state a status file holds, without the positions; nothing when the file cannot be read. */
export function readStatus(text: string): { state: TrainingState; status: Status } | undefined {
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch {
    return undefined;
  }
  const checked = statusSchema.safeParse(parsed);
  if (!checked.success) return undefined;
  const status = checked.data;
  const state = emptyState();
  state.day = status.day;
  state.mates1Raised = status.mates1_raised;
  for (const [device, time] of Object.entries(status.through)) state.through.set(device, time);
  for (const [name, packed] of Object.entries(status.tallies)) state.tallies.set(name, unpackTallies(packed));
  for (const [key, drill] of Object.entries(status.gated)) state.gated.set(key, { passed: [...drill.passed], ...(drill.run ? { run: { ...drill.run } } : {}), ...(drill.checked === undefined ? {} : { checked: drill.checked }), ...(drill.slip ? { slip: [...drill.slip] } : {}), ...(drill.step ? { step: drill.step } : {}) });
  state.dayEnds = status.day_ends;
  for (const [key, value] of Object.entries(status.more ?? {})) state.more.set(key, value);
  return { state, status };
}

/** The day a status file covers, read without checking the rest of it. */
export const statusDay = (text: string | undefined): string | undefined => (text === undefined ? undefined : /^day: ['"]?(\d{4}-\d{2}-\d{2})/m.exec(text)?.[1]);

// History

export const HISTORY_COLUMNS = [
  'day',
  'session',
  'type',
  'length',
  'active_s',
  'counted',
  'reviews',
  'reviews_right',
  'new_items',
  'mastered',
  'test_items',
  'test_right',
  'calc_new',
  'calc_calculated',
] as const;

export type HistoryLine = Record<(typeof HISTORY_COLUMNS)[number], string>;

export const readHistory = (text: string | undefined): HistoryLine[] => (text === undefined ? [] : rowsByName(text, HISTORY_COLUMNS));

export const historyText = (lines: readonly HistoryLine[]): string =>
  formatTable(
    HISTORY_COLUMNS,
    [...lines].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).map((line) => formatRow(HISTORY_COLUMNS.map((column) => line[column]))),
  );
