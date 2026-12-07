// Practice: what it offers and where its positions come from. A tile per
// drill; positions only from those the routine has already shown; nothing of
// it reaches the record.

import type { Routine } from '../config/schema.ts';
import { inForm, pickForm } from '../drills/forms.ts';
import { RUN_NAMES, VISION_LEVELS, runKey, visionLevel } from '../drills/vision.ts';
import type { VisionRun } from '../drills/vision.ts';
import { collectionOf } from '../progress/progress.ts';
import { themeOfSet } from '../state/state.ts';
import type { Drill, TrainingState } from '../state/state.ts';
import { themeName } from './queues.ts';
import type { EndingItem, PositionItem } from './queues.ts';
import type { Training } from './training.ts';

/** Positions already shown that belong together: a collection, a theme, a Calculation level or an ending. */
export interface PracticeSource {
  key: string;
  name: string;
  ids: string[];
  /** The set files they are in. */
  sets: string[];
}

const CALC_NAMES: Record<string, string> = { 'mates-in-2': 'Mate in 2', 'mates-in-3': 'Mate in 3', 'win-material': 'Win material' };

function sourceName(drill: Drill, set: string): { key: string; name: string } {
  if (drill === 'calc') {
    const folder = set.split('/')[0]!;
    return { key: folder, name: CALC_NAMES[folder] ?? folder };
  }
  const key = collectionOf(set);
  const theme = themeOfSet(set);
  if (theme !== undefined) return { key, name: themeName(theme) };
  if (drill === 'endings') return { key, name: themeName(key.slice('endings/'.length).replaceAll('-', ' ')) };
  if (drill === 'tactics') return { key, name: `Own games: ${key.split('/').slice(1).join('/')}` };
  return { key, name: key.split('/').slice(1).join('/') };
}

/** The positions of a drill that the routine has shown, by what Practice lets you choose between. */
export function shownSources(state: TrainingState, drill: Drill): PracticeSource[] {
  const sources = new Map<string, PracticeSource & { files: Set<string> }>();
  for (const [id, item] of state.items) {
    if (item.drill !== drill) continue;
    const { key, name } = sourceName(drill, item.set);
    const source = sources.get(key) ?? { key, name, ids: [], sets: [], files: new Set<string>() };
    source.ids.push(id);
    source.files.add(item.set);
    sources.set(key, source);
  }
  // In the order of the set files, which for the endings is the order they are learned in.
  return [...sources.values()]
    .map(({ files, ...source }) => ({ ...source, sets: [...files].sort() }))
    .sort((a, b) => (a.sets[0]! < b.sets[0]! ? -1 : 1));
}

export type TileGroup = 'Vision' | 'Knight routes' | 'Patterns' | 'Calculation' | 'Endings';

export interface PracticeTile {
  key: string;
  group: TileGroup;
  name: string;
  /** How it runs: a timed Vision run, knight routes one after the other, or positions of a drill. */
  kind: 'vision' | 'knight' | Drill;
  /** For a Vision run: the drill and the side. */
  run?: VisionRun;
  /** For positions: what there is to choose between. A tile with one source has no choice. */
  sources: PracticeSource[];
  /** Whether it can be started: a position drill needs positions the routine has shown. */
  available: boolean;
}

/**
 * The tiles of the Practice screen: the square drills for either side, the
 * later Vision drills already opened, Knight routes, Mates in 1, Tactics, and
 * each Calculation level and each ending the routine has already opened.
 */
export function practiceTiles(state: TrainingState, routine: Routine): PracticeTile[] {
  const tiles: PracticeTile[] = [];
  for (const run of VISION_LEVELS.slice(0, visionLevel(state, routine) + 1).flat()) {
    tiles.push({ key: `vision:${runKey(run)}`, group: 'Vision', name: RUN_NAMES[runKey(run)]!, kind: 'vision', run, sources: [], available: true });
  }
  tiles.push({ key: 'knight', group: 'Knight routes', name: 'Knight routes', kind: 'knight', sources: [], available: true });

  const mates = shownSources(state, 'mates1');
  tiles.push({ key: 'mates1', group: 'Patterns', name: 'Mates in 1', kind: 'mates1', sources: mates, available: mates.length > 0 });
  const tactics = shownSources(state, 'tactics');
  tiles.push({ key: 'tactics', group: 'Patterns', name: 'Tactics', kind: 'tactics', sources: tactics, available: tactics.length > 0 });

  const calc = shownSources(state, 'calc');
  if (calc.length === 0) tiles.push({ key: 'calc', group: 'Calculation', name: 'Calculation', kind: 'calc', sources: [], available: false });
  for (const source of calc) tiles.push({ key: `calc:${source.key}`, group: 'Calculation', name: source.name, kind: 'calc', sources: [source], available: true });

  for (const source of shownSources(state, 'endings')) {
    tiles.push({ key: source.key, group: 'Endings', name: source.name, kind: 'endings', sources: [source], available: true });
  }
  return tiles;
}

/**
 * Gives out the positions of the chosen sources one at a time, in mixed order
 * and each in a form its position allows, until every one was given once.
 */
export class PracticeQueue {
  private readonly training: Training;
  private readonly ids: string[];
  private readonly sets: string[];
  private fetched = false;

  constructor(training: Training, sources: readonly PracticeSource[]) {
    this.training = training;
    this.sets = [...new Set(sources.flatMap((source) => source.sets))];
    const ids = sources.flatMap((source) => source.ids);
    for (let index = ids.length - 1; index > 0; index--) {
      const other = Math.floor(training.random() * (index + 1));
      [ids[index], ids[other]] = [ids[other]!, ids[index]!];
    }
    this.ids = ids;
  }

  /** How many positions are still to come, at most. */
  get left(): number {
    return this.ids.length;
  }

  async next(): Promise<PositionItem | undefined> {
    const { training } = this;
    if (!this.fetched) {
      // The set files are fetched if they are new or changed; without a connection the device's copies serve.
      this.fetched = true;
      const wanted = new Set(this.sets);
      await training.store.sync((path) => wanted.has(path));
    }
    for (;;) {
      const id = this.ids.shift();
      if (id === undefined) return undefined;
      const position = await training.store.position(id);
      // A position whose set file is gone, or not on this device, is passed over.
      if (!position) continue;
      const form = pickForm(position.fen, training.random);
      const theme = themeOfSet(position.file);
      return { id, set: position.file, kind: 'review', form, position: inForm(position, form), ...(theme === undefined ? {} : { theme }) };
    }
  }

  /** The next position as the ending drill takes it. */
  async nextEnding(): Promise<EndingItem | undefined> {
    for (;;) {
      const item = await this.next();
      if (!item) return undefined;
      // `next` gave the position in its form already; the ending drill wants the FEN alone.
      const { fen } = item.position;
      if (fen !== undefined) return { id: item.id, set: item.set, kind: 'review', form: item.form, fen, number: item.position.number };
    }
  }
}
