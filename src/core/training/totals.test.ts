import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/load.ts';
import type { BlockName } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import type { BlockProgress, SessionView } from '../session/session.ts';
import { DataStore } from '../store/dataStore.ts';
import { MemoryDevice } from '../store/device.ts';
import { MemoryProvider } from '../store/memoryProvider.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import { endingQueue, matesQueue, tacticsQueue } from './queues.ts';
import type { PositionItem } from './queues.ts';
import { dayTotals } from './totals.ts';
import { Training } from './training.ts';

const DAY = '2026-12-07';

async function open(provider = new MemoryProvider(sampleFiles()), day = DAY, scope: 'all' | 'none' = 'all') {
  let now = new Date(`${day}T18:00:00`).getTime();
  const tick = () => new Date((now += 1000));
  const store = new DataStore({ device: new MemoryDevice(), provider, label: 'PC', now: tick });
  await store.open();
  await store.sync(scope);
  const training = new Training({ store, label: 'PC', now: tick, random: seeded(5) });
  await training.load();
  return { provider, store, training };
}

const viewOf = (day: string, blocks: (Partial<BlockProgress> & { block: BlockName })[]): SessionView => ({
  day,
  number: 1,
  type: 'standard',
  started: true,
  blocks: blocks.map((block) => ({ usedSeconds: 0, items: 0, ...block })),
  activeSeconds: 0,
});
const total = async (training: Training, block: Partial<BlockProgress> & { block: BlockName }) => (await dayTotals(training, viewOf(training.today(), [block]))).get(block.block);

const answer = (training: Training, item: PositionItem, block: string, result: 'right' | 'wrong') =>
  training.attempt(
    { block, kind: item.kind, set: item.set, item: item.id, form: item.form, result, grade: result === 'right' ? 'good' : 'again', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '' },
    'answer',
  );

describe('the positions a block has today', () => {
  it('are fewer than its limit where the day holds fewer, and stay the same as they are answered', async () => {
    const { provider, store, training } = await open();
    const mates = await matesQueue(training, { max: 30 });
    expect(mates).toHaveLength(6);
    expect(await total(training, { block: 'mates1', positions: 30 })).toBe(6);
    expect(await total(training, { block: 'mates1', positions: 4 })).toBe(4);
    // Nothing is due yet, so a block of reviews only has nothing.
    expect(await total(training, { block: 'mates1', positions: 30, reviewsOnly: true })).toBe(0);

    await answer(training, mates[0]!, 'mates1', 'right');
    await answer(training, mates[1]!, 'mates1', 'wrong');
    expect(await total(training, { block: 'mates1', positions: 30, items: 2 })).toBe(6);
    // Run out of positions, the block had as many as were done; ended by its number, it had that.
    expect(await total(training, { block: 'mates1', positions: 30, items: 2, ended: 'empty' })).toBe(2);
    expect(await total(training, { block: 'mates1', positions: 2, items: 2, ended: 'count' })).toBe(2);

    // The next day the missed one is due again, beside the four never shown.
    await store.push();
    const next = await open(provider, addDays(DAY, 1));
    expect(await total(next.training, { block: 'mates1', positions: 30 })).toBe((await matesQueue(next.training, { max: 30 })).length);
    expect(await total(next.training, { block: 'mates1', positions: 30, reviewsOnly: true })).toBe(1);
  });

  it('are never more new mates than the day takes', async () => {
    const files = sampleFiles();
    const routine = files['config/routine.yaml']!.replace('new_per_day: { normal: 15,', 'new_per_day: { normal: 3,');
    expect(loadConfig({ routine, blocks: files['config/blocks.yaml'], profile: files['config/profile.yaml'], scheduler: files['config/scheduler.yaml'] }).config).toBeDefined();
    const { training } = await open(new MemoryProvider({ ...files, 'config/routine.yaml': routine }));
    expect(await total(training, { block: 'mates1', positions: 30 })).toBe(3);
  });

  it('are the length of the queue in Tactics and Endings too, and the limit where routes are made as needed', async () => {
    const { training } = await open();
    expect(await total(training, { block: 'tactics', positions: 25 })).toBe((await tacticsQueue(training, { max: 25 })).length);
    const endings = await endingQueue(training);
    expect(await total(training, { block: 'endings', positions: 50 })).toBe(Math.min(50, endings.items.length + endings.extras));
    expect(await total(training, { block: 'knight', positions: 30 })).toBe(30);
    expect(await total(training, { block: 'vision', seconds: 600 })).toBeUndefined();
  });

  it('are the limit while the files of a set were not read', async () => {
    const { training } = await open(undefined, DAY, 'none');
    expect(await total(training, { block: 'endings', positions: 10 })).toBe(10);
    expect(await total(training, { block: 'calc', positions: 10 })).toBe(10);
    // Mates are held to the new ones of a day all the same.
    expect(await total(training, { block: 'mates1', positions: 30 })).toBe(15);
  });
});
