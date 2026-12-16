import { describe, expect, it } from 'vitest';
import { blocksText, mergeBlocks } from '../config/blocks.ts';
import { loadConfig, readConfigFile } from '../config/load.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine, SessionLine } from '../record/files.ts';
import { HISTORY_PATH, STATUS_PATH, readHistory, readSchedule, readStatus, schedulePath, scheduleText, statusText } from '../state/checkpoint.ts';
import { rebuild } from '../state/rebuild.ts';
import { replay } from '../state/apply.ts';
import { emptyState, rulesOf } from '../state/state.ts';
import { DataStore } from '../store/dataStore.ts';
import { MemoryDevice } from '../store/device.ts';
import { MemoryProvider } from '../store/memoryProvider.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import { matesQueue } from '../training/queues.ts';
import { Training } from '../training/training.ts';
import { guardedLimit, guardsOn, recallOn } from './guards.ts';
import { planOptions } from '../drills/vision.ts';
import { planDay, sessionAfter } from './plan.ts';
import { closeLine, holding, openLine, sessionView } from './session.ts';

const files = sampleFiles();
const config = loadConfig({
  routine: files['config/routine.yaml'],
  blocks: files['config/blocks.yaml'],
  profile: files['config/profile.yaml'],
  scheduler: files['config/scheduler.yaml'],
}).config!;
const rules = rulesOf(config);
const DAY = '2026-12-07';

/** Vision on its first level, nothing passed yet: five runs of 2 minutes. */
const FIRST = { visionSeconds: () => 600 };

/** Each block with its one limit: its minutes, or its positions written as "10p". */
const minutes = (blocks: { block: string; seconds?: number; positions?: number }[]) => blocks.map((block) => [block.block, block.seconds === undefined ? `${block.positions}p` : block.seconds / 60]);

describe('the day plan', () => {
  it('is the block list of the config on a day of the standard length', () => {
    const plan = planDay(config, 'standard', 120, FIRST);
    expect(minutes(plan)).toEqual([['vision', 10], ['knight', 5], ['mates1', 15], ['tactics', 25], ['calc', 30], ['endings', '10p']]);
    expect(plan.find((block) => block.block === 'mates1')).toEqual({ block: 'mates1', seconds: 900 });
    expect(plan.find((block) => block.block === 'endings')).toEqual({ block: 'endings', positions: 10 });
    expect(plan.find((block) => block.block === 'vision')!.positions).toBeUndefined();
  });

  it('scales minutes and positions for other lengths', () => {
    const long = planDay(config, 'standard', 150, FIRST);
    expect(minutes(long)).toEqual([['vision', 12.5], ['knight', 6.25], ['mates1', 18.75], ['tactics', 31.25], ['calc', 37.5], ['endings', '13p']]);
    const shorter = planDay(config, 'standard', 90, FIRST);
    expect(shorter.find((block) => block.block === 'calc')).toEqual({ block: 'calc', seconds: 1350 });
    expect(shorter.find((block) => block.block === 'endings')).toEqual({ block: 'endings', positions: 8 });
  });

  it('fills a short day by priority, with reviews only', () => {
    const hour = planDay(config, 'standard', 60, FIRST);
    expect(minutes(hour)).toEqual([['mates1', 15], ['tactics', 25], ['calc', 20]]);
    expect(hour[0]).toMatchObject({ reviewsOnly: true });
    expect(hour[1]).toMatchObject({ reviewsOnly: true });
    // Tactics would get 15 of its 25 minutes: more than half, so it stays.
    expect(minutes(planDay(config, 'standard', 30, FIRST))).toEqual([['mates1', 15], ['tactics', 15]]);
  });

  it('gives a block limited by its positions its share of them on a short day, at no cost in time', () => {
    // An hour without Tactics: Mate in 1 15 and Calculation 30 leave 15 minutes, which Vision and Knight routes take.
    // The endings come before those two in the priority, and take none of the time.
    const hour = planDay(config, 'standard', 60, { ...FIRST, tacticsClosed: true });
    expect(minutes(hour)).toEqual([['vision', 10], ['knight', 5], ['mates1', 15], ['calc', 30], ['endings', '5p']]);
    // Once the time is used up, nothing more is given, whatever limits it.
    expect(minutes(planDay(config, 'standard', 45, { ...FIRST, tacticsClosed: true }))).toEqual([['mates1', 15], ['calc', 30]]);
  });

  it('drops a block that would get less than half its minutes and gives its time to the one before', () => {
    const tight = structuredClone(config);
    tight.routine.session.short_day_at_most = 60;
    // 50 minutes: Mate in 1 15, Tactics 25, and 10 of Calculation's 30, which is too little.
    expect(minutes(planDay(tight, 'standard', 50, FIRST))).toEqual([['mates1', 15], ['tactics', 35]]);
  });

  it('makes Vision as long as its runs of the day together, where its first drill is listed', () => {
    const asked: string[] = [];
    const options = { visionSeconds: (type: string) => (asked.push(type), 360) };
    expect(planDay(config, 'standard', 120, options)[0]).toEqual({ block: 'vision', seconds: 360 });
    expect(planDay(config, 'consolidation', 150, options)[0]).toEqual({ block: 'vision', seconds: 450 });
    expect(asked).toEqual(['standard', 'consolidation']);
    // The limits of the made-up store: with nothing passed, five runs of 2 minutes.
    expect(planDay(config, 'standard', 120, planOptions(emptyState(), config, DAY))[0]).toEqual({ block: 'vision', seconds: 600 });
  });

  it('has the mixed test on a consolidation day, and no Knight routes block once it has retired', () => {
    expect(planDay(config, 'consolidation', 120, FIRST).map((block) => block.block)).toEqual(['vision', 'knight', 'mates1', 'tactics', 'mixed', 'calc', 'endings']);
    expect(minutes(planDay(config, 'standard', 120, { visionSeconds: () => 900, knightRetired: true })).slice(0, 2)).toEqual([['vision', 15], ['mates1', 15]]);
  });

  it('leaves Tactics out until it opens, and gives its minutes to Calculation up to the cap', () => {
    const closed = { ...FIRST, tacticsClosed: true };
    // A standard day: Calculation's 30 minutes and the 25 of Tactics, held at the cap of 45.
    expect(minutes(planDay(config, 'standard', 120, closed)).slice(2)).toEqual([['mates1', 15], ['calc', 45], ['endings', '10p']]);
    // A consolidation day: 30 and 15.
    expect(minutes(planDay(config, 'consolidation', 120, closed)).slice(2)).toEqual([['mates1', 10], ['mixed', '20p'], ['calc', 45], ['endings', '8p']]);
    // A short day goes by the priority, without it.
    const tight = structuredClone(config);
    tight.routine.session.short_day_at_most = 60;
    expect(minutes(planDay(tight, 'standard', 45, closed))).toEqual([['mates1', 15], ['calc', 30]]);
    // With nothing played, Tactics is closed.
    expect(planDay(config, 'standard', 120, planOptions(emptyState(), config, DAY)).some((block) => block.block === 'tactics')).toBe(false);
  });

  it('makes every sixth counted session a consolidation session', () => {
    expect(sessionAfter(0, config)).toEqual({ number: 1, type: 'standard' });
    expect(sessionAfter(4, config)).toEqual({ number: 5, type: 'standard' });
    expect(sessionAfter(5, config)).toEqual({ number: 6, type: 'consolidation' });
    expect(sessionAfter(11, config)).toEqual({ number: 12, type: 'consolidation' });
  });
});

describe('the session as its lines tell it', () => {
  const start = sessionView(config, DAY, [], { number: 3, type: 'standard', length: 120 }, FIRST);
  const sitting = (block: string, device: string, started: string, part: Partial<SessionLine> = {}): SessionLine => ({
    ...openLine(start, start.blocks.find((entry) => entry.block === block)!, { started: `${DAY}T${started}.000Z`, device, app: '0.4.0' }),
    ...part,
  });
  const done = (line: SessionLine, activeSeconds: number, endedBy: string, items = 0) =>
    closeLine(line, { ended: new Date(Date.parse(line.started) + activeSeconds * 1000).toISOString(), activeSeconds, items, endedBy });

  it('starts with the first block and nobody holding it', () => {
    expect(start).toMatchObject({ number: 3, type: 'standard', length: 120, started: false, activeSeconds: 0 });
    expect(start.current!.block).toBe('vision');
    expect(holding(start, 'PC')).toEqual({ by: 'nobody' });
  });

  it('adds up the sittings of a block and moves on when one ended it', () => {
    const lines = [
      done(sitting('vision', 'PC', '18:00:00'), 600, 'time', 5),
      done(sitting('knight', 'PC', '18:10:00'), 120, 'pause', 9),
      done(sitting('knight', 'PC', '18:20:00'), 180, 'time', 14),
      sitting('mates1', 'PC', '18:24:00'),
    ];
    const view = sessionView(config, DAY, lines, { number: 9, type: 'consolidation', length: 30 }, FIRST);
    // What the session is was settled by its first line.
    expect(view).toMatchObject({ number: 3, type: 'standard', length: 120, started: true, activeSeconds: 900 });
    expect(view.blocks[1]).toMatchObject({ block: 'knight', usedSeconds: 300, items: 23, ended: 'time' });
    expect(view.current!.block).toBe('mates1');
    expect(holding(view, 'PC')).toMatchObject({ by: 'this', open: true });
    expect(holding(view, 'iPad')).toMatchObject({ by: 'other', open: true });
  });

  it('gives the minutes Mate in 1 and Tactics left to Calculation, up to the cap', () => {
    const lines = [
      done(sitting('vision', 'PC', '18:00:00'), 600, 'time'),
      done(sitting('knight', 'PC', '18:10:00'), 300, 'time'),
      done(sitting('mates1', 'PC', '18:15:00'), 480, 'empty', 12),
    ];
    // Mate in 1 left 7 of its 15 minutes.
    expect(sessionView(config, DAY, lines, start, FIRST).blocks.find((block) => block.block === 'calc')!.seconds).toBe(37 * 60);
    lines.push(done(sitting('tactics', 'PC', '18:23:00'), 60, 'empty', 1));
    const view = sessionView(config, DAY, lines, start, FIRST);
    // Tactics left 24 more, and 45 minutes is the most Calculation takes.
    expect(view.blocks.find((block) => block.block === 'calc')!.seconds).toBe(45 * 60);
    expect(view.current!.block).toBe('calc');
  });

  it('is finished when every block ended, and says which device paused it where', () => {
    const paused = sessionView(config, DAY, [done(sitting('vision', 'iPad', '18:00:00'), 300, 'pause', 2)], start, FIRST);
    const held = holding(paused, 'PC');
    expect(held).toMatchObject({ by: 'other', open: false });
    expect(paused.current!.block).toBe('vision');
    expect(paused.current!.usedSeconds).toBe(300);

    const all = start.blocks.map((block, index) => done(sitting(block.block, 'PC', `18:${String(index).padStart(2, '0')}:00`), 30, 'skipped'));
    // A line for a break, as earlier versions wrote them, is no block of the day and no training time.
    const rest: SessionLine = { ...all[0]!, block: 'break', started: `${DAY}T18:30:00.000Z`, active_s: '300', ended_by: 'time' };
    const view = sessionView(config, DAY, [...all, rest], start, FIRST);
    expect(view.current).toBeUndefined();
    expect(view.blocks.map((block) => block.block)).toEqual(['vision', 'knight', 'mates1', 'tactics', 'calc', 'endings']);
    expect(view.activeSeconds).toBe(180);
  });
});

describe('the guards', () => {
  const attempt = (part: Partial<AttemptLine>): AttemptLine => ({
    time: `${part.day ?? DAY}T18:00:00.000Z`, day: DAY, block: 'mates1', kind: 'review', set: 'mates-in-1/sample.pgn', item: 'a', form: '', result: 'right', grade: 'good', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '', device: 'PC', ...part,
  });
  const seconds = { mates1: { seconds: 900 }, tactics: { seconds: 1500 }, endings: { seconds: 1800 } };

  it('halve the new items while recall on reviews is below the line, never below the floor', () => {
    const lines = Array.from({ length: 10 }, (_, index) => attempt({ item: `i${index}`, time: `${DAY}T18:00:${10 + index}.000Z`, ...(index < 2 ? { result: 'wrong', grade: 'again' } : {}) }));
    expect(recallOn(lines, DAY, 30)).toEqual({ reviews: 10, right: 8, share: 0.8 });
    const guards = guardsOn(replay({ attempts: lines, vision: [], sessions: [] }, rules), lines, DAY, config.routine, seconds);
    expect(guards.recall.active).toBe(true);
    expect(guardedLimit(15, guards, config.routine)).toBe(7);
    expect(guardedLimit(4, guards, config.routine)).toBe(3);
    // New items, retries and Calculation's returns are not reviews.
    const others = [attempt({ kind: 'new', result: 'wrong', grade: 'again' }), attempt({ kind: 'retry', grade: '' }), attempt({ kind: 'review', block: 'calc', grade: '', result: 'missed' })];
    expect(recallOn(others, DAY, 30).reviews).toBe(0);
    expect(guardsOn(replay({ attempts: [], vision: [], sessions: [] }, rules), others, DAY, config.routine, seconds).recall.active).toBe(false);
  });

  it('hold new items back when the due reviews would take most of the block', () => {
    // 100 mates seen ten days ago and missed, so that all are due today; each review takes 8 seconds.
    const before = addDays(DAY, -10);
    const first = Array.from({ length: 100 }, (_, index) => attempt({ kind: 'new', item: `m${index}`, day: before, time: `${before}T18:00:00.${String(index).padStart(3, '0')}Z`, result: 'wrong', grade: 'again' }));
    const reviews = Array.from({ length: 5 }, (_, index) => attempt({ item: `m${index}`, day: addDays(DAY, -2), time: `${addDays(DAY, -2)}T18:00:0${index}.000Z`, ms: '8000' }));
    const state = replay({ attempts: [...first, ...reviews], vision: [], sessions: [] }, rules);
    const guards = guardsOn(state, [...first, ...reviews], DAY, config.routine, seconds);
    expect(guards.backlog.mates1).toMatchObject({ active: true, due: 95, estimateSeconds: 760, limitSeconds: 900 * 0.6667 });
    expect(guards.backlog.tactics.active).toBe(false);
    // A block limited by its positions is weighed by the number of reviews due against them.
    const counted = guardsOn(state, [...first, ...reviews], DAY, config.routine, { mates1: { positions: 120 } });
    expect(counted.backlog.mates1).toMatchObject({ active: true, due: 95, limitSeconds: 0, limitReviews: 120 * 0.6667 });
    expect(guardsOn(state, [...first, ...reviews], DAY, config.routine, { mates1: { positions: 150 } }).backlog.mates1.active).toBe(false);
  });

  it('hold new items back when due reviews were left unfinished two days running', () => {
    const d1 = addDays(DAY, -3);
    const d2 = addDays(DAY, -2);
    const d3 = addDays(DAY, -1);
    const lines = [
      attempt({ kind: 'new', item: 'x', day: d1, time: `${d1}T18:00:00.000Z`, result: 'wrong', grade: 'again' }),
      attempt({ kind: 'new', item: 'y', day: d2, time: `${d2}T18:00:00.000Z` }),
      attempt({ kind: 'new', item: 'z', day: d3, time: `${d3}T18:00:00.000Z` }),
      attempt({ kind: 'new', item: 'w', time: `${DAY}T18:00:00.000Z` }),
    ];
    // x was due on d2 and on d3 and was left both days.
    const state = replay({ attempts: lines, vision: [], sessions: [] }, rules);
    expect(state.dayEnds.map((end) => [end.day, end.left.mates1])).toEqual([[d2, 1], [d3, 1]]);
    expect(guardsOn(state, lines, DAY, config.routine, seconds).backlog.mates1).toMatchObject({ active: true, unfinished: true });
    // Left on one day only: no guard.
    const once = replay({ attempts: lines.slice(1), vision: [], sessions: [] }, rules);
    expect(guardsOn(once, lines, DAY, config.routine, seconds).backlog.mates1.unfinished).toBe(false);
  });
});

describe('the checkpoint', () => {
  const at = (day: string) => {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number];
    return new Date(year, month - 1, date, 18, 0, 0);
  };
  async function open(provider: MemoryProvider, day: string, label: string, device = new MemoryDevice()) {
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
    return { store, training, device, tick };
  }
  const answer = (item: { id: string; set: string; kind: string; form: string }, result = 'right') => ({
    block: 'mates1', kind: item.kind, set: item.set, item: item.id, form: item.form, result, grade: result === 'right' ? 'good' : 'again', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '',
  });
  const sittingOf = async (training: Training, tick: () => Date, activeSeconds: number) => {
    const day = training.today();
    const view = sessionView(training.config!, day, training.sessionsOf(day), { ...training.sessionOn(day), length: 120 }, FIRST);
    const line = openLine(view, view.current!, { started: tick().toISOString(), device: training.label, app: 'test' });
    await training.sessionLine(closeLine(line, { ended: tick().toISOString(), activeSeconds, items: 3, endedBy: 'pause' }), 'Vision paused');
  };

  it('writes the state down and reads it back the same', () => {
    const lines: AttemptLine[] = [
      { time: `${DAY}T18:00:00.000Z`, day: DAY, block: 'mates1', kind: 'new', set: 'mates-in-1/sample.pgn', item: 'a', form: '', result: 'right', grade: 'good', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '', device: 'PC' },
      { time: `${DAY}T18:01:00.000Z`, day: DAY, block: 'calc', kind: 'new', set: 'mates-in-2/sample.pgn', item: 'b', form: '', result: 'found', grade: '', ms: '90000', moves: '', par: '', rating: '', rd: '', note: '', device: 'PC' },
      { time: `${DAY}T18:02:00.000Z`, day: DAY, block: 'tactics', kind: 'new', set: 'tactics/fork/1000-1099.pgn', item: 'c', form: '', result: 'right', grade: 'easy', ms: '3000', moves: '', par: '', rating: '1050', rd: '80', note: '', device: 'iPad' },
    ];
    const vision = [{ time: `${DAY}T17:00:00.000Z`, day: DAY, drill: 'find', side: 'white', run: '1', gate: '1', asked: 'e4', answer: 'e4', ok: '1', ms: '1200', device: 'PC' }];
    const state = replay({ attempts: lines, vision, sessions: [] }, rules);
    const read = readStatus(statusText(state, { written: 'now', sessions: 4 }))!;
    expect(read.status.sessions).toBe(4);
    for (const set of ['mates-in-1/sample.pgn', 'mates-in-2/sample.pgn', 'tactics/fork/1000-1099.pgn']) {
      const text = scheduleText([...state.items].filter(([, item]) => item.set === set));
      for (const [id, item] of readSchedule(set, text)) read.state.items.set(id, item);
    }
    expect(read.state).toEqual(state);
    expect(schedulePath('tactics/fork/1000-1099.pgn')).toBe('state/schedule/tactics/fork/1000-1099.csv');
  });

  it('lets another device start from it and apply only the lines written since', async () => {
    const provider = new MemoryProvider(files);
    const pc = await open(provider, DAY, 'PC');
    const queue = await matesQueue(pc.training, { max: 30 });
    await pc.training.attempt(answer(queue[0]!), 'no. 1');
    await pc.training.attempt(answer(queue[1]!, 'wrong'), 'no. 2');
    await sittingOf(pc.training, pc.tick, 2400);
    await pc.training.checkpoint('Session 1 ended');
    await pc.store.push();
    expect(provider.files.has(STATUS_PATH)).toBe(true);
    expect(provider.files.get(schedulePath(queue[0]!.set))!.trim().split('\n')).toHaveLength(3);
    expect(readHistory(provider.files.get(HISTORY_PATH))).toMatchObject([{ day: DAY, session: '1', type: 'standard', active_s: '2400', counted: '1', new_items: '2' }]);
    // Nothing new: no second checkpoint.
    const commits = provider.commits.length;
    await pc.training.checkpoint('again');
    await pc.store.push();
    expect(provider.commits).toHaveLength(commits);

    // One more answer the same evening, after the checkpoint.
    await pc.training.attempt(answer(queue[2]!), 'no. 3');
    await pc.store.push();

    const next = addDays(DAY, 1);
    const ipad = await open(provider, next, 'iPad');
    expect(ipad.training.state.items.size).toBe(3);
    expect(ipad.training.state.items.get(queue[0]!.id)).toEqual(pc.training.state.items.get(queue[0]!.id));
    expect(ipad.training.state.items.get(queue[2]!.id)!.seen).toBe(1);
    expect(ipad.training.sessionOn(next)).toEqual({ number: 2, type: 'standard' });
    expect((await matesQueue(ipad.training, { max: 30 })).map((item) => [item.kind, item.position.number]).slice(0, 2)).toEqual([['review', 2], ['new', 4]]);

    // Without the day files a device that keeps no records still knows every position from the checkpoint.
    for (const path of [...provider.files.keys()]) if (path.startsWith('log/attempts/')) provider.files.delete(path);
    const bare = await open(new MemoryProvider(Object.fromEntries(provider.files)), next, 'Phone');
    expect(bare.training.state.items.size).toBe(2);
  });

  it('does not count a session under the routine minutes, so the next day has its number again', async () => {
    const provider = new MemoryProvider(files);
    const pc = await open(provider, DAY, 'PC');
    await sittingOf(pc.training, pc.tick, 600);
    await pc.training.checkpoint('Session 1 ended');
    await pc.store.push();
    const later = await open(provider, addDays(DAY, 1), 'PC', pc.device);
    expect(later.training.history()).toMatchObject([{ day: DAY, counted: '' }]);
    expect(later.training.sessionOn(addDays(DAY, 1))).toEqual({ number: 1, type: 'standard' });
  });

  it('is the same after a rebuild from the whole record', async () => {
    const provider = new MemoryProvider(files);
    let device = new MemoryDevice();
    for (let index = 0; index < 3; index++) {
      const day = addDays(DAY, index);
      const pc = await open(provider, day, 'PC', device);
      device = pc.device;
      for (const item of (await matesQueue(pc.training, { max: 3, newLimit: 2 })).slice(0, 3)) await pc.training.attempt(answer(item, index === 1 ? 'wrong' : 'right'), 'answer');
      await sittingOf(pc.training, pc.tick, 2000);
      await pc.training.checkpoint(`Session ${index + 1} ended`);
      await pc.store.push();
    }
    const status = provider.files.get(STATUS_PATH)!;
    const history = provider.files.get(HISTORY_PATH)!;
    const schedule = provider.files.get(schedulePath('mates-in-1/sample.pgn'))!;
    expect(readHistory(history).map((line) => [line.session, line.counted])).toEqual([['1', '1'], ['2', '1'], ['3', '1']]);

    const again = await open(provider, addDays(DAY, 2), 'PC', device);
    await again.training.rebuild();
    const strip = (text: string) => text.replace(/^written: .*$/m, '');
    expect(strip(provider.files.get(STATUS_PATH)!)).toBe(strip(status));
    expect(provider.files.get(schedulePath('mates-in-1/sample.pgn'))).toBe(schedule);
    expect(provider.files.get(HISTORY_PATH)).toBe(history);

    // And the pure function gives what the device worked out step by step.
    const all = rebuild({ attempts: again.training.attempts, vision: again.training.vision, sessions: again.training.sessions }, config);
    expect(all.state.items).toEqual(again.training.state.items);
  });
});

describe('block limits changed on two devices', () => {
  const base = config.blocks;
  const change = (type: 'standard' | 'consolidation', block: string, part: object) => {
    const next = structuredClone(base);
    Object.assign(next[type].find((entry) => entry.block === block)!, part);
    return next;
  };

  it('are written as a file the config check accepts', () => {
    expect(readConfigFile('blocks', blocksText(base)).value).toEqual(base);
  });

  it('keep what each side changed, and where both changed the same limit the later change', () => {
    const theirs = change('standard', 'mates1', { minutes: 20 });
    theirs.standard.find((entry) => entry.block === 'calc')!.positions = 12;
    const ours = change('standard', 'tactics', { positions: 20 });
    ours.standard.find((entry) => entry.block === 'calc')!.positions = 8;
    const { merged, conflicts } = mergeBlocks(base, theirs, ours);
    expect(merged.standard.find((entry) => entry.block === 'mates1')!.minutes).toBe(20);
    expect(merged.standard.find((entry) => entry.block === 'tactics')!.positions).toBe(20);
    expect(merged.standard.find((entry) => entry.block === 'calc')!.positions).toBe(8);
    expect(conflicts).toEqual(['standard, calc, positions']);
  });

  it('take each Vision drill as a limit of its own', () => {
    const drill = (blocks: typeof base, name: string) => blocks.standard.find((entry) => entry.drill === name)!;
    const theirs = structuredClone(base);
    drill(theirs, 'find').minutes = 6;
    drill(theirs, 'colors').minutes = 4;
    const ours = structuredClone(base);
    drill(ours, 'name').minutes = 3;
    drill(ours, 'colors').minutes = 1;
    const { merged, conflicts } = mergeBlocks(base, theirs, ours);
    expect(['find', 'name', 'colors'].map((name) => drill(merged, name).minutes)).toEqual([6, 3, 1]);
    expect(conflicts).toEqual(['standard, vision colors, minutes']);
  });

  it('are combined when the push finds the file changed in the store', async () => {
    const provider = new MemoryProvider(files);
    const open = async (label: string) => {
      const store = new DataStore({ device: new MemoryDevice(), provider, label });
      await store.open();
      await store.sync('none');
      return store;
    };
    const pc = await open('PC');
    const ipad = await open('iPad');
    const was = files['config/blocks.yaml']!;
    await pc.writeFile('config/blocks.yaml', blocksText(change('standard', 'mates1', { minutes: 20 })), 'Block limits changed', was);
    await pc.push();
    await ipad.writeFile('config/blocks.yaml', blocksText(change('consolidation', 'mixed', { positions: 15 })), 'Block limits changed', was);
    // The change applies on the device at once, before any push.
    expect(ipad.state.config!.blocks.consolidation.find((entry) => entry.block === 'mixed')!.positions).toBe(15);
    await ipad.push();
    const stored = readConfigFile('blocks', provider.files.get('config/blocks.yaml')!).value!;
    expect(stored.standard.find((entry) => entry.block === 'mates1')!.minutes).toBe(20);
    expect(stored.consolidation.find((entry) => entry.block === 'mixed')!.positions).toBe(15);
    expect(ipad.state.notice).toBeUndefined();
    expect(ipad.state.config!.blocks.standard.find((entry) => entry.block === 'mates1')!.minutes).toBe(20);
  });
});
