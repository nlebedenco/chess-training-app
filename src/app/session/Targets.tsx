// Where the routine stands: for each row of the day's table that grows, the
// mark it has to reach and how far it is, each on a line of its own. Shown
// under the day's plan, and on the Progress screen.

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { DRILL_NAMES, VISION_LEVELS, knightRetired, reachPieces, runKey, visionLevel } from '../../core/drills/vision.ts';
import type { VisionDrill, VisionRun } from '../../core/drills/vision.ts';
import { calcLevelIndex, climbGate, materialDue, ratingBehind, ratingsOf, tacticsGate, tacticsOf, themeGate } from '../../core/state/levels.ts';
import type { ThemeState } from '../../core/state/levels.ts';
import { askedStep, daysBack, daysPassed, gateOf, hasPassed, hasSlipped, share, newCalc, stepOf, stepsOf } from '../../core/state/state.ts';
import { endingsProgress, themeName } from '../../core/training/queues.ts';
import type { EndingProgress } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { targetText } from '../targetText.ts';

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const days = (count: number): string => `${count} ${count === 1 ? 'day' : 'days'}`;

const PHASES: Record<ThemeState['phase'], string> = { learn: 'Learn', refresh: 'refresher', mix: 'Mix', maintain: 'Maintain' };
export const CALC_NAMES: Record<string, string> = { mate2: 'mate in 2', mate3: 'mate in 3', 'mate2-blindfold': 'mate in 2, blindfold', 'mate3-blindfold': 'mate in 3, blindfold' };
const SIDES: Record<string, string> = { white: 'White', black: 'Black' };

const endingName = (name: string): string => themeName(name.replaceAll('-', ' '));
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function Targets({ training }: { training: Training }) {
  const config = training.config!;
  const { routine } = config;
  const rules = training.replayRules!;
  const state = training.standing;
  const { revision } = training;

  const [endings, setEndings] = useState<EndingProgress[]>();
  useEffect(() => {
    let alive = true;
    void endingsProgress(training).then((progress) => alive && setEndings(progress));
    return () => {
      alive = false;
    };
  }, [training, revision]);

  // Vision: the drills of the level in hand, and any earlier one that is back after a missed check.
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

  const visionRows: [string, ReactNode][] = [...byDrill].map(([drill, runs]) => {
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
        {(unpassed || back) && <div className="muted">A day counts at {counts}</div>}
      </>,
    ];
  });

  // Mate in 1
  const mates = routine.mates1.new_per_day;
  const firstTry = tacticsGate(state, routine);
  const firstTryNow = firstTry.results === 0 ? 'None played yet' : `Now ${percent(firstTry.share)} over the last ${firstTry.results}`;

  // Tactics
  const tactics = tacticsOf(state);
  const ratings = ratingsOf(state, rules);

  // Calculation
  const calcIndex = calcLevelIndex(state, routine);
  const calc = routine.calc.levels[calcIndex]!;
  const climb = climbGate(state, calc, routine);
  const next = routine.calc.levels[calcIndex + 1];
  const material = share(state.tallies.get(newCalc('win-material/')), routine.calc.band.last);

  // Endings: the first one not passed is the one in hand.
  const endingIndex = endings?.findIndex((ending) => !ending.passed) ?? -1;
  const ending = endings?.[endingIndex];
  const played = ending?.positions.filter((position) => position.grade !== undefined).length ?? 0;
  const good = ending?.positions.filter((position) => position.grade === 'good' || position.grade === 'easy').length ?? 0;
  const later = endings?.slice(endingIndex + 1).filter((item) => !item.passed) ?? [];

  return (
    <section className="panel targets">
      <h2>Status</h2>
      <dl>
        {visionRows.map(([name, text]) => (
          <Entry key={name} name={name}>
            {text}
          </Entry>
        ))}
        <dt>Knight routes</dt>
        <dd>
          {knightRetired(state, routine) ? (
            'The block has retired: its minutes are Vision’s.'
          ) : hasPassed(state, 'knight', routine) ? (
            `Passed: routes of ${routine.knight.min_jumps_after_gate} jumps or more.`
          ) : (
            <>
              <div>
                {Math.min(daysPassed(state, 'knight', routine).length, routine.knight.gate.days)} of {days(routine.knight.gate.days)}
              </div>
              <div className="muted">A day counts at {targetText(gateOf('knight', routine)!)}</div>
            </>
          )}
        </dd>
        <dt>Mate in 1</dt>
        <dd>
          <div>
            {state.mates1Raised
              ? `Up to ${mates.raised} new positions a day while first-try success on new positions stays at ${percent(mates.drop_below)} or more; below that, ${mates.normal}`
              : `Up to ${mates.normal} new positions a day; ${mates.raised} once first-try success on new positions is at ${percent(mates.raise_at)} or more`}
          </div>
          <div className="muted">{firstTryNow}</div>
        </dd>
        <dt>Tactics</dt>
        <dd>
          {tactics.started === '' ? (
            <>
              <div>
                Own-game positions only. Themes open at {percent(routine.tactics.start.mates1_success)} first-try success over the last {routine.tactics.start.last} new Mate in 1 positions, on{' '}
                {days(routine.tactics.start.days)} or more
              </div>
              <div className="muted">
                {firstTry.results === 0 ? 'None played yet' : `Now ${percent(firstTry.share)} over ${firstTry.results} on ${days(firstTry.days)}`}
                {firstTry.recall ? '' : ', and recall on reviews is below its line'}
              </div>
            </>
          ) : (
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
          )}
        </dd>
        <dt>Calculation</dt>
        <dd>
          <div>
            Level {calcIndex + 1} of {routine.calc.levels.length}, {CALC_NAMES[calc.name] ?? calc.name}.{' '}
            {next
              ? next.hide_board_after_seconds === undefined
                ? `${percent(routine.calc.climb.calculated)} of the last ${routine.calc.climb.last} new positions calculated, on ${days(routine.calc.climb.days)} or more, opens ${CALC_NAMES[next.name] ?? next.name}`
                : 'The blindfold levels come with release 2'
              : 'The last level'}
          </div>
          <div className="muted">{climb.results === 0 ? 'None played yet' : `Now ${percent(climb.share)} over ${climb.results} on ${days(climb.days)}`}</div>
          {calcIndex >= 1 && (
            <div>
              Win material: {material.results === 0 ? 'none played yet' : `${percent(material.share)} of the last ${material.results} calculated`}.
              {materialDue(state, routine) && ' The next block is a win-material block.'}
            </div>
          )}
        </dd>
        <dt>Endings</dt>
        <dd>
          {endings === undefined ? (
            <span className="muted">Reading…</span>
          ) : ending === undefined ? (
            `All ${endings.length} are passed: the block is reviews only.`
          ) : (
            <>
              <div>
                {endingName(ending.name)} ({endingIndex + 1} of {endings.length}){later.length > 0 && `, then ${later.map((item) => endingName(item.name)).join(', ')}`}.
              </div>
              {ending.positions.length === 0 ? (
                <div className="muted">No positions in the data store yet</div>
              ) : (
                <>
                  <div>Passed once every position is played and {percent(routine.endings.pass_share)} of them are Good or better</div>
                  <div className="muted">
                    Now {played} of {ending.positions.length} played, {good} Good or better
                  </div>
                </>
              )}
            </>
          )}
        </dd>
      </dl>
    </section>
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
