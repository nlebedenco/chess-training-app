// The shape of the four config files in the data store. The app holds no
// number of the routine itself: every value comes from these files, and a
// missing, misspelled or ill-typed one is an error, never a silent default.

import { z } from 'zod';
import { SET_FOLDERS } from '../sets/layout.ts';
import type { SetKind } from '../sets/layout.ts';

// Zod otherwise builds its checks with `new Function`, which the published page's content policy forbids.
z.config({ jitless: true });

/** The data store format this version of the code reads and writes. */
export const DATA_FORMAT = 1;

/** The blocks a session can hold, by the names the config files use. */
export const BLOCKS = ['vision', 'knight', 'mates1', 'tactics', 'calc', 'endings', 'mixed'] as const;
export type BlockName = (typeof BLOCKS)[number];

/** The drills of the Vision block, by the names the config files and the record use. */
export const VISION_DRILLS = ['find', 'name', 'colors', 'diagonals', 'ranks', 'reach', 'hidden-knight'] as const;
export type VisionDrill = (typeof VISION_DRILLS)[number];

const whole = z.number().int().positive();
const positive = z.number().positive();
const share = z.number().gt(0).lte(1);
const version = z.literal(1);
const name = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'a name in lower-case letters, digits and dashes');
const theme = z.string().regex(/^[a-z][A-Za-z0-9]*$/, 'a theme name such as discoveredAttack');

/** A set folder such as sets/mates-in-1, which must hold the given kind of set. */
const setFolder = (kind: SetKind) =>
  z.string().refine((path) => path.startsWith('sets/') && SET_FOLDERS[path.slice(5)] === kind, {
    error: `must name the set folder for this drill: sets/${Object.keys(SET_FOLDERS).find((folder) => SET_FOLDERS[folder] === kind)}`,
  });

const noRepeats = (items: readonly unknown[]) => new Set(items).size === items.length;
const gate = z.strictObject({ correct: share, days: whole });
const timed = z.strictObject({ median_seconds: positive });
/** A time that tightens in steps: the first passes the drill, and each later one is asked for at a check. */
const stepped = z.strictObject({
  average_seconds: z
    .array(positive)
    .min(1)
    .refine((steps) => steps.every((step, index) => index === 0 || step < steps[index - 1]!), { error: 'each step must be shorter than the one before it' }),
});
const stepUp = z.strictObject({ correct: share, last: whole });

const calcLevel = z.strictObject({
  name,
  set: z.union([setFolder('mate2'), setFolder('mate3')]),
  moves: z.union([z.literal(2), z.literal(3)]),
  soft_limit_minutes: positive,
  hide_board_after_seconds: positive.optional(),
});

export const routineSchema = z
  .strictObject({
    version,

    session: z.strictObject({
      lengths: z.array(whole).min(1).refine(noRepeats, { error: 'a length is listed twice' }),
      standard_length: whole,
      short_day_at_most: whole,
      short_day_priority: z.array(z.enum(BLOCKS)).min(1).refine(noRepeats, { error: 'a block is listed twice' }),
      short_day_drop_below_share: share,
      counts_after_minutes: whole,
      consolidation_every: whole,
      calculation_max_minutes: whole,
    }),

    grading: z.strictObject({
      easy_under_target_divided_by: positive,
    }),

    vision: z.strictObject({
      slipped_pass_days: whole,
      squares: z.strictObject({ gate, answer_cap_seconds: positive, find: stepped, name: stepped, colors: stepped }),
      lines: z.strictObject({ gate, min_diagonal_squares: whole, diagonals: timed, ranks: timed }),
      reach: z.strictObject({ gate, median_seconds: positive, pieces: z.strictObject({ start: whole, max: whole }), step_up: stepUp }),
      hidden_knight: z.strictObject({ gate, median_seconds: positive }),
      sequence: z.strictObject({ gate, moves: z.strictObject({ start: whole, max: whole }), step_up: stepUp }),
      flash: z.strictObject({
        gate,
        show_seconds: positive,
        questions: whole,
        piece_steps: z.array(whole).min(1),
        step_up: stepUp,
      }),
      blindfold_mates: z.strictObject({ gate }),
    }),

    knight: z.strictObject({
      gate: z.strictObject({ correct: share, median_seconds: positive, days: whole }),
      min_jumps_after_gate: whole,
    }),

    mates1: z.strictObject({
      set: setFolder('mate1'),
      target_seconds: positive,
      new_per_day: z.strictObject({ normal: whole, raised: whole, raise_at: share, drop_below: share }),
    }),

    tactics: z.strictObject({
      set: setFolder('tactics'),
      own_games: z.strictObject({ set: setFolder('own-game'), target_seconds: positive }),
      loss_slower_than_target_times: positive,
      waves: z.array(z.strictObject({ themes: z.array(theme).min(1), target_seconds: positive })).min(1),
      start: z.strictObject({ themes: whole, mates1_success: share, last: whole, days: whole }),
      add_theme: z.strictObject({ per_cycle: whole, solved_in_time: share, last: whole }),
      learn: z.strictObject({ puzzles: whole, below_rating: whole }),
      mix: z.strictObject({ below_rating: whole, per_day: z.strictObject({ min: whole, max: whole }) }),
      probe: z.strictObject({ puzzles: whole, below_rating: whole }),
      fading: z.strictObject({ right_at_most: z.number().int().min(0), rating_gap: whole, min_puzzles: whole }),
    }),

    calc: z.strictObject({
      return_after_days: whole,
      band: z.strictObject({ low: share, high: share, last: whole }),
      climb: z.strictObject({ calculated: share, last: whole, days: whole }),
      levels: z.array(calcLevel).min(1),
      win_material: z.strictObject({
        set: setFolder('win-material'),
        every_nth_block: whole,
        below_rating: whole,
        engine: z.strictObject({ seconds_per_reply: positive, min_advantage_pawns: positive }),
      }),
    }),

    endings: z.strictObject({
      order: z.array(name).min(1).refine(noRepeats, { error: 'an ending is listed twice' }),
      good: z.strictObject({ par_plus: z.number().int().min(0), par_times: z.number().min(1) }),
      slower: z.strictObject({ par_times: z.number().min(1), max_moves: whole }),
      easy_seconds_per_move: positive,
      pass_share: share,
      extras: z.strictObject({ count: z.number().int().min(0), min_share_of_longest_par: share }),
      pawn: z.strictObject({
        opens_after: z.array(name).min(1),
        order: z.array(name).min(1).refine(noRepeats, { error: 'an ending is listed twice' }),
        extras_for: z.array(name),
        held_after_moves: whole,
      }),
    }),

    scheduler: z.strictObject({
      method: z.literal('fsrs'),
      target_recall: share,
      longest_gap_days: whole,
      mastered: z.strictObject({ due_in_days: whole, last_right: whole }),
      tuning: z.strictObject({ first_at_reviews: whole, again_at_times: z.number().gt(1) }),
    }),

    guards: z.strictObject({
      backlog: z.strictObject({ share_of_block: share, median_over_days: whole, unfinished_days: whole }),
      recall: z.strictObject({ below: share, over_days: whole, new_limit_times: share, new_limit_min: whole }),
    }),

    consolidation: z.strictObject({
      mixed_test: z.strictObject({
        items: whole,
        ending_items: z.strictObject({ min: z.number().int().min(0), max: z.number().int().min(0) }),
        rolling_cycles: whole,
      }),
      benchmark: z.strictObject({ every_nth_consolidation: whole, puzzles: whole }),
    }),

    progress: z.strictObject({
      review_load_days: whole,
      game_rating_every_months: whole,
    }),

    sets: z.strictObject({
      rating_range_width: whole,
      estimated_rating_deviation: positive,
      themes: z.array(theme).min(1).refine(noRepeats, { error: 'a theme is listed twice' }),
    }),
  })
  .superRefine((routine, context) => {
    const issue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });

    if (!routine.session.lengths.includes(routine.session.standard_length)) {
      issue(['session', 'standard_length'], 'must be one of session.lengths');
    }
    if (routine.mates1.new_per_day.drop_below > routine.mates1.new_per_day.raise_at) {
      issue(['mates1', 'new_per_day', 'drop_below'], 'must not be above raise_at');
    }
    if (routine.calc.band.low > routine.calc.band.high) issue(['calc', 'band', 'low'], 'must not be above high');
    for (const key of ['reach', 'sequence'] as const) {
      const steps = key === 'reach' ? routine.vision.reach.pieces : routine.vision.sequence.moves;
      if (steps.start > steps.max) issue(['vision', key, key === 'reach' ? 'pieces' : 'moves', 'start'], 'must not be above max');
    }
    if (routine.tactics.mix.per_day.min > routine.tactics.mix.per_day.max) {
      issue(['tactics', 'mix', 'per_day', 'min'], 'must not be above max');
    }
    const { ending_items } = routine.consolidation.mixed_test;
    if (ending_items.min > ending_items.max) issue(['consolidation', 'mixed_test', 'ending_items', 'min'], 'must not be above max');

    const known = new Set(routine.sets.themes);
    const seen = new Set<string>();
    routine.tactics.waves.forEach((wave, waveIndex) => {
      wave.themes.forEach((item, themeIndex) => {
        const path = ['tactics', 'waves', waveIndex, 'themes', themeIndex];
        if (!known.has(item)) issue(path, `${item} is not among sets.themes`);
        if (seen.has(item)) issue(path, `${item} is in more than one wave`);
        seen.add(item);
      });
    });

    routine.calc.levels.forEach((level, index) => {
      const wanted = `sets/mates-in-${level.moves}`;
      if (level.set !== wanted) issue(['calc', 'levels', index, 'set'], `a level of ${level.moves} moves takes its positions from ${wanted}`);
    });
    if (!noRepeats(routine.calc.levels.map((level) => level.name))) issue(['calc', 'levels'], 'two levels have the same name');

    routine.endings.pawn.opens_after.forEach((item, index) => {
      if (!routine.endings.order.includes(item)) issue(['endings', 'pawn', 'opens_after', index], `${item} is not among endings.order`);
    });
    routine.endings.pawn.extras_for.forEach((item, index) => {
      if (!routine.endings.pawn.order.includes(item)) issue(['endings', 'pawn', 'extras_for', index], `${item} is not among endings.pawn.order`);
    });
  });

const blockEntry = z
  .strictObject({
    block: z.enum(BLOCKS),
    // Vision has no limit of its own: each of its drills is an entry with its minutes.
    drill: z.enum(VISION_DRILLS).optional(),
    // A block has one limit: its minutes, or its number of positions.
    minutes: positive.optional(),
    positions: whole.optional(),
    reviews_only: z.boolean().optional(),
  })
  .superRefine((entry, context) => {
    if (entry.block === 'vision' && entry.drill === undefined) {
      context.addIssue({ code: 'custom', path: ['drill'], message: 'the vision block has an entry for each of its drills: name the drill' });
    }
    if (entry.block !== 'vision' && entry.drill !== undefined) {
      context.addIssue({ code: 'custom', path: ['drill'], message: 'only the vision block has drills' });
    }
    if (entry.block === 'vision') {
      if (entry.positions !== undefined) context.addIssue({ code: 'custom', path: ['positions'], message: 'the vision block runs on time alone' });
      if (entry.minutes === undefined) context.addIssue({ code: 'custom', path: ['minutes'], message: 'a vision drill needs the minutes of one run' });
    } else if (entry.minutes !== undefined && entry.positions !== undefined) {
      context.addIssue({ code: 'custom', path: ['positions'], message: 'a block has one limit: give its minutes or its positions, not both' });
    } else if (entry.minutes === undefined && entry.positions === undefined) {
      context.addIssue({ code: 'custom', path: ['minutes'], message: 'a block needs a limit: its minutes or its positions' });
    }
    if (entry.reviews_only !== undefined && !['mates1', 'tactics', 'endings'].includes(entry.block)) {
      context.addIssue({ code: 'custom', path: ['reviews_only'], message: 'only mates1, tactics and endings have reviews' });
    }
  });

const blockList = z
  .array(blockEntry)
  .min(1)
  .superRefine((entries, context) => {
    const issue = (message: string) => context.addIssue({ code: 'custom', message });
    if (!noRepeats(entries.filter((entry) => entry.block !== 'vision').map((entry) => entry.block))) issue('a block is listed twice');
    // Vision: every drill once, one after the other, so that the block has one place in the day.
    const vision = entries.flatMap((entry, index) => (entry.block === 'vision' && entry.drill !== undefined ? [{ index, drill: entry.drill }] : []));
    if (vision.length === 0) return;
    if (!noRepeats(vision.map((entry) => entry.drill))) issue('a vision drill is listed twice');
    for (const drill of VISION_DRILLS) {
      if (!vision.some((entry) => entry.drill === drill)) issue(`the vision drill ${drill} has no entry`);
    }
    if (vision.at(-1)!.index - vision[0]!.index !== vision.length - 1) issue('the vision drills must follow one another');
  });

export const blocksSchema = z
  .strictObject({
    version,
    standard: blockList,
    consolidation: blockList,
  })
  .superRefine((blocks, context) => {
    const index = blocks.standard.findIndex((entry) => entry.block === 'mixed');
    if (index >= 0) {
      context.addIssue({ code: 'custom', path: ['standard', index, 'block'], message: 'the mixed test belongs to the consolidation session' });
    }
  });

export const profileSchema = z.strictObject({
  version,
  format: whole,
  puzzle_rating: z.strictObject({ start: whole, deviation: positive }),
  cycle_target_minutes: whole,
  commit_author: z.strictObject({
    name: z.string().trim().min(1),
    email: z.string().regex(/^[^\s@]+@[^\s@]+\.invalid$/, 'an address ending in .invalid, which can belong to no mailbox or account'),
  }),
});

export const schedulerSchema = z.strictObject({
  version,
  method: z.literal('fsrs'),
  parameters: z.array(z.number()).length(21, 'the FSRS method has 21 parameters'),
  fitted: z.strictObject({
    on: z.iso.date().nullable(),
    reviews: z.number().int().min(0),
  }),
});

export type Routine = z.infer<typeof routineSchema>;
export type Blocks = z.infer<typeof blocksSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type Scheduler = z.infer<typeof schedulerSchema>;

export interface Config {
  routine: Routine;
  blocks: Blocks;
  profile: Profile;
  scheduler: Scheduler;
}

export const CONFIG_FILES = {
  routine: 'config/routine.yaml',
  blocks: 'config/blocks.yaml',
  profile: 'config/profile.yaml',
  scheduler: 'config/scheduler.yaml',
} as const satisfies Record<keyof Config, string>;

export const CONFIG_SCHEMAS = {
  routine: routineSchema,
  blocks: blocksSchema,
  profile: profileSchema,
  scheduler: schedulerSchema,
} as const;
