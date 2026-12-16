import { describe, expect, it } from 'vitest';
import type { BlockName } from '../config/schema.ts';
import { openLine } from '../session/session.ts';
import { DataStore } from '../store/dataStore.ts';
import { MemoryDevice } from '../store/device.ts';
import { MemoryProvider } from '../store/memoryProvider.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import { CalcNew, calcLevel, endingQueue, matesQueue } from './queues.ts';
import { dayTotals } from './totals.ts';
import { Training } from './training.ts';
import { dayView } from './view.ts';

const DAY = '2026-12-07';

async function open(label: string, provider: MemoryProvider, hour: number) {
  let now = new Date(`${DAY}T${hour}:00:00`).getTime();
  const tick = () => new Date((now += 1000));
  const store = new DataStore({ device: new MemoryDevice(), provider, label, now: tick });
  await store.open();
  await store.sync('all');
  const training = new Training({ store, label, now: tick, random: seeded(5) });
  await training.load();
  return { store, training, tick };
}

/** The positions still to come in a block, as the block itself asks for them. */
const toCome: Record<string, (training: Training) => Promise<{ id: string; set: string; kind: string }[]>> = {
  mates1: (training) => matesQueue(training, { max: 30 }),
  endings: async (training) => (await endingQueue(training)).items,
  calc: async (training) => {
    const source = new CalcNew(training, calcLevel(training.standing, training.config!.routine));
    const items = [];
    for (let item = await source.next(); item; item = await source.next()) items.push(item);
    return items;
  },
};

describe("today's session on the screens", () => {
  for (const block of ['mates1', 'calc', 'endings'] as const satisfies readonly BlockName[]) {
    it(`counts the positions of ${block} from the answers, also those of a sitting that was never closed`, async () => {
      const files = sampleFiles();
      const blocks = files['config/blocks.yaml']!.replace(/\{ block: (mates1|calc), +minutes: \d+ \}/g, '{ block: $1, positions: 30 }');
      const provider = new MemoryProvider({ ...files, 'config/blocks.yaml': blocks });
      const pc = await open('PC', provider, 18);
      const view = dayView(pc.training, DAY);
      const planned = view.blocks.find((entry) => entry.block === block)!;
      const before = (await dayTotals(pc.training, view)).get(block)!;
      expect(planned.items).toBe(0);

      // A sitting of two answers that the PC leaves open: its line still says 0.
      await pc.training.sessionLine(openLine(view, planned, { started: pc.tick().toISOString(), device: 'PC', app: 'test' }), 'started');
      for (const item of (await toCome[block]!(pc.training)).slice(0, 2)) {
        await pc.training.attempt(
          { block, kind: item.kind, set: item.set, item: item.id, form: '', result: block === 'calc' ? 'calculated' : block === 'endings' ? 'easy' : 'right', grade: block === 'calc' ? '' : 'good', ms: '5000', moves: '', par: '', rating: '', rd: '', note: '' },
          'answer',
        );
      }
      await pc.store.push();

      const phone = await open('iPhone', provider, 19);
      const there = dayView(phone.training, DAY);
      const entry = there.blocks.find((other) => other.block === block)!;
      expect(phone.training.sessionsOf(DAY).map((line) => line.items)).toEqual(['0']);
      expect(entry.items).toBe(2);
      expect(phone.training.itemsOn(block, DAY)).toBe(2);
      // The number of all is what it was before the first answer.
      expect((await dayTotals(phone.training, there)).get(block)).toBe(before);
    });
  }
});
