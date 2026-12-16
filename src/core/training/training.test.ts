import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/load.ts';
import { ATTEMPT_COLUMNS, REMOVED_PATH, addDays, attemptsPath, formatLine, mergeRecord, removedText, visionPath } from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { makeScheduler } from '../schedule/scheduler.ts';
import { replay } from '../state/apply.ts';
import { itemsBySet, readSchedule, scheduleText } from '../state/checkpoint.ts';
import { daysPassed, hasPassed, isMastered, rulesOf } from '../state/state.ts';
import type { ItemState } from '../state/state.ts';
import { DataStore } from '../store/dataStore.ts';
import { MemoryDevice } from '../store/device.ts';
import { MemoryProvider } from '../store/memoryProvider.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import { CalcNew, calcLevel, calcReturning, endingQueue, endingsProgress, matesNewPerDay, matesQueue, tacticsPlan, tacticsQueue, targetSecondsOf } from './queues.ts';
import { recordedPosition } from './practice.ts';
import { Training } from './training.ts';
import type { AttemptFields } from './training.ts';

const files = sampleFiles();
const config = loadConfig({
  routine: files['config/routine.yaml'],
  blocks: files['config/blocks.yaml'],
  profile: files['config/profile.yaml'],
  scheduler: files['config/scheduler.yaml'],
}).config!;
const rules = rulesOf(config);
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
const state = (attempts: AttemptLine[], vision: VisionLine[] = [], sessions: SessionLine[] = []) => replay({ attempts, vision, sessions }, rules);

describe('review dates', () => {
  const scheduler = makeScheduler(config);

  it('grow with each right answer and never pass the longest gap', () => {
    let day = DAY;
    let next = scheduler.next(undefined, 'good', `${day}T18:00:00.000Z`, day);
    expect(next.card.scheduled).toBeGreaterThanOrEqual(1);
    const gaps = [next.card.scheduled];
    for (let index = 0; index < 12; index++) {
      day = next.due;
      next = scheduler.next(next.card, 'good', `${day}T18:00:00.000Z`, day);
      gaps.push(next.card.scheduled);
    }
    for (let index = 1; index < gaps.length; index++) expect(gaps[index]).toBeGreaterThanOrEqual(gaps[index - 1]!);
    expect(gaps.at(-1)).toBe(config.routine.scheduler.longest_gap_days);
    expect(next.due).toBe(addDays(day, next.card.scheduled));
  });

  it('come sooner after a miss, and later after an easy answer than after a hard one', () => {
    const first = scheduler.next(undefined, 'good', `${DAY}T18:00:00.000Z`, DAY);
    const day = first.due;
    const at = `${day}T18:00:00.000Z`;
    const again = scheduler.next(first.card, 'again', at, day).card.scheduled;
    const hard = scheduler.next(first.card, 'hard', at, day).card.scheduled;
    const easy = scheduler.next(first.card, 'easy', at, day).card.scheduled;
    expect(again).toBeLessThanOrEqual(hard);
    expect(hard).toBeLessThan(easy);
    expect(scheduler.next(undefined, 'again', at, day).card.scheduled).toBe(1);
  });
});

describe('the state that follows from the record', () => {
  it('schedules a mate in 1 and grades it once a day', () => {
    const now = state([
      attempt({ result: 'wrong', grade: 'again' }),
      attempt({ time: `${DAY}T18:05:00.000Z`, kind: 'retry', grade: '' }),
      attempt({ time: `${DAY}T18:06:00.000Z`, kind: 'review', device: 'iPad' }),
    ]);
    const item = now.items.get('a')!;
    expect(item).toMatchObject({ drill: 'mates1', first: DAY, last: DAY, seen: 1, streak: 0, result: 'wrong', due: addDays(DAY, 1) });
    expect(now.through.get('iPad')).toBe(`${DAY}T18:06:00.000Z`);
  });

  it('retires a puzzle solved first try in time, schedules the others, and always schedules own-game positions', () => {
    const now = state([
      attempt({ item: 'quick', block: 'tactics', set: 'tactics/fork/1000-1099.pgn' }),
      attempt({ item: 'slow', block: 'tactics', set: 'tactics/fork/1000-1099.pgn', grade: 'hard' }),
      attempt({ item: 'own', block: 'tactics', set: 'own-games/1-sample.pgn', grade: 'easy' }),
    ]);
    expect(now.items.get('quick')).toMatchObject({ retired: true });
    expect(now.items.get('quick')!.due).toBeUndefined();
    expect(now.items.get('slow')!.due).toBeDefined();
    expect(now.items.get('slow')!.retired).toBeUndefined();
    expect(now.items.get('own')!.due).toBeDefined();
    expect(now.tallies.get('new:theme:fork')).toEqual([
      { day: DAY, ok: true },
      { day: DAY, ok: false },
    ]);
  });

  it('brings a Calculation position back after 14 days until it is calculated', () => {
    const later = addDays(DAY, 14);
    const found = state([attempt({ block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'found', grade: '' })]);
    expect(found.items.get('a')).toMatchObject({ drill: 'calc', due: later });
    expect(found.items.get('a')!.done).toBeUndefined();
    const done = state([
      attempt({ block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'found', grade: '' }),
      attempt({ day: later, time: `${later}T18:00:00.000Z`, block: 'calc', kind: 'review', set: 'mates-in-2/1-sample.pgn', result: 'calculated', grade: '' }),
    ]);
    expect(done.items.get('a')).toMatchObject({ done: true });
    expect(done.items.get('a')!.due).toBeUndefined();
    // Only the first showing counts toward the share of new positions calculated.
    expect(done.tallies.get('new:calc:mates-in-2')).toEqual([{ day: DAY, ok: false }]);
  });

  it('raises the daily number of new mates while they go well, and lowers it again', () => {
    const run = (results: boolean[]) =>
      state(results.map((ok, index) => attempt({ item: `m${index}`, time: `${DAY}T18:00:${String(index % 60).padStart(2, '0')}.${String(index).padStart(3, '0')}Z`, result: ok ? 'right' : 'wrong', grade: ok ? 'good' : 'again' })));
    const all = (count: number, ok: boolean) => new Array<boolean>(count).fill(ok);
    expect(matesNewPerDay(run(all(14, true)), config.routine)).toBe(15);
    expect(matesNewPerDay(run(all(15, true)), config.routine)).toBe(30);
    // 17 of 20 is 85%: not below the lower mark, so the raise stays.
    expect(matesNewPerDay(run([...all(17, true), ...all(3, false)]), config.routine)).toBe(30);
    expect(matesNewPerDay(run([...all(16, true), ...all(4, false)]), config.routine)).toBe(15);
  });

  it('takes a position off the schedule once it is mastered, and puts it back when it is missed or slow', () => {
    const lines: AttemptLine[] = [];
    const on = (day: string, part: Partial<AttemptLine> = {}) => {
      lines.push(attempt({ day, time: `${day}T18:00:00.000Z`, kind: lines.length === 0 ? 'new' : 'review', ...part }));
      return state(lines).items.get('a')!;
    };
    let day = DAY;
    let item = on(day);
    // Right within the target every time: the gaps grow, and it stays scheduled until it is mastered.
    for (let index = 0; index < 12 && !item.retired; index++) {
      expect(item.streak < 3 || item.card!.scheduled < 30).toBe(true);
      expect(isMastered(item, day, config.routine)).toBe(false);
      day = item.due!;
      item = on(day);
    }
    expect(item).toMatchObject({ retired: true, streak: 3 });
    expect(item.due).toBeUndefined();
    expect(item.card).toBeUndefined();
    // It counts as mastered from then on, however long ago that was.
    expect(isMastered(item, addDays(day, 400), config.routine)).toBe(true);

    // Right in time again, in the mixed test: it stays off the schedule.
    day = addDays(day, 100);
    item = on(day);
    expect(item).toMatchObject({ retired: true, streak: 4 });
    expect(item.due).toBeUndefined();

    // Slow there: back on the schedule, and no longer mastered. A miss does the same.
    day = addDays(day, 100);
    item = on(day, { grade: 'hard' });
    expect(item.retired).toBeUndefined();
    expect(item.due).toBeDefined();
    expect(isMastered(item, day, config.routine)).toBe(false);
  });

  it('masters an ending position and an own-game position by the same rule', () => {
    for (const part of [
      { block: 'endings', set: 'endings/1-queen.pgn', result: 'good' },
      { block: 'tactics', set: 'own-games/2026.pgn', result: 'right' },
    ]) {
      const lines: AttemptLine[] = [];
      let day = DAY;
      for (let index = 0; index < 12; index++) {
        lines.push(attempt({ ...part, day, time: `${day}T18:00:00.000Z`, kind: index === 0 ? 'new' : 'review' }));
        const item = state(lines).items.get('a')!;
        if (item.retired) break;
        day = item.due!;
      }
      const item = state(lines).items.get('a')!;
      expect(item.retired).toBe(true);
      expect(isMastered(item, day, config.routine)).toBe(true);
    }
  });

  it('schedules a random ending position only when it is failed', () => {
    const extra = (item: string, result: string, grade: string) => attempt({ block: 'endings', kind: 'extra', set: 'endings/1-queen.pgn', item, result, grade });
    const after = state([extra('8/8/8/3k4/8/8/8/KQ6 w - - 0 1', 'failed', 'again'), extra('8/8/8/4k3/8/8/8/KQ6 w - - 0 1', 'slower', 'hard'), extra('8/8/8/5k2/8/8/8/KQ6 w - - 0 1', 'good', 'good')]);
    expect([...after.items.keys()]).toEqual(['8/8/8/3k4/8/8/8/KQ6 w - - 0 1']);
    expect(after.items.get('8/8/8/3k4/8/8/8/KQ6 w - - 0 1')).toMatchObject({ drill: 'endings', due: addDays(DAY, 1), streak: 0 });
    // The checkpoint keeps it under its FEN.
    const [[set, items]] = [...itemsBySet(after)] as [[string, [string, ItemState][]]];
    expect(readSchedule(set, scheduleText(items))).toEqual(items);
  });
});

describe('gates', () => {
  const answers = (day: string, drill: string, side: string, right: number, wrong: number, ms: number, gate = '1'): VisionLine[] =>
    Array.from({ length: right + wrong }, (_, index) => ({
      time: `${day}T18:00:${String(index % 60).padStart(2, '0')}.${String(index).padStart(3, '0')}Z`,
      day,
      drill,
      side,
      run: '1',
      gate,
      asked: 'e4',
      answer: 'e4',
      ok: index < right ? '1' : '0',
      ms: String(ms),
      device: 'PC',
    }));

  it('are passed on three separate days that each meet the target', () => {
    const days = [DAY, addDays(DAY, 1), addDays(DAY, 2), addDays(DAY, 3)];
    const lines = [
      ...answers(days[0]!, 'find', 'white', 58, 2, 1200), // 96.7%, fast: passes
      ...answers(days[1]!, 'find', 'white', 54, 6, 1200), // 90%: too many misses
      ...answers(days[2]!, 'find', 'white', 60, 0, 1600), // too slow
      ...answers(days[3]!, 'find', 'white', 60, 0, 1400), // passes
      ...answers(days[3]!, 'find', 'black', 60, 0, 1400, ''), // not a gate run
    ];
    const now = state([], lines);
    expect(daysPassed(now, 'find:white', config.routine)).toEqual([days[0], days[3]]);
    expect(hasPassed(now, 'find:white', config.routine)).toBe(false);
    expect(daysPassed(now, 'find:black', config.routine)).toEqual([]);
    const more = state([], [...lines, ...answers(addDays(DAY, 4), 'find', 'white', 60, 0, 1000)]);
    expect(hasPassed(more, 'find:white', config.routine)).toBe(true);
  });

  it('count a day of knight routes only when its block ran to its end', () => {
    const lines = answers(DAY, 'knight', '', 20, 0, 8000);
    expect(daysPassed(state([], lines), 'knight', config.routine)).toEqual([]);
    const ended: SessionLine = {
      day: DAY, session: '1', type: 'standard', length: '120', block: 'knight', planned_s: '300', planned_items: '30', active_s: '300',
      started: `${DAY}T18:00:00.000Z`, ended: `${DAY}T18:10:00.000Z`, items: '20', ended_by: 'time', device: 'PC', app: 'test',
    };
    expect(daysPassed(state([], lines, [ended]), 'knight', config.routine)).toEqual([DAY]);
    expect(daysPassed(state([], lines, [{ ...ended, ended_by: 'pause' }]), 'knight', config.routine)).toEqual([]);
  });
});

describe('training against a data store', () => {
  const at = (day: string) => {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number];
    return new Date(year, month - 1, date, 18, 0, 0);
  };

  async function open(provider = new MemoryProvider(files), day = DAY, device = new MemoryDevice(), label = 'PC') {
    const clock = { now: at(day) };
    const tick = () => {
      clock.now = new Date(clock.now.getTime() + 1000);
      return clock.now;
    };
    const store = new DataStore({ device, provider, label, now: () => clock.now });
    await store.open();
    await store.sync();
    const training = new Training({ store, label, now: tick, random: seeded(5) });
    await training.load();
    return { provider, store, training, device };
  }

  const right = (item: { id: string; set: string; kind: string; form: string }, block: string, part: Partial<AttemptFields> = {}): AttemptFields => ({
    block, kind: item.kind, set: item.set, item: item.id, form: item.form, result: 'right', grade: 'good', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '', ...part,
  });

  it('shows new mates in the sequence of their set, records the answers, and brings them back when due', async () => {
    const { provider, store, training } = await open();
    const queue = await matesQueue(training, { max: 30 });
    expect(queue.map((item) => item.position.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(queue.every((item) => item.kind === 'new' && item.form === '')).toBe(true);

    await training.attempt(right(queue[0]!, 'mates1'), 'Mate in 1: no. 1 right');
    await training.attempt(right(queue[1]!, 'mates1', { result: 'wrong', grade: 'again', note: 'Rd2' }), 'Mate in 1: no. 2 wrong');
    await store.push();
    expect(store.state.waiting).toBe(0);
    const text = provider.files.get(attemptsPath(DAY))!;
    expect(text.split('\n')[0]).toBe('time,day,block,kind,set,item,form,result,grade,ms,moves,par,rating,rd,note,device');
    expect(text.trim().split('\n')).toHaveLength(3);
    expect(provider.commits.at(-1)!.message).toContain(`${DAY} Mate in 1: no. 2 wrong`);
    expect((await matesQueue(training, { max: 30 })).map((item) => item.position.number)).toEqual([3, 4, 5, 6]);

    // The next day, on another device: the missed one is due, then the new ones go on.
    const other = await open(provider, addDays(DAY, 1), new MemoryDevice(), 'iPad');
    expect(other.training.state.items.size).toBe(2);
    const next = await matesQueue(other.training, { max: 30 });
    expect(next.map((item) => [item.kind, item.position.number])).toEqual([['review', 2], ['new', 3], ['new', 4], ['new', 5], ['new', 6]]);
    expect((await matesQueue(other.training, { max: 30, reviewsOnly: true })).map((item) => item.id)).toEqual([queue[1]!.id]);
    // Today's limit for new mates holds inside the block's maximum.
    expect((await matesQueue(other.training, { max: 30, newLimit: 2 })).filter((item) => item.kind === 'new')).toHaveLength(2);
    expect(await matesQueue(other.training, { max: 3 })).toHaveLength(3);
  });

  it('starts from scratch after a reset', async () => {
    const { provider, training } = await open();
    const [first] = await matesQueue(training, { max: 30 });
    await training.attempt(right(first!, 'mates1'), 'Mate in 1: no. 1 right');
    await training.checkpoint('session done');
    await training.store.push();
    expect(provider.files.has('state/status.yaml')).toBe(true);

    await training.reset();
    expect(training.state.items.size).toBe(0);
    expect(training.attempts).toEqual([]);
    expect(training.history()).toEqual([]);
    expect(training.sessionOn(DAY).number).toBe(1);
    expect((await matesQueue(training, { max: 30 })).map((item) => [item.kind, item.position.number])[0]).toEqual(['new', 1]);

    const other = await open(provider, addDays(DAY, 1), new MemoryDevice(), 'iPad');
    expect(other.training.state.items.size).toBe(0);

    provider.offline = true;
    await expect(training.reset()).rejects.toThrow('the store cannot be reached');
  });

  it('writes nothing more of a session that was open on another device when the record was reset', async () => {
    const { provider, training } = await open();
    const phone = await open(provider, DAY, new MemoryDevice(), 'iPhone');
    const sitting = (day: string, session: string): SessionLine => ({
      day, session, type: 'standard', length: '120', block: 'mates1', planned_s: '900', planned_items: '', active_s: '60', started: `${day}T10:00:00.000Z`, ended: '', items: '0', ended_by: '', device: 'iPhone', app: '0.6.0',
    });
    const [first, second, third] = await matesQueue(phone.training, { max: 30 });
    await phone.training.sessionLine(sitting(DAY, '12'), 'started');
    await phone.training.attempt(right(first!, 'mates1'), 'Mate in 1: no. 1 right');
    await phone.store.push();
    await training.reset();

    // The phone learns of the reset with its next answer. What its session still has to say goes nowhere.
    await phone.training.attempt(right(second!, 'mates1'), 'Mate in 1: no. 2 right');
    await phone.store.push();
    expect(phone.store.state.resets).toBe(1);
    const before = provider.commits.length;
    await phone.training.attempt(right(third!, 'mates1'), 'Mate in 1: no. 3 right');
    const load = phone.training.load();
    // Asked for before the record was read again, done after it.
    const late = phone.training.sessionLine({ ...sitting(DAY, '12'), ended: `${DAY}T10:05:00.000Z`, ended_by: 'pause' }, 'paused');
    await Promise.all([load, late, phone.training.checkpoint('Session ended')]);
    await phone.store.push();
    expect(provider.commits).toHaveLength(before);
    expect([...provider.files.keys()].filter((path) => /^(log|state)\//.test(path))).toEqual(['log/reset.csv']);
    expect(phone.training.state.items.size).toBe(0);

    // The next session is the first one, and is recorded.
    expect(phone.training.sessionOn(DAY).number).toBe(1);
    await phone.training.attempt(right(first!, 'mates1'), 'Mate in 1: no. 1 right');
    await phone.store.push();
    expect(provider.files.get(attemptsPath(DAY))!.trim().split('\n')).toHaveLength(2);
  });

  it('shows a review in a form the position allows, with its solution transformed', async () => {
    const { provider, training } = await open();
    const [first] = await matesQueue(training, { max: 30 });
    await training.attempt(right(first!, 'mates1', { result: 'wrong', grade: 'again' }), 'Mate in 1: no. 1 wrong');
    await training.store.push();
    const forms = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const later = await open(provider, addDays(DAY, 1));
      later.training.random.call(undefined);
      const training2 = new Training({ store: later.store, label: 'PC', now: () => at(addDays(DAY, 1)), random: seeded(seed) });
      await training2.load();
      const [review] = await matesQueue(training2, { max: 30, reviewsOnly: true });
      forms.add(review!.form);
      expect(review!.position.id).toBe(first!.id);
      if (review!.form === 'swapped') expect(review!.position.fen).toBe('3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1');
    }
    expect([...forms].sort()).toEqual(['', 'mirrored', 'swapped']);
  });

  it('keeps Tactics empty until it opens, own-game positions included, and knows each target time', async () => {
    const { training } = await open();
    expect(await tacticsQueue(training, { max: 25 })).toEqual([]);
    expect(targetSecondsOf('own-games/1-sample.pgn', config.routine)).toBe(60);
    expect(targetSecondsOf('mates-in-1/1-sample.pgn', config.routine)).toBe(10);
    expect(targetSecondsOf('tactics/fork/1000-1099.pgn', config.routine)).toBe(15);
    expect(targetSecondsOf('tactics/deflection/1000-1099.pgn', config.routine)).toBe(30);
  });

  it('names the theme of the Learn puzzles once tactics have started, and says which themes run short', async () => {
    // Five days of new mates in 1, all right, open the tactics gate.
    const record: Record<string, string> = {};
    for (let offset = 0; offset < 5; offset++) {
      const day = addDays(DAY, offset);
      const lines = Array.from({ length: 20 }, (_, index) =>
        formatLine(ATTEMPT_COLUMNS, attempt({ day, time: `${day}T18:00:${String(index).padStart(2, '0')}.000Z`, item: `made-up-${offset}-${index}` })),
      );
      record[attemptsPath(day)] = mergeRecord('attempts', undefined, lines);
    }
    const { training } = await open(new MemoryProvider({ ...files, ...record }), addDays(DAY, 5));
    const plan = await tacticsPlan(training, { max: 25 });
    expect(plan.queue.map((item) => [item.set, item.kind, item.label ?? ''])).toEqual([
      ['own-games/1-sample.pgn', 'new', ''],
      ['own-games/1-sample.pgn', 'new', ''],
      // The puzzle rating starts at 1400 and Learn asks for puzzles 400 below it: the file that holds 1000 comes first.
      ['tactics/fork/1000-1099.pgn', 'new', 'Fork'],
      ['tactics/fork/1100-1199.pgn', 'new', 'Fork'],
      ['tactics/pin/1000-1099.pgn', 'new', 'Pin'],
    ]);
    expect(plan.queue[2]!.theme).toBe('fork');
    expect(plan.short).toEqual(['fork', 'pin']);
    // A day earlier the gate's fifth day was not over, and Tactics was still closed.
    const before = await open(new MemoryProvider({ ...files, ...record }), addDays(DAY, 4));
    expect((await tacticsPlan(before.training, { max: 25 })).queue).toEqual([]);
  });

  it('takes new Calculation positions in sequence, and checking first moves first while below the band', async () => {
    const { provider, training } = await open();
    const level = calcLevel(training.state, config.routine);
    const source = new CalcNew(training, level);
    const first = (await source.next())!;
    expect(first.position.number).toBe(1);
    expect(await calcReturning(training)).toEqual([]);

    // A miss on the first new position puts the share calculated at 0%, below the band.
    await training.attempt(right(first, 'calc', { result: 'missed', grade: '' }), 'Calculation: no. 1 missed');
    const below = new CalcNew(training, level);
    expect([(await below.next())!.position.number, (await below.next())!.position.number, (await below.next())!.position.number]).toEqual([3, 4, 2]);
    expect(await below.next()).toBeUndefined();

    await training.store.push();
    const later = await open(provider, addDays(DAY, 14));
    expect((await calcReturning(later.training)).map((item) => item.id)).toEqual([first.id]);
    const early = await open(provider, addDays(DAY, 13));
    expect(await calcReturning(early.training)).toEqual([]);
  });

  it('works through the current ending, then replays what is not yet Good, and opens the next on the gate', async () => {
    const { training } = await open();
    const plan = await endingQueue(training);
    expect(plan.current!.name).toBe('queen');
    expect(plan.items.map((item) => [item.kind, item.number])).toEqual([['new', 1], ['new', 2], ['new', 3]]);
    expect(plan.extras).toBe(3);
    expect((await endingQueue(training, { reviewsOnly: true })).items).toEqual([]);

    const play = (item: { id: string; set: string }, result: string, grade: string, kind = 'new') =>
      training.attempt({ block: 'endings', kind, set: item.set, item: item.id, form: '', result, grade, ms: '40000', moves: '10', par: '9', rating: '', rd: '', note: '' }, 'Endings');
    await play(plan.items[0]!, 'good', 'good');
    await play(plan.items[1]!, 'failed', 'again');
    await play(plan.items[2]!, 'slower', 'hard');
    // An extra is recorded and leaves no trace in the schedule.
    await play({ id: '8/8/8/3k4/8/8/8/KQ6 w - - 0 1', set: plan.items[0]!.set }, 'good', 'good', 'extra');
    expect(training.state.items.size).toBe(3);

    let progress = await endingsProgress(training);
    expect(progress[0]).toMatchObject({ name: 'queen', passed: false });
    expect(progress.map((ending) => ending.name)).toEqual(['queen', 'rook', 'two-rooks', 'two-bishops', 'bishop-knight']);
    // Tried today already: nothing of the queen ending is left for today but the extras.
    expect((await endingQueue(training)).items).toEqual([]);

    // Both come due the next day as reviews: the failed one and the slower one.
    const tomorrow = new Training({ store: training.store, label: 'PC', now: () => at(addDays(DAY, 1)), random: seeded(2) });
    await tomorrow.load();
    const next = await endingQueue(tomorrow);
    expect(next.items.map((item) => item.kind)).toEqual(['review', 'review']);
    expect(next.current!.name).toBe('queen');
    for (const item of next.items) {
      await tomorrow.attempt({ block: 'endings', kind: 'review', set: item.set, item: item.id, form: item.form, result: 'good', grade: 'good', ms: '40000', moves: '10', par: '9', rating: '', rd: '', note: '' }, 'Endings');
    }
    progress = await endingsProgress(tomorrow);
    expect(progress[0]!.passed).toBe(true);
    const after = await endingQueue(tomorrow);
    expect(after.current!.name).toBe('rook');
    expect(after.items.map((item) => [item.kind, item.set])).toEqual([['new', 'endings/2-rook.pgn'], ['new', 'endings/2-rook.pgn']]);
  });

  it('brings a failed random ending back in the place of a fresh extra', async () => {
    const { training } = await open();
    const set = (await endingQueue(training)).items[0]!.set;
    const failed = '8/8/8/3k4/8/8/8/KQ6 w - - 0 1';
    const play = (on: Training, item: string, result: string, grade: string, kind: string, form = '') =>
      on.attempt({ block: 'endings', kind, set, item, form, result, grade, ms: '40000', moves: '10', par: '9', rating: '', rd: '', note: '' }, 'Endings');
    await play(training, failed, 'failed', 'again', 'extra');
    await play(training, '8/8/8/4k3/8/8/8/KQ6 w - - 0 1', 'slower', 'hard', 'extra');
    expect([...training.state.items.keys()]).toEqual([failed]);
    // Two of the day's three extras are played, and the failed one is not due before tomorrow.
    let plan = await endingQueue(training);
    expect(plan.extras).toBe(1);
    expect(plan.items.every((item) => item.kind === 'new')).toBe(true);

    const tomorrow = new Training({ store: training.store, label: 'PC', now: () => at(addDays(DAY, 1)), random: seeded(2) });
    await tomorrow.load();
    plan = await endingQueue(tomorrow);
    // It comes after the ending's own positions, as a review in a form the position allows, and takes one of the three extras.
    const back = plan.items.at(-1)!;
    expect(back).toMatchObject({ id: failed, set, kind: 'review' });
    expect(back.number).toBeUndefined();
    expect(back.fen.split(' ')[0]!.replace(/\d/g, '').toLowerCase().split('').sort().join('')).toBe('///////kkq');
    expect(plan.items.filter((item) => item.kind === 'review')).toHaveLength(1);
    expect(plan.extras).toBe(2);
    // It is a review, so it is played also on a day without new material.
    expect((await endingQueue(tomorrow, { reviewsOnly: true })).items.map((item) => item.id)).toEqual([failed]);

    await play(tomorrow, failed, 'good', 'good', 'review', back.form);
    plan = await endingQueue(tomorrow);
    expect(plan.items.some((item) => item.id === failed)).toBe(false);
    expect(plan.extras).toBe(2);
    expect(tomorrow.state.items.get(failed)).toMatchObject({ streak: 1, seen: 2 });
  });

  it('finds a position of the record again, in the form it was shown in', async () => {
    const { training } = await open();
    const [mate] = await matesQueue(training, { max: 30 });
    const plain = await recordedPosition(training, { item: mate!.id, set: mate!.set, form: '' });
    expect(plain).toMatchObject({ type: 'position', item: { id: mate!.id, set: mate!.set, form: '' } });
    const swapped = await recordedPosition(training, { item: mate!.id, set: mate!.set, form: 'swapped' });
    if (plain?.type !== 'position' || swapped?.type !== 'position') throw new Error('not a set position');
    expect(swapped.item.position.fen).not.toBe(plain.item.position.fen);
    expect(swapped.item.position.fen!.split(' ')[1]).not.toBe(plain.item.position.fen!.split(' ')[1]);

    // An ending's own position by its Id, a random one by its FEN.
    const fixed = (await endingQueue(training)).items[0]!;
    expect(await recordedPosition(training, { item: fixed.id, set: fixed.set, form: '' })).toMatchObject({ type: 'ending', item: { id: fixed.id, fen: fixed.fen, number: 1 } });
    const random = '8/8/8/3k4/8/8/8/KQ6 w - - 0 1';
    expect(await recordedPosition(training, { item: random, set: fixed.set, form: '' })).toMatchObject({ type: 'ending', item: { id: random, fen: random } });
    const turned = await recordedPosition(training, { item: random, set: fixed.set, form: 'swapped' });
    expect(turned).toMatchObject({ type: 'ending', item: { id: random, form: 'swapped' } });
    expect(turned!.type === 'ending' && turned!.item.fen.split(' ')[1]).toBe('b');

    // A position that is in no set file any more.
    expect(await recordedPosition(training, { item: 'gone', set: mate!.set, form: '' })).toBeUndefined();
  });

  it('still has every scheduled position after the sync that pushed their first checkpoint', async () => {
    const { store, training } = await open();
    const queue = await matesQueue(training, { max: 30 });
    await training.attempt(right(queue[0]!, 'mates1', { result: 'wrong', grade: 'again' }), 'no. 1 wrong');
    await store.push();
    // The checkpoint makes a schedule file the store did not have. One sync pulls, then pushes it.
    await training.checkpoint('Session ended');
    await store.sync();
    expect(store.state.waiting).toBe(0);
    await training.load();
    expect(training.state.items.has(queue[0]!.id)).toBe(true);
    expect((await matesQueue(training, { max: 30 })).map((item) => item.position.number)).toEqual([2, 3, 4, 5, 6]);
  });

  it('takes a position noted as deleted off the schedule, from the checkpoint and from later attempts', async () => {
    const first = await open();
    const queue = await matesQueue(first.training, { max: 30 });
    await first.training.attempt(right(queue[0]!, 'mates1', { result: 'wrong', grade: 'again' }), 'no. 1 wrong');
    await first.training.attempt(right(queue[1]!, 'mates1', { result: 'wrong', grade: 'again' }), 'no. 2 wrong');
    await first.training.checkpoint('Session ended');
    await first.store.push();
    const scheduled = (training: Training) => [queue[0]!.id, queue[1]!.id].map((id) => training.state.items.has(id));
    expect(scheduled(first.training)).toEqual([true, true]);

    // The second position is deleted from its set, which the store's file of deleted positions says.
    await first.store.writeFile(REMOVED_PATH, removedText([{ day: DAY, item: queue[1]!.id, set: queue[1]!.set }]), 'A deleted position noted');
    await first.store.push();

    // Another device starts from the checkpoint, which still has the position: it is dropped, and no review of it is due.
    const today = addDays(DAY, 1);
    const other = await open(first.provider, today, new MemoryDevice(), 'iPad');
    expect(scheduled(other.training)).toEqual([true, false]);
    expect((await matesQueue(other.training, { max: 30 })).filter((item) => item.kind === 'review').map((item) => item.id)).toEqual([queue[0]!.id]);

    // A device that still shows the old position records an attempt at it: it counts as tried, and is not scheduled.
    await other.training.attempt(right(queue[1]!, 'mates1', { result: 'wrong', grade: 'again' }), 'the deleted one, wrong again');
    expect(scheduled(other.training)).toEqual([true, false]);
    expect(other.training.attempts.at(-1)!.item).toBe(queue[1]!.id);

    // The next checkpoint writes the schedule without it.
    await other.training.checkpoint('Session ended');
    await other.store.push();
    const schedule = [...first.provider.files].filter(([path]) => path.startsWith('state/schedule/mates-in-1/')).map(([, text]) => text).join('');
    expect(schedule).toContain(queue[0]!.id);
    expect(schedule).not.toContain(queue[1]!.id);
  });

  it('repeats the day from where it began, and records nothing of the repeat', async () => {
    const numbers = async (training: Training) => (await matesQueue(training, { max: 30 })).map((item) => [item.kind, item.position.number]);
    // The day before: two mates, one of them missed.
    const first = await open();
    const queue = await matesQueue(first.training, { max: 30 });
    await first.training.attempt(right(queue[0]!, 'mates1'), 'no. 1 right');
    await first.training.attempt(right(queue[1]!, 'mates1', { result: 'wrong', grade: 'again' }), 'no. 2 wrong');
    await first.store.push();

    // Today: the review and two new ones, and the checkpoint at the end of the session.
    const today = addDays(DAY, 1);
    const { provider, store, training } = await open(first.provider, today, first.device);
    const morning = await numbers(training);
    expect(morning.slice(0, 3)).toEqual([['review', 2], ['new', 3], ['new', 4]]);
    for (const item of (await matesQueue(training, { max: 30 })).slice(0, 3)) await training.attempt(right(item, 'mates1'), 'answered');
    await training.checkpoint('Session ended');
    await store.push();
    expect(await numbers(training)).toEqual([['new', 5], ['new', 6]]);

    const commits = provider.commits.length;
    const stored = new Map(provider.files);
    const repeat = new Training({ store, label: 'PC', now: training.now, random: seeded(5), unrecorded: true });
    await repeat.load();
    // The day stands as it began: the same positions in the same order, and the same session number.
    expect(await numbers(repeat)).toEqual(morning);
    expect(repeat.attempts.map((line) => line.day)).toEqual([DAY, DAY]);
    expect(repeat.sessionsOf(today)).toEqual([]);

    // What is answered in the repeat moves the repeat on, and goes nowhere else.
    const again = await matesQueue(repeat, { max: 30 });
    await repeat.attempt(right(again[0]!, 'mates1'), 'answered in the repeat');
    await repeat.visionAnswers([{ time: repeat.now().toISOString(), drill: 'find', level: '1', run: 'r', side: 'white', item: 'e4', answer: 'e4', result: 'right', ms: '900' } as never], 'a run of the repeat');
    await repeat.checkpoint('never written');
    await store.push();
    expect(await numbers(repeat)).toEqual(morning.slice(1));
    expect(repeat.vision).toHaveLength(1);
    expect(store.state.waiting).toBe(0);
    expect(provider.commits.length).toBe(commits);
    expect(new Map(provider.files)).toEqual(stored);
    await expect(repeat.rebuild()).rejects.toThrow();

    // The training itself knows nothing of it.
    await training.load();
    expect(training.attempts.filter((line) => line.day === today)).toHaveLength(3);
    expect(await numbers(training)).toEqual([['new', 5], ['new', 6]]);
  });

  it('fetches the days from before those the device keeps for a repeat, and says so when it cannot', async () => {
    const [mate] = await matesQueue((await open()).training, { max: 30 });
    const old = addDays(DAY, -90);
    const line = formatLine(ATTEMPT_COLUMNS, attempt({ day: old, item: mate!.id, result: 'wrong', grade: 'again' }));
    const withOld = () => new MemoryProvider({ ...files, [attemptsPath(old)]: `${ATTEMPT_COLUMNS.join(',')}\n${line}\n` });

    const { store, training } = await open(withOld());
    // The device keeps the last weeks, so the training does not have that day.
    expect(await store.read(attemptsPath(old))).toBeUndefined();
    expect(training.state.items.has(mate!.id)).toBe(false);
    const repeat = new Training({ store, label: 'PC', now: training.now, unrecorded: true });
    await repeat.load();
    expect(await store.read(attemptsPath(old))).toBeDefined();
    expect(repeat.state.items.get(mate!.id)?.result).toBe('wrong');
    // The lists hold the last weeks only, as they do in training.
    expect(repeat.attempts).toEqual([]);

    const away = await open(withOld());
    away.provider.offline = true;
    await expect(new Training({ store: away.store, label: 'PC', now: away.training.now, unrecorded: true }).load()).rejects.toThrow(/whole record/);
  });

  it('records the answers of a Vision run in the day file of the Vision record', async () => {
    const { provider, store, training } = await open();
    const answers = ['e4', 'f6', 'a1'].map((asked, index) => ({
      time: new Date(at(DAY).getTime() + index * 1500).toISOString(), drill: 'find', side: 'white', run: '1', gate: '1', asked, answer: asked, ok: '1', ms: '1200',
    }));
    await training.visionAnswers(answers, "Vision: Find square, White's side, 3 answers");
    await store.push();
    expect(provider.files.get(visionPath(DAY))!.trim().split('\n')).toHaveLength(4);
    expect(training.state.gated.get('find:white')!.run).toMatchObject({ right: 3, wrong: 0, complete: true });
  });
});
