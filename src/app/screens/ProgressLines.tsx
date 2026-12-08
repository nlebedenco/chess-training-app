// Where Vision, Mate in 1 and Tactics stand, for their cards on the Progress
// screen: the mark each has to reach and how far it is, each on a line of its own.

import type { ReactNode } from 'react';
import { DRILL_NAMES, VISION_LEVELS, knightRetired, reachPieces, runKey, visionLevel } from '../../core/drills/vision.ts';
import type { VisionDrill, VisionRun } from '../../core/drills/vision.ts';
import { ratingBehind, ratingsOf, tacticsGate, tacticsOf, themeGate } from '../../core/state/levels.ts';
import type { ThemeState } from '../../core/state/levels.ts';
import { askedStep, daysBack, daysPassed, gateOf, hasPassed, hasSlipped, stepOf, stepsOf } from '../../core/state/state.ts';
import { themeName } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { targetText } from '../targetText.ts';

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const days = (count: number): string => `${count} ${count === 1 ? 'day' : 'days'}`;

const PHASES: Record<ThemeState['phase'], string> = { learn: 'Learn', refresh: 'refresher', mix: 'Mix', maintain: 'Maintain' };
export const CALC_NAMES: Record<string, string> = { mate2: 'mate in 2', mate3: 'mate in 3', 'mate2-blindfold': 'mate in 2, blindfold', 'mate3-blindfold': 'mate in 3, blindfold' };
const SIDES: Record<string, string> = { white: 'White', black: 'Black' };

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The Vision drills of the level in hand, any earlier one that is back, and the Knight routes: a name and where it stands. */
export function VisionEntries({ training }: { training: Training }) {
  const { routine } = training.config!;
  const state = training.standing;

  // The drills of the level in hand, and any earlier one that is back after a missed check.
  const level = visionLevel(state, routine);
  const slipped = VISION_LEVELS.slice(0, level)
    .flat()
    .filter((run) => hasSlipped(state, runKey(run), routine));
  const byDrill = new Map<VisionDrill, VisionRun[]>();
  for (const run of [...slipped, ...VISION_LEVELS[level]!]) byDrill.set(run.drill, [...(byDrill.get(run.drill) ?? []), run]);

  /** How far one run is: its days toward passing, the time it passed at, or what it is back for. */
  const standing = (run: VisionRun): string => {
    const key = runKey(run);
    const gate = gateOf(key, routine)!;
    const stepped = stepsOf(key, routine) > 1;
    const back = daysBack(state, key, routine);
    if (back) {
      const met = stepOf(state, key, routine);
      const asked = askedStep(state, key, routine);
      const count = `${back.length} of ${days(routine.vision.slipped_pass_days)}`;
      // A drill is back either for a tighter time than it has met, or because it missed the one it holds.
      return asked > met ? `back for ${gateOf(key, routine, asked)!.averageSeconds} s, ${count}` : `back after a missed check, ${count}`;
    }
    if (hasPassed(state, key, routine)) return stepped ? `passed at ${gateOf(key, routine, stepOf(state, key, routine))!.averageSeconds} s` : 'passed';
    return `${Math.min(daysPassed(state, key, routine).length, gate.days)} of ${days(gate.days)}`;
  };

  const rows: [string, ReactNode][] = [...byDrill].map(([drill, runs]) => {
    const unpassed = runs.some((run) => !hasPassed(state, runKey(run), routine));
    const back = runs.some((run) => hasSlipped(state, runKey(run), routine));
    const parts = runs.map((run) => (run.side === '' ? standing(run) : `${SIDES[run.side]}: ${standing(run)}`));
    if (drill === 'reach') parts.push(`${reachPieces(state, routine)} of ${routine.vision.reach.pieces.max} pieces`);
    const first = runKey(runs[0]!);
    const gate = gateOf(first, routine)!;
    // A drill not yet passed is measured at its first time; one that is back names its own time above.
    const counts = unpassed || stepsOf(first, routine) === 1 ? targetText(gate) : `${percent(gate.correct)} right with an average under that time`;
    return [
      DRILL_NAMES[drill],
      <>
        {parts.map((part) => (
          <div key={part}>{capital(part)}</div>
        ))}
        {(unpassed || back) && <div className="muted small">A day counts at {counts}</div>}
      </>,
    ];
  });

  return (
    <>
      {rows.map(([name, lines]) => (
        <Entry key={name} name={name}>
          {lines}
        </Entry>
      ))}
      <dt>Knight routes</dt>
      <dd>
        {knightRetired(state, routine) ? (
          'The block has retired.'
        ) : hasPassed(state, 'knight', routine) ? (
          `Passed: routes of ${routine.knight.min_jumps_after_gate} jumps or more.`
        ) : (
          <>
            <div>
              {Math.min(daysPassed(state, 'knight', routine).length, routine.knight.gate.days)} of {days(routine.knight.gate.days)}
            </div>
            <div className="muted small">A day counts at {targetText(gateOf('knight', routine)!)}</div>
          </>
        )}
      </dd>
    </>
  );
}

/** Mate in 1: the first-try success so far, then how many new positions a day it gives. */
export function Mates1Lines({ training }: { training: Training }) {
  const { routine } = training.config!;
  const state = training.standing;
  const mates = routine.mates1.new_per_day;
  const firstTry = tacticsGate(state, routine);
  return (
    <>
      <p>{firstTry.results === 0 ? 'None played yet' : `${percent(firstTry.share)} first-try success over the last ${firstTry.results} new positions`}</p>
      <p className="muted small">
        {state.mates1Raised
          ? `Up to ${mates.raised} new positions a day while first-try success on new positions stays at ${percent(mates.drop_below)} or more; below that, ${mates.normal}`
          : `Up to ${mates.normal} new positions a day; ${mates.raised} once first-try success on new positions is at ${percent(mates.raise_at)} or more`}
      </p>
    </>
  );
}

/** Tactics: how far the themes are from opening and what opens them, or the puzzle rating and where each opened theme stands. */
export function TacticsLines({ training }: { training: Training }) {
  const { routine } = training.config!;
  const state = training.standing;
  const firstTry = tacticsGate(state, routine);
  const tactics = tacticsOf(state);
  if (tactics.started === '') {
    return (
      <>
        <p>
          {firstTry.results === 0 ? 'None played yet' : `${percent(firstTry.share)} first-try success over ${firstTry.results} new Mate in 1 positions on ${days(firstTry.days)}`}
          {firstTry.recall ? '' : ', and recall on reviews is below its line'}
        </p>
        <p className="muted small">
          Own-game positions only. Themes open at {percent(routine.tactics.start.mates1_success)} first-try success over the last {routine.tactics.start.last} new Mate in 1 positions, on{' '}
          {days(routine.tactics.start.days)} or more
        </p>
      </>
    );
  }
  const ratings = ratingsOf(state, training.replayRules!);
  return (
    <>
      <div>
        Puzzle rating {Math.round(ratings.overall.rating)} ± {Math.round(ratings.overall.deviation)}
      </div>
      {tactics.themes.map((theme) => {
        const own = ratings.themes[theme.name];
        const now = themeGate(state, theme.name, routine);
        const parts = [PHASES[theme.phase]];
        if (theme.phase === 'mix') parts.push(`${percent(now.share)} in time over ${now.results} of ${routine.tactics.add_theme.last}`);
        if (theme.phase === 'maintain' && theme.due) parts.push(`probe due ${theme.due}`);
        if (own) parts.push(`rating ${Math.round(own.rating)}`);
        if (theme.fading > 0) parts.push(theme.fading > 1 ? 'fading, confirmed' : 'fading');
        else if (ratingBehind(ratings, theme.name, routine)) parts.push('rating behind');
        return <div key={theme.name}>{`${themeName(theme.name)}: ${parts.join(', ')}`}</div>;
      })}
    </>
  );
}

function Entry({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}
