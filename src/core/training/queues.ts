// What each block shows today, in order: reviews due first, the one longest
// due first, then new positions in the sequence of their set.

import type { Routine } from '../config/schema.ts';
import { classifySetFile, compareSetPaths, themeFolder } from '../sets/layout.ts';
import { firstMoveChecks } from '../sets/solution.ts';
import type { StoredPosition } from '../sets/readSet.ts';
import { blocksSinceMaterial, calcLevelIndex, materialDue, ratingsOf, tacticsOf } from '../state/levels.ts';
import type { CalcLevel, ThemeState } from '../state/levels.ts';
import { dueItems, endingOfSet, isRandomEnding, newCalc, share, themeOfSet } from '../state/state.ts';
import type { Drill, ItemState, TrainingState } from '../state/state.ts';
import type { StoredSet } from '../store/dataStore.ts';
import { inForm, pickForm, transformFen } from '../drills/forms.ts';
import type { Form } from '../drills/forms.ts';
import type { Training } from './training.ts';

/** A position as a block shows it. */
export interface PositionItem {
  id: string;
  /** Its set file, as a path under sets/. */
  set: string;
  kind: 'new' | 'review' | 'probe';
  /** The form it is shown in; a first showing is always as stored. */
  form: Form;
  /** The position in that form. */
  position: StoredPosition;
  /** A theme named before the answer: the Learn phase and the refresher. */
  label?: string;
  /** The theme it is filed under, named once the answer is in. */
  theme?: string;
}

const folderOf = (setFolder: string): string => setFolder.replace(/^sets\//, '');

/** The set files the device holds under a folder, in the order their names give them: by the number each begins with. */
export async function setsUnder(training: Training, folder: string): Promise<StoredSet[]> {
  return (await training.store.sets()).filter((set) => set.path.startsWith(`${folder}/`)).sort((a, b) => compareSetPaths(a.path, b.path));
}

/**
 * Fetches the set files a block needs if they are new or changed: those under
 * its folders and those of the positions due for review. Without a connection
 * the block runs with what the device holds.
 */
export async function fetchSets(training: Training, folders: readonly string[], drill?: Drill): Promise<void> {
  const files = new Set<string>();
  if (drill) for (const [, item] of dueItems(training.state, drill, training.today())) files.add(item.set);
  await training.store.sync((path) => files.has(path) || folders.some((folder) => path.startsWith(`${folderOf(folder)}/`)));
}

function shuffle<T>(items: T[], random: () => number): T[] {
  for (let index = items.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [items[index], items[other]] = [items[other]!, items[index]!];
  }
  return items;
}

/** The positions of a drill due today: the one longest due first, those due on the same day in mixed order. */
export async function dueQueue(training: Training, drill: Drill, wanted: (item: ItemState) => boolean = () => true): Promise<PositionItem[]> {
  const due = dueItems(training.state, drill, training.today()).filter(([, item]) => wanted(item));
  const byDay = new Map<string, string[]>();
  for (const [id, item] of due) byDay.set(item.due!, [...(byDay.get(item.due!) ?? []), id]);
  const queue: PositionItem[] = [];
  for (const ids of byDay.values()) {
    for (const id of shuffle(ids, training.random)) {
      const position = await training.store.position(id);
      // A position whose set file this device could not fetch waits for a connection.
      if (!position) continue;
      const form = pickForm(position.fen, training.random);
      const theme = themeOfSet(position.file);
      queue.push({ id, set: position.file, kind: 'review', form, position: inForm(position, form), ...(theme === undefined ? {} : { theme }) });
    }
  }
  return queue;
}

/** A theme's name as Lichess writes it, in words: discoveredAttack is "Discovered attack". */
export const themeName = (theme: string): string => {
  const words = theme.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Positions of a rated folder that were never shown, nearest a target rating
 * first: the file whose range holds the target, then the files next to it by
 * distance; within a file, in its sequence.
 */
export async function ratedQueue(training: Training, folder: string, target: number, count: number, skip: ReadonlySet<string> = new Set(), kind: 'new' | 'probe' = 'new'): Promise<PositionItem[]> {
  const queue: PositionItem[] = [];
  if (count <= 0) return queue;
  const distance = (set: StoredSet): number => {
    const range = set.info?.range;
    if (!range) return Number.POSITIVE_INFINITY;
    return target < range.low ? range.low - target : target > range.high ? target - range.high : 0;
  };
  const sets = (await setsUnder(training, folderOf(folder))).filter((set) => set.info?.range !== undefined).sort((a, b) => distance(a) - distance(b) || (a.path < b.path ? -1 : 1));
  for (const set of sets) {
    for (const entry of set.entries) {
      if (entry.id === undefined || training.state.items.has(entry.id) || skip.has(entry.id)) continue;
      const position = await training.store.position(entry.id);
      if (!position || position.file !== set.path || position.number !== entry.number) continue;
      const theme = themeOfSet(set.path);
      queue.push({ id: entry.id, set: set.path, kind, form: '', position, ...(theme === undefined ? {} : { theme }) });
      if (queue.length >= count) return queue;
    }
  }
  return queue;
}

/** Fetches a rated folder's files near a target rating, if they are new or changed. */
export async function fetchRated(training: Training, folders: readonly string[], target: number, spread: number): Promise<void> {
  const wanted = folders.map((folder) => `${folderOf(folder)}/`);
  await training.store.sync((path) => {
    if (!wanted.some((folder) => path.startsWith(folder))) return false;
    const range = classifySetFile(path).info?.range;
    return range !== undefined && range.high >= target - spread && range.low <= target + spread;
  });
}

/** The first positions of a set folder that were never shown, in the sequence of its files. */
export async function newQueue(training: Training, setFolder: string, count: number, skip: ReadonlySet<string> = new Set()): Promise<PositionItem[]> {
  const queue: PositionItem[] = [];
  if (count <= 0) return queue;
  for (const set of await setsUnder(training, folderOf(setFolder))) {
    for (const entry of set.entries) {
      if (entry.id === undefined || training.state.items.has(entry.id) || skip.has(entry.id)) continue;
      const position = await training.store.position(entry.id);
      // A record with an error has no stored position; an Id used twice belongs to the first record that has it.
      if (!position || position.file !== set.path || position.number !== entry.number) continue;
      queue.push({ id: entry.id, set: set.path, kind: 'new', form: '', position });
      if (queue.length >= count) return queue;
    }
  }
  return queue;
}

/** Today's number of new mates in 1, before any guard. */
export function matesNewPerDay(state: TrainingState, routine: Routine): number {
  const limits = routine.mates1.new_per_day;
  return state.mates1Raised ? limits.raised : limits.normal;
}

/** How many positions of a drill were shown for the first time today. */
export const newToday = (state: TrainingState, drill: Drill, today: string): number =>
  [...state.items.values()].filter((item) => item.drill === drill && item.first === today).length;

export interface PatternOptions {
  reviewsOnly?: boolean;
  /** The most positions the block can show, so that no more are read than can be used. */
  max: number;
  /** Today's limit for new mates in 1, after the guards. */
  newLimit?: number;
}

/** Mate in 1: reviews due, then new mates up to today's limit. */
export async function matesQueue(training: Training, options: PatternOptions): Promise<PositionItem[]> {
  const routine = training.config!.routine;
  const reviews = await dueQueue(training, 'mates1');
  if (options.reviewsOnly) return reviews;
  const limit = options.newLimit ?? matesNewPerDay(training.state, routine);
  const left = Math.min(limit - newToday(training.state, 'mates1', training.today()), options.max - reviews.length);
  return [...reviews, ...(await newQueue(training, routine.mates1.set, left))];
}

/** Today's new theme puzzles still to come: as many as fit the block next to what comes before them, within the routine's daily band, after the guards. */
export function puzzlesPerDay(training: Training, room: number, newLimit?: number): number {
  const { per_day } = training.config!.routine.tactics.mix;
  const cap = newLimit ?? per_day.max;
  const perDay = Math.min(cap, Math.max(Math.min(per_day.min, cap), Math.min(per_day.max, room)));
  const today = training.today();
  return perDay - training.attempts.filter((line) => line.day === today && line.kind === 'new' && line.set.startsWith('tactics/')).length;
}

export interface TacticsPlan {
  queue: PositionItem[];
  /** Themes that need more puzzles than the store has near the wanted rating. */
  short: string[];
}

/** The rating files fetched around a wanted rating: this far to either side. */
const RATING_SPREAD = 300;

/**
 * Tactics: reviews due, then the probes due, then new own-game positions, then
 * the themes: Learn puzzles with their theme named, and Mix puzzles unlabeled
 * and in mixed order. Until Tactics opens there is nothing, own-game
 * positions included.
 */
export async function tacticsPlan(training: Training, options: PatternOptions): Promise<TacticsPlan> {
  const routine = training.config!.routine;
  const rules = training.replayRules!;
  const today = training.today();
  const standing = training.standing;
  const tactics = tacticsOf(standing);
  if (tactics.started === '') return { queue: [], short: [] };
  const reviews = await dueQueue(training, 'tactics');
  if (options.reviewsOnly) return { queue: reviews, short: [] };
  const own = await newQueue(training, routine.tactics.own_games.set, options.max - reviews.length);

  const rating = ratingsOf(standing, rules).overall.rating;
  const { learn, mix, probe } = routine.tactics;
  const folder = (theme: ThemeState): string => `${routine.tactics.set}/${themeFolder(theme.name)}`;
  const short: string[] = [];
  const taken = new Set<string>();
  const take = async (theme: ThemeState, below: number, count: number, kind: 'new' | 'probe', label: boolean): Promise<PositionItem[]> => {
    if (count <= 0) return [];
    await fetchRated(training, [folder(theme)], rating - below, RATING_SPREAD);
    let items = await ratedQueue(training, folder(theme), rating - below, count, taken, kind);
    if (items.length < count) {
      // Nothing left near the wanted rating: the rest of the theme's files are looked at too.
      await training.store.sync((path) => path.startsWith(`${folderOf(folder(theme))}/`));
      items = await ratedQueue(training, folder(theme), rating - below, count, taken, kind);
    }
    if (items.length < count) short.push(theme.name);
    for (const item of items) taken.add(item.id);
    return label ? items.map((item) => ({ ...item, label: themeName(theme.name) })) : items;
  };

  const probes: PositionItem[] = [];
  for (const theme of tactics.themes) {
    if (theme.phase !== 'maintain' || theme.due === undefined || theme.due > today) continue;
    const done = theme.probe && theme.probe.day === today ? theme.probe.done : 0;
    probes.push(...(await take(theme, probe.below_rating, probe.puzzles - done, 'probe', false)));
  }

  let left = puzzlesPerDay(training, options.max - reviews.length - probes.length - own.length, options.newLimit);

  const learning: PositionItem[] = [];
  for (const theme of tactics.themes) {
    if (theme.phase !== 'learn' && theme.phase !== 'refresh') continue;
    const wanted = (theme.phase === 'learn' ? learn.puzzles : probe.puzzles) - theme.count;
    const items = await take(theme, learn.below_rating, Math.min(wanted, left), 'new', true);
    learning.push(...items);
    left -= items.length;
  }

  const mixing = tactics.themes.filter((theme) => theme.phase === 'mix');
  const mixed: PositionItem[] = [];
  if (mixing.length > 0 && left > 0) {
    const each = Math.ceil(left / mixing.length);
    for (const theme of mixing) mixed.push(...(await take(theme, mix.below_rating, each, 'new', false)));
    shuffle(mixed, training.random);
    mixed.length = Math.min(mixed.length, left);
  }
  return { queue: [...reviews, ...probes, ...own, ...learning, ...mixed].slice(0, Math.max(0, options.max)), short: [...new Set(short)] };
}

/** Tactics: what the block shows today, in order. */
export const tacticsQueue = async (training: Training, options: PatternOptions): Promise<PositionItem[]> => (await tacticsPlan(training, options)).queue;

export { targetSecondsOf } from '../state/apply.ts';

// Calculation

export type { CalcLevel };

/** How many moves the line of a Calculation position has, by its set. */
export const calcMoves = (set: string): number => (set.startsWith('mates-in-3/') ? 3 : 2);

/** Whether a Calculation position is a win-material one, by its set. */
export const isMaterial = (set: string): boolean => set.startsWith('win-material/');

/** The level Calculation is at. */
export const calcLevel = (state: TrainingState, routine: Routine): CalcLevel => routine.calc.levels[calcLevelIndex(state, routine)]!;

export { blocksSinceMaterial, materialDue };

/** Gives out new win-material positions: rated a set distance below the puzzle rating, in their files' sequence. */
export class MaterialNew {
  private readonly taken = new Set<string>();
  private readonly training: Training;

  constructor(training: Training) {
    this.training = training;
  }

  async next(): Promise<PositionItem | undefined> {
    const { training } = this;
    const routine = training.config!.routine;
    const target = ratingsOf(training.standing, training.replayRules!).overall.rating - routine.calc.win_material.below_rating;
    const [item] = await ratedQueue(training, routine.calc.win_material.set, target, 1, this.taken);
    if (item) this.taken.add(item.id);
    return item;
  }
}

/** Whether the share of new positions calculated has fallen below the band, so that checking first moves come first. */
export function belowBand(state: TrainingState, level: CalcLevel, routine: Routine): boolean {
  const { band } = routine.calc;
  const now = share(state.tallies.get(newCalc(folderOf(level.set) + '/')), band.last);
  return now.results > 0 && now.share < band.low;
}

/** Calculation positions that come back today: found or missed 14 days ago or longer. */
export const calcReturning = (training: Training): Promise<PositionItem[]> => dueQueue(training, 'calc');

/** Gives out the new Calculation positions one at a time, since which one is next depends on how the last ones went. */
export class CalcNew {
  private readonly checks = new Map<string, boolean>();
  private readonly taken = new Set<string>();
  private readonly training: Training;
  private readonly level: CalcLevel;

  constructor(training: Training, level: CalcLevel) {
    this.training = training;
    this.level = level;
  }

  async next(): Promise<PositionItem | undefined> {
    const { training, level } = this;
    const wantCheck = belowBand(training.state, level, training.config!.routine);
    let first: PositionItem | undefined;
    for (const set of await setsUnder(training, folderOf(level.set))) {
      for (const entry of set.entries) {
        if (entry.id === undefined || training.state.items.has(entry.id) || this.taken.has(entry.id)) continue;
        // In the band the next one in sequence is it; below it, the first whose first move is a check.
        if (first && this.checks.get(entry.id) === false) continue;
        const position = await training.store.position(entry.id);
        if (!position || position.file !== set.path || position.number !== entry.number) continue;
        const item: PositionItem = { id: entry.id, set: set.path, kind: 'new', form: '', position };
        if (!wantCheck) return this.take(item);
        first ??= item;
        if (!this.checks.has(entry.id)) this.checks.set(entry.id, firstMoveChecks(position));
        if (this.checks.get(entry.id)) return this.take(item);
      }
    }
    // No checking first move is left: the ones passed over are taken in their order.
    return first ? this.take(first) : undefined;
  }

  private take(item: PositionItem): PositionItem {
    this.taken.add(item.id);
    return item;
  }
}

// Endings

export interface EndingItem {
  /** The position's Id; for a random position, fresh or returning, its FEN. */
  id: string;
  set: string;
  /** `extra` is a fresh random position; one that returns after it was failed is a `review`. */
  kind: 'new' | 'review' | 'extra';
  form: Form;
  /** The position in the form it is shown in. */
  fen: string;
  /** Its number in the file, when it has one. */
  number?: number;
}

/** One ending of the routine's order and how far it is. */
export interface EndingProgress {
  name: string;
  /** Its set file, when the data store has one. */
  set?: string;
  /** Its positions in sequence, with the latest grade of each one played. */
  positions: { id: string; number: number; fen: string; grade?: string }[];
  /** Every position played and the share of them with the grade good or better ("Fair" on screen) on the latest try is at the gate. */
  passed: boolean;
}

const WORST_FIRST = ['again', 'hard', 'good', 'easy'];
const goodOrBetter = (grade: string | undefined): boolean => grade === 'good' || grade === 'easy';

/** The elementary mates in the routine's order, each with its positions and whether its gate is met. */
export async function endingsProgress(training: Training): Promise<EndingProgress[]> {
  const routine = training.config!.routine;
  const sets = (await setsUnder(training, 'endings')).filter((set) => !set.path.startsWith('endings/pawn/'));
  const progress: EndingProgress[] = [];
  for (const name of routine.endings.order) {
    const set = sets.find((item) => endingOfSet(item.path) === name);
    const positions: EndingProgress['positions'] = [];
    for (const position of set ? await training.store.positions(set.path) : []) {
      if (position.fen === undefined) continue;
      const item = training.state.items.get(position.id);
      positions.push({ id: position.id, number: position.number, fen: position.fen, ...(item ? { grade: item.grade } : {}) });
    }
    const good = positions.filter((position) => goodOrBetter(position.grade)).length;
    const passed = positions.length > 0 && positions.every((position) => position.grade !== undefined) && good / positions.length >= routine.endings.pass_share;
    progress.push({ name, ...(set ? { set: set.path } : {}), positions, passed });
  }
  return progress;
}

export interface EndingPlan {
  items: EndingItem[];
  /** The ending in progress, when there is one to continue. */
  current?: EndingProgress;
  /** How many fresh extras follow the items, made from the current ending's pieces. */
  extras: number;
}

/**
 * Endings: reviews due, then the current ending: its positions not yet played
 * in order, then those not yet Good, worst first, then the extras. An extra is
 * a random position: first those that were failed and are due again, the one
 * longest due first and of whichever ending, then fresh ones. There are as
 * many extras a day as the config says, the returning ones included.
 */
export async function endingQueue(training: Training, options: { reviewsOnly?: boolean } = {}): Promise<EndingPlan> {
  const routine = training.config!.routine;
  const today = training.today();
  const reviews = await dueQueue(training, 'endings');
  const items: EndingItem[] = reviews.flatMap((item) =>
    item.position.fen === undefined ? [] : [{ id: item.id, set: item.set, kind: 'review' as const, form: item.form, fen: item.position.fen, number: item.position.number }],
  );
  // The day's extras: those already played today, fresh or returning, are not offered again.
  const played = training.attempts.filter((line) => line.day === today && line.block === 'endings' && isRandomEnding(line.item)).length;
  const slots = Math.max(0, routine.endings.extras.count - played);
  const returning: EndingItem[] = dueItems(training.state, 'endings', today)
    .filter(([id]) => isRandomEnding(id))
    .slice(0, slots)
    .map(([id, item]) => {
      const form = pickForm(id, training.random);
      return { id, set: item.set, kind: 'review', form, fen: transformFen(id, form) };
    });
  // Returning extras are reviews: they are played also where nothing new is, and whatever the current ending is.
  if (options.reviewsOnly) return { items: [...items, ...returning], extras: 0 };

  const current = (await endingsProgress(training)).find((ending) => !ending.passed);
  // An ending without a set file cannot be continued: the routine waits there until its positions are added.
  if (!current?.set) return { items: [...items, ...returning], extras: 0 };
  const queued = new Set(items.map((item) => item.id));
  for (const position of current.positions) {
    if (position.grade === undefined && !queued.has(position.id)) {
      items.push({ id: position.id, set: current.set, kind: 'new', form: '', fen: position.fen, number: position.number });
    }
  }
  const replays = current.positions
    .filter((position) => position.grade !== undefined && !goodOrBetter(position.grade) && !queued.has(position.id))
    // One graded try a day: a position already tried today waits for tomorrow.
    .filter((position) => training.state.items.get(position.id)?.last !== today)
    .sort((a, b) => WORST_FIRST.indexOf(a.grade!) - WORST_FIRST.indexOf(b.grade!) || a.number - b.number);
  for (const position of replays) {
    const form = pickForm(position.fen, training.random);
    items.push({ id: position.id, set: current.set, kind: 'review', form, fen: transformFen(position.fen, form), number: position.number });
  }
  items.push(...returning);
  return { items, current, extras: current.positions.length > 0 ? slots - returning.length : 0 };
}


// The mixed test

/** One item of the mixed test: a pattern position or an ending, with no word about which. */
export type MixedItem = { type: 'pattern'; item: PositionItem } | { type: 'ending'; item: EndingItem };

/**
 * The mixed test of a consolidation session: pattern positions already seen
 * and a few positions from endings already passed, in mixed order. A position
 * answered today already is left out, since it is graded once a day.
 */
export async function mixedQueue(training: Training, count: number, options: { endings?: boolean } = {}): Promise<MixedItem[]> {
  const routine = training.config!.routine;
  const today = training.today();
  const { random } = training;
  if (count <= 0) return [];
  const fresh = (id: string): boolean => training.state.items.get(id)?.last !== today;

  const endings: MixedItem[] = [];
  if (options.endings !== false) {
    await training.store.sync((path) => path.startsWith('endings/'));
    const pool = (await endingsProgress(training)).filter((ending) => ending.passed && ending.set !== undefined).flatMap((ending) => ending.positions.map((position) => ({ ...position, set: ending.set! })));
    const { min, max } = routine.consolidation.mixed_test.ending_items;
    const wanted = Math.min(count, min + Math.floor(random() * (max - min + 1)));
    for (const position of shuffle(pool.filter((position) => fresh(position.id)), random).slice(0, wanted)) {
      const form = pickForm(position.fen, random);
      endings.push({ type: 'ending', item: { id: position.id, set: position.set, kind: 'review', form, fen: transformFen(position.fen, form), number: position.number } });
    }
  }

  const seen = shuffle(
    [...training.state.items].filter(([id, item]) => (item.drill === 'mates1' || item.drill === 'tactics') && fresh(id)),
    random,
  );
  const patterns: MixedItem[] = [];
  const wanted = count - endings.length;
  // Only the set files of the positions drawn are fetched, a few more than needed in case one is gone.
  const drawn = seen.slice(0, wanted + 5);
  const sets = new Set(drawn.map(([, item]) => item.set));
  await training.store.sync((path) => sets.has(path));
  for (const [id] of drawn) {
    if (patterns.length >= wanted) break;
    const position = await training.store.position(id);
    if (!position) continue;
    const form = pickForm(position.fen, random);
    patterns.push({ type: 'pattern', item: { id, set: position.file, kind: 'review', form, position: inForm(position, form) } });
  }
  return shuffle([...endings, ...patterns], random);
}
