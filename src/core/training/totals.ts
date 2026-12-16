// How many positions each block of the day really has. A block's limit is the
// most it takes; the day can hold fewer: Mate in 1 gives 15 new positions a
// day, so with no review due it has 15 of its 30. The screens show this number
// from the start, so that a block's count ends where it said it would.
//
// It is worked out from the record and from what the device holds, without
// fetching anything. Where that does not tell, the limit is taken.

import type { BlockName } from '../config/schema.ts';
import { guardedLimit, guardsOn } from '../session/guards.ts';
import type { BlockProgress, SessionView } from '../session/session.ts';
import { tacticsOf } from '../state/levels.ts';
import { dueItems } from '../state/state.ts';
import { calcLevel, endingQueue, endingsProgress, matesNewPerDay, newToday, puzzlesPerDay } from './queues.ts';
import type { Training } from './training.ts';

/** What a block takes today beside its limit: whether reviews only, and the most new positions, after the guards. */
export interface BlockRules {
  reviewsOnly: boolean;
  newLimit?: number;
}

export function blockRules(training: Training, view: SessionView, block: BlockProgress): BlockRules {
  const { routine } = training.config!;
  const guards = guardsOn(training.state, training.attempts, view.day, routine, Object.fromEntries(view.blocks.map((entry) => [entry.block, entry])));
  const guarded = block.block === 'mates1' || block.block === 'tactics' || block.block === 'endings' ? guards.backlog[block.block].active : false;
  return {
    // A block under its backlog guard takes no new items until the backlog clears.
    reviewsOnly: block.reviewsOnly === true || guarded,
    ...(block.block === 'mates1' ? { newLimit: guardedLimit(matesNewPerDay(training.state, routine), guards, routine) } : {}),
    ...(block.block === 'tactics' ? { newLimit: guardedLimit(routine.tactics.mix.per_day.max, guards, routine) } : {}),
  };
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, number) => total + number, 0);

/** The number of positions of each block that is limited by its positions, those done included. */
export async function dayTotals(training: Training, view: SessionView): Promise<Map<BlockName, number>> {
  const { state, store } = training;
  const { routine } = training.config!;
  const today = training.today();
  const held = await store.sets();
  const known = await store.knownSetFiles();

  /** How many positions of a set folder were never shown. Without end where the device has not read all of its files. */
  const unseen = (setFolder: string): number => {
    const folder = `${setFolder.replace(/^sets\//, '')}/`;
    const sets = held.filter((set) => set.path.startsWith(folder));
    if (known.some((path) => path.startsWith(folder) && !sets.some((set) => set.path === path))) return Infinity;
    return sum(sets.map((set) => set.entries.filter((entry) => entry.id !== undefined && !state.items.has(entry.id)).length));
  };

  /** How many positions are left for a block, when it may show `room` more. */
  const left = async (block: BlockProgress, room: number): Promise<number> => {
    const { reviewsOnly, newLimit } = blockRules(training, view, block);
    switch (block.block) {
      case 'mates1': {
        const due = dueItems(state, 'mates1', today).length;
        return reviewsOnly ? due : due + Math.max(0, Math.min(newLimit! - newToday(state, 'mates1', today), unseen(routine.mates1.set)));
      }
      case 'tactics': {
        const tactics = tacticsOf(training.standing);
        if (tactics.started === '') return 0;
        const due = dueItems(state, 'tactics', today).length;
        if (reviewsOnly) return due;
        const { learn, probe } = routine.tactics;
        const own = Math.max(0, Math.min(unseen(routine.tactics.own_games.set), room - due));
        const probes = sum(
          tactics.themes
            .filter((theme) => theme.phase === 'maintain' && theme.due !== undefined && theme.due <= today)
            .map((theme) => Math.max(0, probe.puzzles - (theme.probe?.day === today ? theme.probe.done : 0))),
        );
        const fresh = Math.max(0, puzzlesPerDay(training, room - due - own - probes, newLimit));
        // Themes in Mix take whatever the day has; those being learned take what their phase still wants.
        const wanted = tactics.themes.some((theme) => theme.phase === 'mix')
          ? Infinity
          : sum(tactics.themes.map((theme) => (theme.phase === 'learn' ? learn.puzzles - theme.count : theme.phase === 'refresh' ? probe.puzzles - theme.count : 0)).map((count) => Math.max(0, count)));
        return due + own + probes + Math.min(fresh, wanted);
      }
      case 'mixed': {
        const patterns = [...state.items.values()].filter((item) => (item.drill === 'mates1' || item.drill === 'tactics') && item.last !== today).length;
        if (patterns >= room) return room;
        const endings = (await endingsProgress(training)).filter((ending) => ending.passed).flatMap((ending) => ending.positions);
        return patterns + Math.min(endings.filter((position) => state.items.get(position.id)?.last !== today).length, routine.consolidation.mixed_test.ending_items.min);
      }
      case 'calc':
        return dueItems(state, 'calc', today).length + unseen(calcLevel(training.standing, routine).set);
      case 'endings': {
        if (unseen('sets/endings') === Infinity) return Infinity;
        const plan = await endingQueue(training, reviewsOnly ? { reviewsOnly } : {});
        return plan.items.length + plan.extras;
      }
      default:
        // Knight routes are made as they are needed.
        return Infinity;
    }
  };

  const totals = new Map<BlockName, number>();
  for (const block of view.blocks) {
    if (block.positions === undefined) continue;
    const room = Math.max(0, block.positions - block.items);
    // A block that ran out of positions had as many as were done.
    totals.set(block.block, block.ended === 'empty' ? block.items : block.ended === 'count' ? block.positions : block.items + Math.min(room, await left(block, room)));
  }
  return totals;
}
