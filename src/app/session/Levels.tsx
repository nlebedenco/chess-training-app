// Where the routine stands: the level of each block that grows, and how far
// its next gate is. Shown under the day's plan, and on the Progress screen.

import { LEVEL_NAMES, RUN_NAMES, VISION_LEVELS, knightRetired, reachPieces, runKey, visionLevel } from '../../core/drills/vision.ts';
import { calcLevelIndex, climbGate, materialDue, ratingBehind, ratingsOf, tacticsGate, tacticsOf, themeGate } from '../../core/state/levels.ts';
import type { ThemeState } from '../../core/state/levels.ts';
import { daysPassed, gateOf, hasPassed, hasSlipped, share, newCalc } from '../../core/state/state.ts';
import { themeName } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';

const percent = (value: number): string => `${Math.round(value * 100)}%`;

const PHASES: Record<ThemeState['phase'], string> = { learn: 'Learn', refresh: 'refresher', mix: 'Mix', maintain: 'Maintain' };
export const CALC_NAMES: Record<string, string> = { mate2: 'mate in 2', mate3: 'mate in 3', 'mate2-blindfold': 'mate in 2, blindfold', 'mate3-blindfold': 'mate in 3, blindfold' };

export function Levels({ training }: { training: Training }) {
  const config = training.config!;
  const { routine } = config;
  const rules = training.replayRules!;
  const state = training.standing;

  const level = visionLevel(state, routine);
  const drills = VISION_LEVELS[level]!;
  const allPassed = drills.every((run) => hasPassed(state, runKey(run), routine));
  const slipped = VISION_LEVELS.slice(0, level)
    .flat()
    .filter((run) => hasSlipped(state, runKey(run), routine));

  const tactics = tacticsOf(state);
  const gate = tacticsGate(state, routine);
  const ratings = ratingsOf(state, rules);

  const calcIndex = calcLevelIndex(state, routine);
  const calc = routine.calc.levels[calcIndex]!;
  const climb = climbGate(state, calc, routine);
  const next = routine.calc.levels[calcIndex + 1];
  const material = share(state.tallies.get(newCalc('win-material/')), routine.calc.band.last);

  return (
    <section className="panel levels">
      <h2>Levels</h2>
      <dl>
        <dt>Vision</dt>
        <dd>
          Level {level + 1}, {LEVEL_NAMES[level]}.{' '}
          {allPassed
            ? 'Every drill built so far is passed; the next level comes with release 2.'
            : drills.map((run) => `${RUN_NAMES[runKey(run)]}: ${Math.min(daysPassed(state, runKey(run), routine).length, gateOf(runKey(run), routine)!.days)} of ${gateOf(runKey(run), routine)!.days} days`).join(' · ')}
          {drills.some((run) => run.drill === 'reach') && ` · ${reachPieces(state, routine)} of ${routine.vision.reach.pieces.max} pieces`}
          {slipped.length > 0 && ` · back after a missed check: ${slipped.map((run) => RUN_NAMES[runKey(run)]).join(', ')}`}
        </dd>
        <dt>Knight routes</dt>
        <dd>
          {knightRetired(state, routine)
            ? 'The block has retired: its minutes are Vision’s.'
            : hasPassed(state, 'knight', routine)
              ? `Gate met: routes of ${routine.knight.min_jumps_after_gate} jumps or more.`
              : `${daysPassed(state, 'knight', routine).length} of ${routine.knight.gate.days} days at the target.`}
        </dd>
        <dt>Tactics</dt>
        <dd>
          {tactics.started === '' ? (
            <>
              Own-game positions only. Themes open at {percent(routine.tactics.start.mates1_success)} first-try success over the last {routine.tactics.start.last} new mates in 1, on{' '}
              {routine.tactics.start.days} days or more: now {gate.results === 0 ? 'no new mates yet' : `${percent(gate.share)} over ${gate.results} on ${gate.days} ${gate.days === 1 ? 'day' : 'days'}`}
              {gate.recall ? '' : ', and recall on reviews is below its line'}.
            </>
          ) : (
            <>
              Puzzle rating {Math.round(ratings.overall.rating)} ± {Math.round(ratings.overall.deviation)}.{' '}
              {tactics.themes
                .map((theme) => {
                  const own = ratings.themes[theme.name];
                  const now = themeGate(state, theme.name, routine);
                  const parts = [PHASES[theme.phase]];
                  if (theme.phase === 'mix') parts.push(`${percent(now.share)} in time over ${now.results} of ${routine.tactics.add_theme.last}`);
                  if (theme.phase === 'maintain' && theme.due) parts.push(`probe due ${theme.due}`);
                  if (own) parts.push(`rating ${Math.round(own.rating)}`);
                  if (theme.fading > 0) parts.push(theme.fading > 1 ? 'fading, confirmed' : 'fading');
                  else if (ratingBehind(ratings, theme.name, routine)) parts.push('rating behind');
                  return `${themeName(theme.name)}: ${parts.join(', ')}`;
                })
                .join(' · ')}
            </>
          )}
        </dd>
        <dt>Calculation</dt>
        <dd>
          Level {calcIndex + 1}, {CALC_NAMES[calc.name] ?? calc.name}.{' '}
          {climb.results === 0 ? 'No new positions at this level yet.' : `${percent(climb.share)} of the last ${climb.results} new positions calculated, on ${climb.days} ${climb.days === 1 ? 'day' : 'days'}.`}{' '}
          {next
            ? next.hide_board_after_seconds === undefined
              ? `${percent(routine.calc.climb.calculated)} over ${routine.calc.climb.last} on ${routine.calc.climb.days} days opens ${CALC_NAMES[next.name] ?? next.name}.`
              : 'The blindfold levels come with release 2.'
            : ''}
          {calcIndex >= 1 && ` Win material: ${material.results === 0 ? 'none shown yet' : `${percent(material.share)} of the last ${material.results} calculated`}.${materialDue(state, routine) ? ' The next block is a win-material block.' : ''}`}
        </dd>
      </dl>
    </section>
  );
}
