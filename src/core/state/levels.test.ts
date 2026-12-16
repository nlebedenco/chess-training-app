import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/load.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { afterGame, expected, newRated } from '../rating/glicko2.ts';
import { sampleFiles } from '../testSupport.ts';
import { replay, stateOn } from './apply.ts';
import { readStatus, statusText } from './checkpoint.ts';
import { blocksSinceMaterial, calcLevelIndex, materialDue, ratingBehind, ratingsOf, stepOf, tacticsGate, tacticsOf } from './levels.ts';
import { rulesOf } from './state.ts';

const files = sampleFiles();
const config = loadConfig({
  routine: files['config/routine.yaml'],
  blocks: files['config/blocks.yaml'],
  profile: files['config/profile.yaml'],
  scheduler: files['config/scheduler.yaml'],
}).config!;
const rules = rulesOf(config);
const { routine } = config;
const DAY = '2026-12-07';
const day = (offset: number): string => addDays(DAY, offset);

/** Lines get times in the order they are made, within their day. */
let made = 0;
const timeOn = (on: string): string => new Date(Date.parse(`${on}T10:00:00.000Z`) + (made++ % 40000) * 1000).toISOString();

const attempt = (on: string, part: Partial<AttemptLine>): AttemptLine => ({
  time: timeOn(on),
  day: on,
  block: 'mates1',
  kind: 'new',
  set: 'mates-in-1/1-sample.pgn',
  item: `item-${made}`,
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

const many = (count: number, make: (index: number) => AttemptLine): AttemptLine[] => Array.from({ length: count }, (_, index) => make(index));

const session = (on: string, type: string, activeSeconds: number): SessionLine => {
  const started = timeOn(on);
  return {
    day: on,
    session: '6',
    type,
    length: '120',
    block: 'mates1',
    planned_s: '900',
    planned_items: '',
    active_s: String(activeSeconds),
    started,
    ended: new Date(Date.parse(started) + 1000).toISOString(),
    items: '0',
    ended_by: 'time',
    device: 'PC',
    app: '0.5.0',
  };
};

const fork = (on: string, part: Partial<AttemptLine> = {}): AttemptLine => attempt(on, { block: 'tactics', set: 'tactics/fork/1000-1099.pgn', rating: '1050', rd: '80', ...part });
const pin = (on: string, part: Partial<AttemptLine> = {}): AttemptLine => attempt(on, { block: 'tactics', set: 'tactics/pin/1000-1099.pgn', rating: '1050', rd: '80', ...part });

/** Five days of new mates in 1, twenty a day, all right: the tactics gate as the sample routine has it. */
const opening = (): AttemptLine[] => [0, 1, 2, 3, 4].flatMap((offset) => many(20, () => attempt(day(offset), {})));

const run = (attempts: AttemptLine[], vision: VisionLine[] = [], sessions: SessionLine[] = []) => replay({ attempts, vision, sessions }, rules);

describe('the puzzle rating', () => {
  it('expects half the points against an equal puzzle and more against a weaker one', () => {
    expect(expected(1500, { rating: 1500, deviation: 80 })).toBeCloseTo(0.5, 6);
    expect(expected(1500, { rating: 1300, deviation: 80 })).toBeGreaterThan(0.7);
    expect(expected(1300, { rating: 1500, deviation: 80 }) + expected(1500, { rating: 1300, deviation: 80 })).toBeCloseTo(1, 6);
  });

  it('moves an uncertain rating far and a settled one little', () => {
    // By the method's own formulas: from 1500 with deviation 350, a win over a surely rated 1500 gives about 1675 and deviation about 247.
    const first = afterGame(newRated(1500, 350), { rating: 1500, deviation: 0 }, 1);
    expect(first.rating).toBeGreaterThan(1670);
    expect(first.rating).toBeLessThan(1680);
    expect(first.deviation).toBeGreaterThan(243);
    expect(first.deviation).toBeLessThan(250);
    expect(first.games).toBe(1);
    const lost = afterGame(newRated(1500, 350), { rating: 1500, deviation: 0 }, 0);
    expect(first.rating - 1500).toBeCloseTo(1500 - lost.rating, 1);

    let settled = newRated(1500, 350);
    for (let game = 0; game < 300; game++) settled = afterGame(settled, { rating: 1500, deviation: 80 }, game % 2);
    expect(settled.deviation).toBeGreaterThanOrEqual(45);
    expect(settled.deviation).toBeLessThan(80);
    expect(Math.abs(settled.rating - 1500)).toBeLessThan(40);
    const next = afterGame(settled, { rating: 1500, deviation: 80 }, 1);
    expect(next.rating - settled.rating).toBeLessThan(15);
    expect(next.rating).toBeGreaterThan(settled.rating);
  });

  it('gains more from a harder puzzle', () => {
    const player = newRated(1400, 100);
    const easy = afterGame(player, { rating: 1100, deviation: 80 }, 1);
    const hard = afterGame(player, { rating: 1700, deviation: 80 }, 1);
    expect(hard.rating - 1400).toBeGreaterThan(easy.rating - 1400);
    expect(easy.rating).toBeGreaterThan(1400);
  });

  it('counts first tries at theme puzzles, and a right answer far over the target as a loss', () => {
    const start = ratingsOf(run([]), rules);
    expect(start.overall).toMatchObject({ rating: 1400, deviation: 350, games: 0 });

    const won = ratingsOf(run([fork(DAY)]), rules);
    expect(won.overall.rating).toBeGreaterThan(1400);
    expect(won.overall.games).toBe(1);
    expect(won.themes.fork!.games).toBe(1);

    // The fork wave's target is 15 seconds: right after 31 seconds is a loss, after 29 a win.
    const slow = ratingsOf(run([fork(DAY, { ms: '31000', grade: 'hard' })]), rules);
    expect(slow.overall.rating).toBeLessThan(1400);
    expect(ratingsOf(run([fork(DAY, { ms: '29000', grade: 'hard' })]), rules).overall.rating).toBeGreaterThan(1400);

    // A review moves nothing, and neither does a puzzle without a rating.
    const first = fork(DAY, { item: 'again', result: 'wrong', grade: 'again' });
    const reviewed = ratingsOf(run([first, fork(day(1), { item: 'again', kind: 'review' })]), rules);
    expect(reviewed.overall.games).toBe(1);
    expect(ratingsOf(run([attempt(DAY, { block: 'tactics', set: 'own-games/1-sample.pgn' })]), rules).overall.games).toBe(0);
  });

  it('calls a theme behind only once it rests on enough puzzles', () => {
    const ratings = { overall: newRated(1500, 60), themes: { fork: { ...newRated(1250, 60), games: 39 }, pin: { ...newRated(1250, 60), games: 40 }, skewer: { ...newRated(1350, 60), games: 80 } } };
    expect(ratingBehind(ratings, 'fork', routine)).toBe(false);
    expect(ratingBehind(ratings, 'pin', routine)).toBe(true);
    expect(ratingBehind(ratings, 'skewer', routine)).toBe(false);
    expect(ratingBehind(ratings, 'deflection', routine)).toBe(false);
  });
});

describe('the tactics themes', () => {
  it('start once the mates in 1 gate is met, when the day is over', () => {
    const state = run(opening());
    expect(tacticsGate(state, routine)).toMatchObject({ met: true, results: 100, days: 5 });
    // The day the gate was met is not over yet in the state itself.
    expect(tacticsOf(state).started).toBe('');
    expect(tacticsOf(stateOn(state, day(4), rules)).started).toBe('');
    const next = tacticsOf(stateOn(state, day(5), rules));
    expect(next.started).toBe(day(4));
    expect(next.themes).toEqual([
      { name: 'fork', phase: 'learn', count: 0, fading: 0 },
      { name: 'pin', phase: 'learn', count: 0, fading: 0 },
    ]);
    // Asking did not change the state.
    expect(tacticsOf(state).started).toBe('');
  });

  it('wait while too few days or too few right answers stand behind the gate', () => {
    const fourDays = [0, 1, 2, 3].flatMap((offset) => many(25, () => attempt(day(offset), {})));
    expect(tacticsGate(run(fourDays), routine)).toMatchObject({ met: false, results: 100, days: 4 });
    const weak = opening().map((line, index) => (index % 5 === 0 ? { ...line, result: 'wrong', grade: 'again' } : line));
    expect(tacticsGate(run(weak), routine).met).toBe(false);
    expect(tacticsOf(stateOn(run(weak), day(5), rules)).started).toBe('');
  });

  const learned = (): AttemptLine[] => [...opening(), ...many(10, () => fork(day(5))), ...many(10, () => pin(day(5)))];

  it('go from Learn to Mix after the routine\'s number of labeled puzzles', () => {
    const nine = run([...opening(), ...many(9, () => fork(day(5)))]);
    expect(tacticsOf(nine).themes[0]).toMatchObject({ name: 'fork', phase: 'learn', count: 9 });
    const themes = tacticsOf(run(learned())).themes;
    expect(themes.map((theme) => theme.phase)).toEqual(['mix', 'mix']);
    expect(themes[0]!.count).toBe(0);
  });

  it('go from Mix to Maintain when the day ends with the theme\'s gate met, with a first probe date', () => {
    const lines = [...learned(), ...many(10, () => fork(day(6))), ...many(10, () => pin(day(6), { result: 'wrong', grade: 'again' }))];
    const state = run(lines);
    expect(tacticsOf(state).themes.map((theme) => theme.phase)).toEqual(['mix', 'mix']);
    const [forkTheme, pinTheme] = tacticsOf(stateOn(state, day(7), rules)).themes;
    expect(forkTheme).toMatchObject({ phase: 'maintain', fading: 0 });
    expect(forkTheme!.due! > day(6)).toBe(true);
    // Pin solved 10 of its 20 within the target: its gate is not met.
    expect(pinTheme).toMatchObject({ phase: 'mix' });
  });

  /** Both themes in Maintain at the end of day 6. */
  const maintained = (): AttemptLine[] => [...learned(), ...many(10, () => fork(day(6))), ...many(10, () => pin(day(6)))];

  it('pass a probe and get a later one, or fail it and return to Mix through a refresher', () => {
    const before = tacticsOf(stateOn(run(maintained()), day(7), rules)).themes[0]!;
    const due = before.due!;

    const passed = run([...maintained(), ...many(5, (index) => fork(due, { kind: 'probe', ...(index < 2 ? { result: 'wrong', grade: 'again' } : {}) }))]);
    const kept = tacticsOf(passed).themes[0]!;
    expect(kept).toMatchObject({ phase: 'maintain', fading: 0 });
    expect(kept.due! > due).toBe(true);
    expect(kept.probe).toBeUndefined();

    // Two right of five is at most what the routine calls fading.
    const failed = run([...maintained(), ...many(5, (index) => fork(due, { kind: 'probe', ...(index < 3 ? { result: 'wrong', grade: 'again' } : {}) }))]);
    const faded = tacticsOf(failed).themes[0]!;
    expect(faded).toMatchObject({ phase: 'refresh', fading: 1, count: 0 });
    expect(faded.due).toBeUndefined();

    // The refresher is as long as a probe; after it the theme is in Mix, and its gate counts from the fade on.
    const refreshed = run([...maintained(), ...many(5, () => fork(due, { kind: 'probe', result: 'wrong', grade: 'again' })), ...many(5, () => fork(addDays(due, 1)))]);
    expect(tacticsOf(refreshed).themes[0]).toMatchObject({ phase: 'mix', fading: 1 });
    expect(tacticsOf(stateOn(refreshed, addDays(due, 2), rules)).themes[0]).toMatchObject({ phase: 'mix' });
  });

  it('keep a probe that was broken off for another day', () => {
    const due = tacticsOf(stateOn(run(maintained()), day(7), rules)).themes[0]!.due!;
    const state = run([...maintained(), ...many(3, () => fork(due, { kind: 'probe' }))]);
    expect(tacticsOf(state).themes[0]!.probe).toEqual({ day: due, done: 3, right: 3 });
    const later = tacticsOf(stateOn(state, addDays(due, 1), rules)).themes[0]!;
    expect(later.probe).toBeUndefined();
    expect(later).toMatchObject({ phase: 'maintain', due });
  });

  it('grow by one theme when a counted consolidation day ends with every theme in Maintain', () => {
    const counted = routine.session.counts_after_minutes * 60;
    const names = (state: ReturnType<typeof run>, on: string) => tacticsOf(stateOn(state, on, rules)).themes.map((theme) => `${theme.name}:${theme.phase}`);

    // A standard day adds nothing, and neither does a consolidation day too short to count.
    expect(names(run(maintained(), [], [session(day(7), 'standard', counted)]), day(8))).toEqual(['fork:maintain', 'pin:maintain']);
    expect(names(run(maintained(), [], [session(day(7), 'consolidation', counted - 60)]), day(8))).toEqual(['fork:maintain', 'pin:maintain']);
    expect(names(run(maintained(), [], [session(day(7), 'consolidation', counted)]), day(8))).toEqual(['fork:maintain', 'pin:maintain', 'skewer:learn']);

    // A theme still in Mix holds the next one back.
    const pinOpen = [...learned(), ...many(10, () => fork(day(6)))];
    expect(names(run(pinOpen, [], [session(day(7), 'consolidation', counted)]), day(8))).toEqual(['fork:maintain', 'pin:mix']);
  });

  it('come through the checkpoint as they are', () => {
    const state = stateOn(run(maintained()), day(7), rules);
    const read = readStatus(statusText(state, { written: 'now', sessions: 7 }))!;
    expect(tacticsOf(read.state)).toEqual(tacticsOf(state));
    expect(ratingsOf(read.state, rules)).toEqual(ratingsOf(state, rules));
  });
});

describe('the Calculation levels', () => {
  const calc = (on: string, part: Partial<AttemptLine> = {}): AttemptLine => attempt(on, { block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'calculated', grade: '', ...part });
  /** Forty new mates in 2 over five days, all calculated: the climb gate as the sample routine has it. */
  const climbed = (): AttemptLine[] => [0, 1, 2, 3, 4].flatMap((offset) => many(8, () => calc(day(offset))));

  it('climb to mate in 3 once the gate is met, and no further while the blindfold levels are not built', () => {
    expect(calcLevelIndex(run(climbed().slice(0, 39)), routine)).toBe(0);
    expect(calcLevelIndex(run([0, 1, 2, 3].flatMap((offset) => many(10, () => calc(day(offset))))), routine)).toBe(0);
    expect(calcLevelIndex(run(climbed().map((line, index) => (index % 4 === 0 ? { ...line, result: 'found' } : line))), routine)).toBe(0);
    expect(calcLevelIndex(run(climbed()), routine)).toBe(1);
    const mate3 = [5, 6, 7, 8, 9].flatMap((offset) => many(8, () => calc(day(offset), { set: 'mates-in-3/1-sample.pgn' })));
    expect(calcLevelIndex(run([...climbed(), ...mate3]), routine)).toBe(1);
  });

  it('give every third block after the gate to win-material positions', () => {
    const due = (lines: AttemptLine[], on: string) => materialDue(stateOn(run(lines), on, rules), routine);
    const mate3 = (on: string) => calc(on, { set: 'mates-in-3/1-sample.pgn' });
    expect(due(climbed().slice(0, 39), day(5))).toBe(false);
    // The day the gate was met does not count; two blocks on mates follow, and the third is due.
    expect(due(climbed(), day(5))).toBe(false);
    expect(due([...climbed(), mate3(day(5))], day(6))).toBe(false);
    const two = [...climbed(), mate3(day(5)), mate3(day(6))];
    expect(due(two, day(7))).toBe(true);
    // A day without Calculation changes nothing.
    expect(due([...two, attempt(day(7), {})], day(8))).toBe(true);
    // The win-material block starts the count again.
    const after = [...two, calc(day(7), { set: 'win-material/1000-1099.pgn', rating: '1030', rd: '80' })];
    expect(blocksSinceMaterial(stateOn(run(after), day(8), rules))).toBe(0);
    expect(due(after, day(8))).toBe(false);
    expect(due([...after, mate3(day(8)), mate3(day(9))], day(10))).toBe(true);
  });
});

describe('the steps of Reach', () => {
  const reach = (on: string, pieces: number, ok: boolean, gate = false): VisionLine => ({
    time: timeOn(on),
    day: on,
    drill: 'reach',
    side: '',
    run: '1',
    gate: gate ? '1' : '',
    asked: `${pieces}p: Ke1 / Ke8 / w / check`,
    answer: ok ? 'no' : 'yes',
    ok: ok ? '1' : '0',
    ms: '3000',
    device: 'PC',
  });
  const lines = (count: number, make: (index: number) => VisionLine): VisionLine[] => Array.from({ length: count }, (_, index) => make(index));

  it('go up a piece after enough right answers among the last ones', () => {
    expect(stepOf(run([]), 'reach', routine)).toEqual({ step: 1, recent: '' });
    expect(stepOf(run([], lines(19, () => reach(DAY, 1, true))), 'reach', routine).step).toBe(1);
    expect(stepOf(run([], lines(20, () => reach(DAY, 1, true))), 'reach', routine)).toEqual({ step: 2, recent: '' });
    // Three wrong among twenty is under nine in ten.
    expect(stepOf(run([], lines(20, (index) => reach(DAY, 1, index >= 3))), 'reach', routine).step).toBe(1);
    // ... and three more right answers push the wrong ones out of the last twenty.
    expect(stepOf(run([], lines(23, (index) => reach(DAY, 1, index >= 3))), 'reach', routine).step).toBe(2);
    // Answers at another step than the current one do not count.
    expect(stepOf(run([], lines(20, () => reach(DAY, 3, true))), 'reach', routine).step).toBe(1);
  });

  it('stop at the most pieces, and count toward the gate only there', () => {
    const up = [1, 2, 3, 4, 5].flatMap((pieces) => lines(20, () => reach(DAY, pieces, true, true)));
    const state = run([], up);
    expect(stepOf(state, 'reach', routine).step).toBe(6);
    expect(state.gated.get('reach')).toBeUndefined();
    const top = run([], [...up, ...lines(30, () => reach(day(1), 6, true, true))]);
    expect(stepOf(top, 'reach', routine).step).toBe(6);
    expect(top.gated.get('reach')!.run).toMatchObject({ day: day(1), right: 30, wrong: 0 });
  });
});
