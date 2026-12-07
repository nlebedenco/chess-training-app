// What the later levels keep of the record, beyond positions, rolling counts
// and gates: the tactics themes and their phases, the puzzle ratings, how far
// Vision's stepped drills are, and which Calculation block comes next. All of
// it lives in the state's `more`, as plain values the checkpoint writes as is.

import type { Routine } from '../config/schema.ts';
import { addDays } from '../record/files.ts';
import type { AttemptLine, SessionLine, VisionLine } from '../record/files.ts';
import { afterGame, newRated } from '../rating/glicko2.ts';
import type { Rated } from '../rating/glicko2.ts';
import type { Card } from '../schedule/scheduler.ts';
import { NEW_MATES, newCalc, newTheme, share, themeOfSet } from './state.ts';
import type { Rules, TrainingState } from './state.ts';

// The day in hand

/** What is noted of a training day while it runs, for the decisions taken when it is over. */
export interface DayNotes {
  day: string;
  /** The session type, once a session line of the day was seen. */
  type: string;
  /** Active seconds by sitting, breaks left out. */
  active: Record<string, number>;
  /** Whether Calculation ran. */
  calc: boolean;
  /** Whether Calculation showed win-material positions. */
  material: boolean;
}

const emptyDay = (day: string): DayNotes => ({ day, type: '', active: {}, calc: false, material: false });

export const dayNotes = (state: TrainingState): DayNotes => (state.more.get('today') as DayNotes | undefined) ?? emptyDay(state.day);

function notesFor(state: TrainingState, day: string): DayNotes | undefined {
  if (day !== state.day) return undefined;
  let notes = state.more.get('today') as DayNotes | undefined;
  if (!notes || notes.day !== day) {
    notes = emptyDay(day);
    state.more.set('today', notes);
  }
  return notes;
}

// Tactics themes

export type ThemePhase = 'learn' | 'refresh' | 'mix' | 'maintain';

export interface ThemeState {
  name: string;
  phase: ThemePhase;
  /** New puzzles solved in the Learn phase or the refresher in hand. */
  count: number;
  /** 0: not fading. 1: one probe failed, or its rating fell behind. 2: a second probe confirmed it. */
  fading: number;
  /** Maintain: the day its next probe is due. */
  due?: string;
  card?: Card;
  /** The probe in hand: how many of its puzzles were answered on that day, and how many right. */
  probe?: { day: string; done: number; right: number };
}

export interface TacticsState {
  /** The day the tactics gate opened; empty until then. */
  started: string;
  themes: ThemeState[];
}

export const tacticsOf = (state: TrainingState): TacticsState => (state.more.get('tactics') as TacticsState | undefined) ?? { started: '', themes: [] };

/** Every theme of the routine's waves, in the order they are added. */
export const themeOrder = (routine: Routine): string[] => routine.tactics.waves.flatMap((wave) => wave.themes);

/** Whether a theme's gate is met: enough of its last new puzzles were solved within the target time. */
export function themeGate(state: TrainingState, theme: string, routine: Routine): { met: boolean; share: number; results: number } {
  const gate = routine.tactics.add_theme;
  const now = share(state.tallies.get(newTheme(theme)), gate.last);
  return { met: now.results >= gate.last && now.share >= gate.solved_in_time, share: now.share, results: now.results };
}

/** The gate that opens tactics: first-try success on the last new mates in 1, over enough of them and enough days. */
export function tacticsGate(state: TrainingState, routine: Routine): { met: boolean; share: number; results: number; days: number; recall: boolean } {
  const gate = routine.tactics.start;
  const now = share(state.tallies.get(NEW_MATES), gate.last);
  const recall = recallOf(state, routine).share >= routine.guards.recall.below;
  return { met: now.results >= gate.last && now.share >= gate.mates1_success && now.days >= gate.days && recall, share: now.share, results: now.results, days: now.days, recall };
}

// Ratings

export interface Ratings {
  overall: Rated;
  themes: Record<string, Rated>;
}

export const ratingsOf = (state: TrainingState, rules: Rules): Ratings =>
  (state.more.get('ratings') as Ratings | undefined) ?? { overall: newRated(rules.puzzleRating.start, rules.puzzleRating.deviation), themes: {} };

/** Whether a theme's rating has fallen behind the overall one, once it rests on enough puzzles. */
export function ratingBehind(ratings: Ratings, theme: string, routine: Routine): boolean {
  const own = ratings.themes[theme];
  const { rating_gap, min_puzzles } = routine.tactics.fading;
  return own !== undefined && own.games >= min_puzzles && ratings.overall.rating - own.rating >= rating_gap;
}

// Recall on reviews, by day

interface RecallDay {
  day: string;
  reviews: number;
  right: number;
}

const recallDays = (state: TrainingState): RecallDay[] => (state.more.get('recall') as RecallDay[] | undefined) ?? [];

/** Recall on graded reviews over the days the recall guard looks at, up to the state's day. */
export function recallOf(state: TrainingState, routine: Routine): { reviews: number; right: number; share: number } {
  const from = addDays(state.day || '0000-01-01', -routine.guards.recall.over_days);
  const days = recallDays(state).filter((entry) => entry.day > from);
  const reviews = days.reduce((sum, entry) => sum + entry.reviews, 0);
  const right = days.reduce((sum, entry) => sum + entry.right, 0);
  return { reviews, right, share: reviews === 0 ? 1 : right / reviews };
}

// Drills that grow in steps

export interface StepState {
  step: number;
  /** The latest answers at this step, oldest first: a 1 for each right one, a 0 for each other. */
  recent: string;
}

/** The step a stepped Vision drill is at. */
export function stepOf(state: TrainingState, drill: 'reach', routine: Routine): StepState {
  return (state.more.get(`step:${drill}`) as StepState | undefined) ?? { step: routine.vision[drill].pieces.start, recent: '' };
}

/** The step a Reach question was asked at, written at the head of what was asked: "3p: ...". */
export const reachStep = (asked: string): number | undefined => {
  const found = /^(\d+)p:/.exec(asked);
  return found ? Number(found[1]) : undefined;
};

// Calculation

export type CalcLevel = Routine['calc']['levels'][number];

const calcFolder = (level: CalcLevel): string => `${level.set.replace(/^sets\//, '')}/`;

/** Whether a Calculation level's gate to the next one is met. */
export function climbGate(state: TrainingState, level: CalcLevel, routine: Routine): { met: boolean; share: number; results: number; days: number } {
  const { climb } = routine.calc;
  const now = share(state.tallies.get(newCalc(calcFolder(level))), climb.last);
  return { met: now.results >= climb.last && now.share >= climb.calculated && now.days >= climb.days, share: now.share, results: now.results, days: now.days };
}

/**
 * The level Calculation is at: the first whose gate is not met. The blindfold
 * levels also wait for Vision's Flash level, so the climb stops before them
 * until that level exists and is passed.
 */
export function calcLevelIndex(state: TrainingState, routine: Routine): number {
  const { levels } = routine.calc;
  let index = 0;
  while (index + 1 < levels.length && levels[index + 1]!.hide_board_after_seconds === undefined && climbGate(state, levels[index]!, routine).met) index += 1;
  return index;
}

/** How many Calculation blocks ran on mates since the last win-material block, counted from the mate-in-2 gate. */
export const blocksSinceMaterial = (state: TrainingState): number => (state.more.get('calc') as { sinceMaterial: number } | undefined)?.sinceMaterial ?? 0;

/** Whether today's Calculation block is a win-material block: every nth one, once the first level's gate is met. */
export function materialDue(state: TrainingState, routine: Routine): boolean {
  return calcLevelIndex(state, routine) >= 1 && blocksSinceMaterial(state) >= routine.calc.win_material.every_nth_block - 1;
}

// What each line adds

/** Called for every attempt line, graded or not. */
export function noteDayOfAttempt(state: TrainingState, line: AttemptLine): void {
  if (line.block !== 'calc') return;
  const notes = notesFor(state, line.day);
  if (!notes) return;
  notes.calc = true;
  if (line.set.startsWith('win-material/')) notes.material = true;
}

/** Called for an attempt that was graded just now, after the position's own state was brought up to date. */
export function noteGraded(state: TrainingState, line: AttemptLine, rules: Rules, targetSeconds: number): void {
  const { routine } = rules;

  if (line.kind === 'review' && line.grade !== '') {
    const days = recallDays(state);
    let entry = days.at(-1);
    if (!entry || entry.day !== line.day) {
      entry = { day: line.day, reviews: 0, right: 0 };
      days.push(entry);
    }
    entry.reviews += 1;
    if (line.grade !== 'again') entry.right += 1;
    state.more.set('recall', days);
  }

  const theme = themeOfSet(line.set);
  if (theme === undefined || (line.kind !== 'new' && line.kind !== 'probe')) return;

  // The puzzle rating: a game against the puzzle, lost when wrong or slower than the routine allows.
  const rating = Number(line.rating);
  if (line.rating !== '' && Number.isFinite(rating)) {
    const ratings = ratingsOf(state, rules);
    const puzzle = { rating, deviation: line.rd === '' ? routine.sets.estimated_rating_deviation : Number(line.rd) };
    const won = line.result === 'right' && Number(line.ms) <= routine.tactics.loss_slower_than_target_times * targetSeconds * 1000;
    const score = won ? 1 : 0;
    // A theme's rating starts where the overall one stands when its first puzzle comes.
    const own = ratings.themes[theme] ?? newRated(ratings.overall.rating, rules.puzzleRating.deviation);
    ratings.themes[theme] = afterGame(own, puzzle, score);
    ratings.overall = afterGame(ratings.overall, puzzle, score);
    state.more.set('ratings', ratings);
  }

  const tactics = tacticsOf(state);
  const entry = tactics.themes.find((item) => item.name === theme);
  if (!entry) return;
  if (line.kind === 'new' && (entry.phase === 'learn' || entry.phase === 'refresh')) {
    entry.count += 1;
    const wanted = entry.phase === 'learn' ? routine.tactics.learn.puzzles : routine.tactics.probe.puzzles;
    if (entry.count >= wanted) {
      entry.phase = 'mix';
      entry.count = 0;
    }
  }
  if (line.kind === 'probe' && entry.phase === 'maintain') {
    const probe = entry.probe && entry.probe.day === line.day ? entry.probe : { day: line.day, done: 0, right: 0 };
    probe.done += 1;
    if (line.result === 'right') probe.right += 1;
    entry.probe = probe;
    if (probe.done >= routine.tactics.probe.puzzles) {
      delete entry.probe;
      const failed = probe.right <= routine.tactics.fading.right_at_most;
      const next = rules.scheduler.next(entry.card, failed ? 'again' : 'good', line.time, line.day);
      entry.card = next.card;
      if (failed) {
        // Fading: back to Mix after a short labelled refresher. A second failed probe confirms it.
        entry.fading = Math.min(2, entry.fading + 1);
        entry.phase = 'refresh';
        entry.count = 0;
        delete entry.due;
        // Its gate is met afresh from here: by new puzzles solved since it faded.
        state.tallies.set(newTheme(theme), []);
      } else {
        entry.fading = 0;
        entry.due = next.due;
      }
    }
  }
  state.more.set('tactics', tactics);
}

/** Called for every Vision line. */
export function noteVision(state: TrainingState, line: VisionLine, routine: Routine): void {
  if (line.drill !== 'reach') return;
  const now = stepOf(state, 'reach', routine);
  if (reachStep(line.asked) !== now.step) return;
  const { step_up, pieces } = routine.vision.reach;
  const recent = (now.recent + (line.ok === '1' ? '1' : '0')).slice(-step_up.last);
  const right = [...recent].filter((mark) => mark === '1').length;
  const up = now.step < pieces.max && recent.length >= step_up.last && right / recent.length >= step_up.correct;
  state.more.set('step:reach', up ? { step: now.step + 1, recent: '' } : { step: now.step, recent });
}

/** Called for every session line of the day in hand; a line written again replaces what it said before. */
export function noteSession(state: TrainingState, line: SessionLine): void {
  const notes = notesFor(state, line.day);
  if (!notes) return;
  notes.type = line.type;
  if (line.block !== 'break') notes.active[`${line.block}|${line.started}|${line.device}`] = Number(line.active_s || 0);
}

// When a day is over

/**
 * The decisions taken once a training day is over, from the state as that day
 * left it: whether tactics start, which themes change phase, whether a theme
 * is added, and which kind of Calculation block comes next.
 */
export function endDay(state: TrainingState, rules: Rules): void {
  const { routine } = rules;
  const day = state.day;
  const notes = dayNotes(state);

  const from = addDays(day, -routine.guards.recall.over_days);
  const recall = recallDays(state).filter((entry) => entry.day > from);
  if (recall.length > 0 || state.more.has('recall')) state.more.set('recall', recall);

  const tactics = tacticsOf(state);
  const order = themeOrder(routine);
  const noon = `${day}T12:00:00.000Z`;
  if (tactics.started === '') {
    if (tacticsGate(state, routine).met) {
      tactics.started = day;
      tactics.themes = order.slice(0, routine.tactics.start.themes).map((name) => ({ name, phase: 'learn', count: 0, fading: 0 }));
    }
  } else {
    const ratings = ratingsOf(state, rules);
    for (const theme of tactics.themes) {
      const behind = ratingBehind(ratings, theme.name, routine);
      if (theme.phase === 'mix' && !behind && themeGate(state, theme.name, routine).met) {
        // Maintain: only probes from here on, the first when the scheduler says.
        theme.phase = 'maintain';
        const next = rules.scheduler.next(theme.card, 'good', noon, day);
        theme.card = next.card;
        theme.due = next.due;
      } else if (theme.phase === 'maintain' && behind) {
        theme.phase = 'refresh';
        theme.count = 0;
        theme.fading = Math.max(1, theme.fading);
        delete theme.due;
        delete theme.probe;
        state.tallies.set(newTheme(theme.name), []);
      }
      // A probe broken off starts afresh on another day.
      if (theme.probe && theme.probe.day <= day) delete theme.probe;
    }
    // A cycle closes with its consolidation session: at most so many themes are added then, and only when none holds it back.
    const active = Object.values(notes.active).reduce((sum, seconds) => sum + seconds, 0);
    const cycleClosed = notes.type === 'consolidation' && active >= routine.session.counts_after_minutes * 60;
    if (cycleClosed && tactics.themes.every((theme) => theme.phase === 'maintain') && tactics.themes.every((theme) => theme.fading < 2)) {
      const known = new Set(tactics.themes.map((theme) => theme.name));
      for (const name of order.filter((item) => !known.has(item)).slice(0, routine.tactics.add_theme.per_cycle)) {
        tactics.themes.push({ name, phase: 'learn', count: 0, fading: 0 });
      }
    }
  }
  if (tactics.started !== '' || state.more.has('tactics')) state.more.set('tactics', tactics);

  // Every nth Calculation block after the first level's gate uses win-material positions.
  // The count starts with the first block after the day the gate was met.
  if (calcLevelIndex(state, routine) >= 1) {
    if (!state.more.has('calc')) state.more.set('calc', { sinceMaterial: 0 });
    else if (notes.calc) state.more.set('calc', { sinceMaterial: notes.material ? 0 : blocksSinceMaterial(state) + 1 });
  }
}

/** The notes of a new day. */
export function startDay(state: TrainingState, day: string): void {
  state.more.set('today', emptyDay(day));
}
