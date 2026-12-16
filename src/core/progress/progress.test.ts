import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/load.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine, VisionLine } from '../record/files.ts';
import type { HistoryLine } from '../state/checkpoint.ts';
import { replay } from '../state/apply.ts';
import { rulesOf } from '../state/state.ts';
import { sampleFiles } from '../testSupport.ts';
import { calcSplit, collectionOf, drillFigures, masteredByCollection, readRatings, recallTrend, reviewLoad, squareStats, trainingTime, weakness } from './progress.ts';

const files = sampleFiles();
const config = loadConfig({
  routine: files['config/routine.yaml'],
  blocks: files['config/blocks.yaml'],
  profile: files['config/profile.yaml'],
  scheduler: files['config/scheduler.yaml'],
}).config!;
const { routine } = config;
const DAY = '2026-12-07';

const attempt = (part: Partial<AttemptLine>): AttemptLine => ({
  time: `${part.day ?? DAY}T18:00:00.000Z`,
  day: DAY,
  block: 'mates1',
  kind: 'new',
  set: 'mates-in-1/1-sample.pgn',
  item: 'a',
  form: '',
  result: 'right',
  grade: 'good',
  ms: '5000',
  moves: '',
  par: '',
  rating: '',
  rd: '',
  note: '',
  device: 'PC',
  ...part,
});

const session = (day: string, number: number, part: Partial<HistoryLine> = {}): HistoryLine => ({
  day,
  session: String(number),
  type: 'standard',
  length: '120',
  active_s: '6600',
  counted: '1',
  reviews: '0',
  reviews_right: '0',
  new_items: '0',
  mastered: '0',
  test_items: '0',
  test_right: '0',
  calc_new: '0',
  calc_calculated: '0',
  ...part,
});

const answer = (part: Partial<VisionLine>): VisionLine => ({ time: `${DAY}T18:00:00.000Z`, day: DAY, drill: 'find', side: 'white', run: '1', gate: '', asked: 'e4', answer: 'e4', ok: '1', ms: '900', device: 'PC', ...part });

describe('training time', () => {
  const every = routine.session.consolidation_every;

  it('gives the active minutes of the latest sessions against the goal', () => {
    const history = [session(addDays(DAY, -2), 1), session(addDays(DAY, -1), 0, { active_s: '1200', counted: '' }), session(DAY, 2, { active_s: '7200' })];
    const time = trainingTime(history, DAY, config);
    expect(time.sessions.map((line) => [line.day, Math.round(line.minutes), line.counted])).toEqual([
      [addDays(DAY, -2), 110, true],
      [addDays(DAY, -1), 20, false],
      [DAY, 120, true],
    ]);
    expect(time.sessionTarget).toBe(config.profile.cycle_target_minutes / every);
    expect(time.cycle.sessions.length).toBe(2);
    expect(Math.round(time.cycle.activeMinutes)).toBe(230);
    // Sessions 3 to 5 are still to come before the consolidation session, which is the sixth.
    expect(time.untilConsolidation).toBe(every - 3);
  });

  it('keeps to the latest sessions asked for, and counts down to each consolidation session', () => {
    const history = Array.from({ length: every + 2 }, (_, index) => session(addDays(DAY, index - every - 1), index + 1));
    expect(trainingTime(history, DAY, config, 3).sessions.map((line) => line.session)).toEqual([String(every), String(every + 1), String(every + 2)]);
    expect(trainingTime([], DAY, config).untilConsolidation).toBe(every - 1);
    // With every session but the last of a cycle done, the next one is the consolidation session.
    expect(trainingTime(history.slice(0, every - 1), DAY, config).untilConsolidation).toBe(0);
    expect(trainingTime(history.slice(0, every), DAY, config).untilConsolidation).toBe(every - 1);
  });
});

describe('recall on reviews', () => {
  it('counts the graded reviews of the window by week and splits the misses', () => {
    const days = routine.guards.recall.over_days;
    const review = (day: string, part: Partial<AttemptLine> = {}) => attempt({ day, kind: 'review', ...part });
    const attempts = [
      review(addDays(DAY, -days)), // a day too old
      review(addDays(DAY, -days + 1)),
      review(addDays(DAY, -8), { result: 'wrong', grade: 'again' }),
      review(addDays(DAY, -7)),
      review(addDays(DAY, -6), { result: 'unknown', grade: 'again' }),
      review(DAY, { grade: 'hard' }),
      attempt({ day: DAY }), // a new position is not a review
      review(DAY, { block: 'calc', grade: '' }), // a Calculation return has no grade
    ];
    const trend = recallTrend(attempts, DAY, routine);
    expect(trend.recall).toEqual({ reviews: 5, right: 3, share: 3 / 5 });
    expect([trend.wrong, trend.unknown]).toEqual([1, 1]);
    expect(trend.weeks.at(-1)).toEqual({ from: addDays(DAY, -6), to: DAY, reviews: 2, right: 1 });
    expect(trend.weeks.at(-2)).toEqual({ from: addDays(DAY, -13), to: addDays(DAY, -7), reviews: 2, right: 1 });
    // The weeks cover the window without gap or overlap; the oldest is cut at the window's first day.
    expect(trend.weeks[0]!.from).toBe(addDays(DAY, -days + 1));
    expect(trend.weeks.reduce((sum, week) => sum + week.reviews, 0)).toBe(5);
  });

  it('has no share to show without reviews', () => {
    const trend = recallTrend([], DAY, routine);
    expect(trend.recall.reviews).toBe(0);
    expect(trend.weeks.every((week) => week.reviews === 0)).toBe(true);
  });
});

describe('positions by collection', () => {
  it('names the collection of a set file', () => {
    expect(collectionOf('mates-in-1/polgar.pgn')).toBe('mates-in-1/polgar');
    expect(collectionOf('tactics/fork/1000-1099.pgn')).toBe('tactics/fork');
    expect(collectionOf('endings/1-queen.pgn')).toBe('endings/queen');
    expect(collectionOf('win-material/1000-1099.pgn')).toBe('win-material');
    expect(collectionOf('own-games/1-sample.pgn')).toBe('own-games/sample');
  });

  it('counts what was shown and what is mastered, leaving Calculation out', () => {
    const state = replay(
      {
        attempts: [
          attempt({ item: 'a' }),
          attempt({ item: 'b' }),
          attempt({ item: 'c', block: 'tactics', set: 'tactics/fork/1000-1099.pgn', result: 'wrong', grade: 'again' }),
          attempt({ item: 'd', block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'missed', grade: '' }),
        ],
        vision: [],
        sessions: [],
      },
      rulesOf(config),
    );
    const { due_in_days, last_right } = routine.scheduler.mastered;
    const a = state.items.get('a')!;
    a.due = addDays(DAY, due_in_days);
    a.streak = last_right;
    // Far away but not yet right often enough in a row.
    const b = state.items.get('b')!;
    b.due = addDays(DAY, due_in_days + 5);
    b.streak = last_right - 1;
    expect(masteredByCollection(state, DAY, routine)).toEqual([
      { collection: 'mates-in-1/sample', shown: 2, mastered: 1 },
      { collection: 'tactics/fork', shown: 1, mastered: 0 },
    ]);
    // A day later the first one's review is less than the required distance away.
    a.due = addDays(DAY, due_in_days - 1);
    expect(masteredByCollection(state, DAY, routine)[0]!.mastered).toBe(0);
  });
});

describe('the Calculation split', () => {
  it('takes the latest new positions of the folder', () => {
    const calc = (result: string, part: Partial<AttemptLine> = {}) => attempt({ block: 'calc', set: 'mates-in-2/1-sample.pgn', grade: '', result, ...part });
    const attempts = [
      calc('missed'),
      calc('calculated'),
      calc('found'),
      calc('unknown'),
      calc('calculated'),
      calc('calculated', { kind: 'return' }),
      calc('calculated', { set: 'mates-in-3/1-sample.pgn' }),
      attempt({}),
    ];
    expect(calcSplit(attempts, 'mates-in-2', 40)).toEqual({ results: 5, calculated: 2, found: 1, missed: 2 });
    expect(calcSplit(attempts, 'mates-in-2', 3)).toEqual({ results: 3, calculated: 1, found: 1, missed: 1 });
    expect(calcSplit(attempts, 'win-material', 40)).toEqual({ results: 0, calculated: 0, found: 0, missed: 0 });
  });
});

describe('the Vision figures', () => {
  const lines = [
    answer({ asked: 'a1', ms: '800' }),
    answer({ asked: 'a1', ms: '1200', ok: '0', answer: 'b1' }),
    answer({ asked: 'a1', ms: '1000' }),
    answer({ asked: 'h8', ms: '3000', day: addDays(DAY, -1) }),
    answer({ asked: 'h8', ms: '900', side: 'black' }),
    answer({ asked: 'e4', ms: '900', drill: 'name' }),
    answer({ asked: 'a1-h8', ms: '2500', drill: 'diagonals' }),
  ];

  it('gives each square of one drill and side its answers, misses and median time', () => {
    const stats = squareStats(lines, 'find', 'white');
    expect(stats).toHaveLength(64);
    expect(stats[0]).toEqual({ asked: 3, wrong: 1, ms: 1000, total: 3000 });
    expect(stats[63]).toEqual({ asked: 1, wrong: 0, ms: 3000, total: 3000 });
    expect(stats[28]).toEqual({ asked: 0, wrong: 0, ms: 0, total: 0 });
    // For the average an answer counts as the cap at most, as in the drill's gate.
    expect(squareStats(lines, 'find', 'white', 2000)[63]!.total).toBe(2000);
    expect(squareStats(lines, 'find', 'white', 2000)[0]!.total).toBe(3000);
    expect(squareStats(lines, 'find', 'black')[63]!.asked).toBe(1);
    // An item that is not a square belongs to no square.
    expect(squareStats(lines, 'diagonals', 'white').every((stat) => stat.asked === 0)).toBe(true);
  });

  it('calls a square weak by its misses or by its time over the target', () => {
    expect(weakness({ asked: 0, wrong: 0, ms: 0, total: 0 }, 1000)).toBeUndefined();
    expect(weakness({ asked: 10, wrong: 0, ms: 900, total: 0 }, 1000)).toBe(0);
    expect(weakness({ asked: 10, wrong: 0, ms: 1500, total: 0 }, 1000)).toBe(0.5);
    expect(weakness({ asked: 10, wrong: 0, ms: 5000, total: 0 }, 1000)).toBe(1);
    expect(weakness({ asked: 10, wrong: 2, ms: 900, total: 0 }, 1000)).toBe(0.4);
    expect(weakness({ asked: 10, wrong: 8, ms: 900, total: 0 }, 1000)).toBe(1);
  });

  it('sums a drill up', () => {
    expect(drillFigures(lines, 'find', 'white')).toEqual({ answers: 4, right: 3, ms: 1100, days: 2 });
    expect(drillFigures(lines, 'reach', '')).toEqual({ answers: 0, right: 0, ms: 0, days: 0 });
  });
});

describe('the review load', () => {
  it('puts each review on its day, and what is overdue on today', () => {
    const state = replay(
      {
        attempts: [
          attempt({ item: 'a' }),
          attempt({ item: 'b' }),
          attempt({ item: 'c' }),
          attempt({ item: 'e', block: 'endings', set: 'endings/1-queen.pgn' }),
          attempt({ item: 'd', block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'calculated', grade: '' }),
        ],
        vision: [],
        sessions: [],
      },
      rulesOf(config),
    );
    state.items.get('a')!.due = addDays(DAY, -3);
    state.items.get('b')!.due = addDays(DAY, 2);
    state.items.get('c')!.due = addDays(DAY, 7);
    state.items.get('e')!.due = DAY;
    const load = reviewLoad(state, DAY, 7);
    expect(load.map((entry) => entry.day)).toEqual(Array.from({ length: 7 }, (_, offset) => addDays(DAY, offset)));
    expect(load[0]!.due).toEqual({ mates1: 1, tactics: 0, calc: 0, endings: 1 });
    expect(load[2]!.due.mates1).toBe(1);
    // The one due a week from today is past the seven days shown.
    expect(load.reduce((sum, entry) => sum + entry.due.mates1, 0)).toBe(2);
  });
});

describe('the game ratings', () => {
  it('reads the entries in date order, with a note when there is one', () => {
    const { ratings, problems } = readRatings('date,rating,note\n2026-09-02,1512,club games\n2026-06-01,1480,\n');
    expect(problems).toEqual([]);
    expect(ratings).toEqual([
      { date: '2026-06-01', rating: 1480, note: '' },
      { date: '2026-09-02', rating: 1512, note: 'club games' },
    ]);
  });

  it('takes other columns in any order', () => {
    expect(readRatings('source,rating,date\nFIDE,1500,2026-12-07\n').ratings).toEqual([{ date: '2026-12-07', rating: 1500, note: '' }]);
  });

  it('reports the lines it cannot read and keeps the others', () => {
    const { ratings, problems } = readRatings('date,rating\n2026-13-40,1500\n07/12/2026,1500\n2026-12-07,strong\n2026-12-07,\n2026-12-08,1490\n');
    expect(ratings).toEqual([{ date: '2026-12-08', rating: 1490, note: '' }]);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain('line 2');
    expect(problems[3]).toContain('line 5');
  });

  it('wants the column names, and takes a missing or empty file as no entries', () => {
    expect(readRatings('2026-12-07,1500\n').problems).toHaveLength(1);
    expect(readRatings(undefined)).toEqual({ ratings: [], problems: [] });
    expect(readRatings('\n')).toEqual({ ratings: [], problems: [] });
  });
});
