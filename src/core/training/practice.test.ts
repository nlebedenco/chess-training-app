import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/load.ts';
import { attemptsPath } from '../record/files.ts';
import type { AttemptLine } from '../record/files.ts';
import { replay } from '../state/apply.ts';
import { rulesOf } from '../state/state.ts';
import { DataStore } from '../store/dataStore.ts';
import { MemoryDevice } from '../store/device.ts';
import { MemoryProvider } from '../store/memoryProvider.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import { matesQueue } from './queues.ts';
import { PracticeQueue, practiceTiles, shownSources } from './practice.ts';
import { Training } from './training.ts';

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
  time: `${DAY}T18:00:00.000Z`,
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
const state = (attempts: AttemptLine[]) => replay({ attempts, vision: [], sessions: [] }, rulesOf(config));

const shown = state([
  attempt({ item: 'm1' }),
  attempt({ item: 'm2' }),
  attempt({ item: 'm3', set: 'mates-in-1/2-polgar.pgn' }),
  attempt({ item: 't1', block: 'tactics', set: 'tactics/fork/1100-1199.pgn' }),
  attempt({ item: 't2', block: 'tactics', set: 'tactics/fork/1000-1099.pgn' }),
  attempt({ item: 't3', block: 'tactics', set: 'tactics/pin/1000-1099.pgn', result: 'wrong', grade: 'again' }),
  attempt({ item: 't4', block: 'tactics', set: 'own-games/1-sample.pgn' }),
  attempt({ item: 'c1', block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'calculated', grade: '' }),
  attempt({ item: 'c2', block: 'calc', set: 'win-material/1000-1099.pgn', result: 'missed', grade: '' }),
  attempt({ item: 'e1', block: 'endings', set: 'endings/2-rook.pgn' }),
  attempt({ item: 'e2', block: 'endings', set: 'endings/1-queen.pgn' }),
  attempt({ item: 'e3', block: 'endings', set: 'endings/1-queen.pgn', result: 'failed', grade: 'again' }),
]);

describe('what Practice can draw from', () => {
  it('groups the mates in 1 shown by collection', () => {
    expect(shownSources(shown, 'mates1')).toEqual([
      // In the order of their files: the number each name begins with.
      { key: 'mates-in-1/sample', name: 'sample', ids: ['m1', 'm2'], sets: ['mates-in-1/1-sample.pgn'] },
      { key: 'mates-in-1/polgar', name: 'polgar', ids: ['m3'], sets: ['mates-in-1/2-polgar.pgn'] },
    ]);
  });

  it('groups tactics by theme over all its rating files, with own-game positions apart', () => {
    expect(shownSources(shown, 'tactics').map((source) => [source.key, source.name, source.ids, source.sets])).toEqual([
      ['own-games/sample', 'Own games: sample', ['t4'], ['own-games/1-sample.pgn']],
      ['tactics/fork', 'Fork', ['t1', 't2'], ['tactics/fork/1000-1099.pgn', 'tactics/fork/1100-1199.pgn']],
      ['tactics/pin', 'Pin', ['t3'], ['tactics/pin/1000-1099.pgn']],
    ]);
  });

  it('groups Calculation by level and the endings by ending, in the order they are learned', () => {
    expect(shownSources(shown, 'calc').map((source) => [source.key, source.name, source.ids])).toEqual([
      ['mates-in-2', 'Mate in 2', ['c1']],
      ['win-material', 'Win material', ['c2']],
    ]);
    expect(shownSources(shown, 'endings').map((source) => [source.name, source.ids])).toEqual([
      ['Queen', ['e2', 'e3']],
      ['Rook', ['e1']],
    ]);
  });

  it('has nothing for a drill the routine has not shown yet', () => {
    expect(shownSources(state([]), 'tactics')).toEqual([]);
  });
});

describe('the tiles', () => {
  it('on day one offer the square drills and knight routes, and name the position drills without opening them', () => {
    const tiles = practiceTiles(state([]), routine);
    expect(tiles.filter((tile) => tile.kind === 'vision').map((tile) => [tile.name, tile.runs!.map((run) => run.side)])).toEqual([
      ['Find square', ['white', 'black']],
      ['Name square', ['white', 'black']],
      ['Square colors', ['']],
    ]);
    expect(tiles.filter((tile) => tile.kind !== 'vision').map((tile) => [tile.group, tile.name, tile.available])).toEqual([
      ['Vision', 'Knight routes', true],
      ['Patterns', 'Mate in 1', false],
      ['Patterns', 'Tactics', false],
      ['Calculation', 'Calculation', false],
      ['Endings', 'Queen', true],
      ['Endings', 'Rook', true],
      ['Endings', 'Two rooks', true],
      ['Endings', 'Two bishops', true],
      ['Endings', 'Bishop knight', true],
    ]);
    expect(new Set(tiles.map((tile) => tile.key)).size).toBe(tiles.length);
  });

  it('open with what the routine has shown: a tile per Calculation level', () => {
    const tiles = practiceTiles(shown, routine);
    const of = (group: string) => tiles.filter((tile) => tile.group === group);
    expect(of('Patterns').map((tile) => [tile.name, tile.available, tile.sources.length])).toEqual([
      ['Mate in 1', true, 2],
      ['Tactics', true, 3],
    ]);
    expect(of('Calculation').map((tile) => [tile.name, tile.kind, tile.sources.length])).toEqual([
      ['Mate in 2', 'calc', 1],
      ['Win material', 'calc', 1],
    ]);
    // The endings do not wait for the routine: each is practiced on fresh positions made from its pieces.
    expect(of('Endings').map((tile) => [tile.name, tile.ending!.letters, tile.sources.length])).toEqual([
      ['Queen', 'Q', 0],
      ['Rook', 'R', 0],
      ['Two rooks', 'RR', 0],
      ['Two bishops', 'BB', 0],
      ['Bishop knight', 'BN', 0],
    ]);
    // The later Vision drills stay closed until their level opens.
    expect(tiles.some((tile) => tile.runs?.[0]?.drill === 'diagonals')).toBe(false);
  });
});

describe('a practice queue', () => {
  const at = (day: string): Date => {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number];
    return new Date(year, month - 1, date, 18, 0, 0);
  };

  async function open(seed = 5) {
    const provider = new MemoryProvider(files);
    const clock = { now: at(DAY) };
    const store = new DataStore({ device: new MemoryDevice(), provider, label: 'PC', now: () => clock.now });
    await store.open();
    await store.sync();
    const training = new Training({
      store,
      label: 'PC',
      now: () => {
        clock.now = new Date(clock.now.getTime() + 1000);
        return clock.now;
      },
      random: seeded(seed),
    });
    await training.load();
    return { provider, store, training };
  }

  it('gives each position shown once, in mixed order, and writes nothing', async () => {
    const { provider, store, training } = await open();
    const queue = await matesQueue(training, { max: 30 });
    const seen = queue.slice(0, 4);
    for (const item of seen) {
      await training.attempt(
        { block: 'mates1', kind: item.kind, set: item.set, item: item.id, form: item.form, result: 'right', grade: 'good', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '' },
        `Mate in 1: no. ${item.position.number}`,
      );
    }
    await store.sync();
    const record = provider.files.get(attemptsPath(DAY));
    const dueBefore = [...training.state.items].map(([id, item]) => [id, item.due, item.seen]);

    const [tile] = practiceTiles(training.standing, routine).filter((entry) => entry.key === 'mates1');
    expect(tile!.available).toBe(true);
    expect(tile!.sources[0]!.ids.slice().sort()).toEqual(seen.map((item) => item.id).sort());

    const practice = new PracticeQueue(training, tile!.sources);
    expect(practice.left).toBe(4);
    const given = [];
    for (let item = await practice.next(); item; item = await practice.next()) given.push(item);
    expect(given.map((item) => item.id).sort()).toEqual(seen.map((item) => item.id).sort());
    expect(given.every((item) => item.kind === 'review' && item.set === 'mates-in-1/1-sample.pgn' && item.position.id === item.id)).toBe(true);
    expect(await practice.next()).toBeUndefined();

    // Nothing of it reaches the record or the review dates.
    await store.sync();
    expect(provider.files.get(attemptsPath(DAY))).toBe(record);
    expect([...training.state.items].map(([id, item]) => [id, item.due, item.seen])).toEqual(dueBefore);
  });

  it('mixes the order and the forms from one run to the next', async () => {
    const orders = new Set<string>();
    const forms = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      const { training } = await open(seed);
      const ids = (await matesQueue(training, { max: 30 })).map((item) => item.id);
      const practice = new PracticeQueue(training, [{ key: 'all', name: 'all', ids, sets: ['mates-in-1/1-sample.pgn'] }]);
      const given = [];
      for (let item = await practice.next(); item; item = await practice.next()) given.push(item);
      expect(given).toHaveLength(ids.length);
      orders.add(given.map((item) => item.id).join(' '));
      for (const item of given) forms.add(item.form);
    }
    expect(orders.size).toBeGreaterThan(1);
    expect(forms.size).toBeGreaterThan(1);
  });

  it('passes over a position whose set file is gone', async () => {
    const { training } = await open();
    const queenIds = [...files['sets/endings/1-queen.pgn']!.matchAll(/\[Id "([^"]+)"\]/g)].map((match) => match[1]!);
    const practice = new PracticeQueue(training, [{ key: 'endings/queen', name: 'Queen', ids: ['gone', ...queenIds], sets: ['endings/1-queen.pgn'] }]);
    const given = [];
    for (let item = await practice.next(); item; item = await practice.next()) given.push(item);
    expect(given.map((item) => item.id).sort()).toEqual([...queenIds].sort());
    expect(given.every((item) => item.set === 'endings/1-queen.pgn')).toBe(true);
  });
});
