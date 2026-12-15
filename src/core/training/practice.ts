// Practice: what it offers and where its positions come from. A tile per
// drill; set positions only from those the routine has already shown, and for
// the endings fresh positions made from their pieces; nothing of it reaches
// the record.

import type { Routine } from '../config/schema.ts';
import { lettersOfName } from '../drills/ending.ts';
import { inForm, isForm, pickForm, transformFen } from '../drills/forms.ts';
import { DRILL_NAMES, VISION_LEVELS, visionLevel } from '../drills/vision.ts';
import type { VisionDrill, VisionRun } from '../drills/vision.ts';
import { collectionOf } from '../progress/progress.ts';
import { drillOfSet, isRandomEnding, themeOfSet } from '../state/state.ts';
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

/** The collection a set file belongs to, with the name Practice gives it. */
export function sourceName(drill: Drill, set: string): { key: string; name: string } {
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

export type TileGroup = 'Vision' | 'Patterns' | 'Calculation' | 'Endings';

export interface PracticeTile {
  key: string;
  group: TileGroup;
  name: string;
  /** How it runs: a timed Vision run, knight routes one after the other, or positions of a drill. */
  kind: 'vision' | 'knight' | Drill;
  /** For a Vision drill: its runs, one for each side where the side matters. */
  runs?: VisionRun[];
  /** For an ending: its name in the routine and the winner's pieces, from which fresh positions are made. */
  ending?: { name: string; letters: string };
  /** For positions: what there is to choose between. A tile with one source has no choice. */
  sources: PracticeSource[];
  /** Whether it can be started: a position drill needs positions the routine has shown. */
  available: boolean;
}

/**
 * The tiles of the Practice screen: the square drills, the later Vision drills
 * already opened, Knight routes, Mate in 1, Tactics, each Calculation level
 * the routine has already opened, and every ending of the routine's order. A drill that is
 * trained from both sides is one tile; the side is chosen on its screen.
 */
export function practiceTiles(state: TrainingState, routine: Routine): PracticeTile[] {
  const tiles: PracticeTile[] = [];
  const drills = new Map<VisionDrill, VisionRun[]>();
  for (const run of VISION_LEVELS.slice(0, visionLevel(state, routine) + 1).flat()) drills.set(run.drill, [...(drills.get(run.drill) ?? []), run]);
  for (const [drill, runs] of drills) tiles.push({ key: `vision:${drill}`, group: 'Vision', name: DRILL_NAMES[drill], kind: 'vision', runs, sources: [], available: true });
  // Knight routes is a block of its own in the routine; here it stands with the other board-vision drills.
  tiles.push({ key: 'knight', group: 'Vision', name: 'Knight routes', kind: 'knight', sources: [], available: true });

  const mates = shownSources(state, 'mates1');
  tiles.push({ key: 'mates1', group: 'Patterns', name: 'Mate in 1', kind: 'mates1', sources: mates, available: mates.length > 0 });
  const tactics = shownSources(state, 'tactics');
  tiles.push({ key: 'tactics', group: 'Patterns', name: 'Tactics', kind: 'tactics', sources: tactics, available: tactics.length > 0 });

  const calc = shownSources(state, 'calc');
  if (calc.length === 0) tiles.push({ key: 'calc', group: 'Calculation', name: 'Calculation', kind: 'calc', sources: [], available: false });
  for (const source of calc) tiles.push({ key: `calc:${source.key}`, group: 'Calculation', name: source.name, kind: 'calc', sources: [source], available: true });

  // Endings are practiced on fresh positions, random placements of an ending's pieces, so each one is open
  // from the first day, whatever the routine has reached. An ending whose name does not spell its pieces has no tile.
  for (const name of routine.endings.order) {
    const letters = lettersOfName(name);
    if (letters !== undefined) tiles.push({ key: `endings/${name}`, group: 'Endings', name: themeName(name.replaceAll('-', ' ')), kind: 'endings', ending: { name, letters }, sources: [], available: true });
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
}

/** One position to practice: a set position with its solution, or an ending to play out. */
export type PracticeItem = { type: 'position'; item: PositionItem } | { type: 'ending'; item: EndingItem };

/**
 * A position of the record, in the form it was shown in: a set position by its
 * Id, a random ending position by its FEN. Nothing when its set file is gone,
 * or not on this device and out of reach.
 */
export async function recordedPosition(training: Training, at: { item: string; set: string; form: string }): Promise<PracticeItem | undefined> {
  const form = isForm(at.form) ? at.form : '';
  const ending = drillOfSet(at.set) === 'endings';
  if (ending && isRandomEnding(at.item)) return { type: 'ending', item: { id: at.item, set: at.set, kind: 'review', form, fen: transformFen(at.item, form) } };
  // The set file is fetched if it is new or changed; without a connection the device's copy serves.
  await training.store.sync((path) => path === at.set);
  const position = await training.store.position(at.item);
  if (!position) return undefined;
  if (ending) {
    if (position.fen === undefined) return undefined;
    return { type: 'ending', item: { id: at.item, set: position.file, kind: 'review', form, fen: transformFen(position.fen, form), number: position.number } };
  }
  const theme = themeOfSet(position.file);
  return { type: 'position', item: { id: at.item, set: position.file, kind: 'review', form, position: inForm(position, form), ...(theme === undefined ? {} : { theme }) } };
}
