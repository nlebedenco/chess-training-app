// Progress: one card per line of the routine's "What to watch" table, from
// the state and the record this device holds. Nothing here changes anything.

import { Fragment, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { LEVEL_NAMES, RUN_NAMES, VISION_LEVELS, planOptions, runKey, runTitle, targetSeconds, visionLevel, visionLevelCount } from '../../core/drills/vision.ts';
import type { VisionRun } from '../../core/drills/vision.ts';
import { LOAD_DRILLS, RATINGS_PATH, calcSplit, drillFigures, masteredByCollection, readRatings, recallTrend, reviewLoad, squareStats, trainingTime, weakness } from '../../core/progress/progress.ts';
import type { CalcSplit, GameRating, SquareStat } from '../../core/progress/progress.ts';
import { addDays } from '../../core/record/files.ts';
import { guardedLimit, guardsOn } from '../../core/session/guards.ts';
import { planDay } from '../../core/session/plan.ts';
import { calcLevelIndex, climbGate, materialDue, tacticsOf, themeOrder } from '../../core/state/levels.ts';
import { askedStep } from '../../core/state/state.ts';
import { endingsProgress, matesNewPerDay, themeName } from '../../core/training/queues.ts';
import type { EndingProgress } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { ENDING_NAMES } from '../drills/endingText.ts';
import { CALC_RESULTS } from '../drills/calcText.ts';
import { useTick } from '../drills/shared.tsx';
import { guardNotes } from '../session/GuardNotes.tsx';
import { CALC_NAMES, capital, Mates1Lines, TacticsLines, VisionEntries } from './ProgressLines.tsx';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';
import { useTraining } from '../TrainingContext.tsx';
import { duration, measured, toTheMinute } from '../units.ts';
import { EraseRecord } from './EraseRecord.tsx';
import { Ratings } from './Ratings.tsx';

const percent = (share: number): string => `${Math.round(share * 100)}%`;
/** A share in words where it has a plain name, as "two thirds"; a percentage otherwise. */
const shareName = (share: number): string => ([[1 / 3, 'a third'], [1 / 2, 'half'], [2 / 3, 'two thirds'], [3 / 4, 'three quarters']] as const).find(([value]) => Math.abs(value - share) < 0.005)?.[1] ?? percent(share);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
/** A day as its weekday and number, "Tue 8": in that order whatever the device's language puts first. */
const dayName = (day: string): string => `${new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'short' })} ${Number(day.slice(8))}`;
const dateName = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const squareName = (square: number): string => 'abcdefgh'[square & 7]! + String((square >> 3) + 1);
const folderOf = (set: string): string => set.replace(/^sets\//, '');

export function Progress() {
  const { state } = useStore();
  const { training } = useTraining();
  const [ratings, setRatings] = useState(false);
  if (!state) return null;
  if (!state.config || !training) {
    return (
      <div className="page">
        <Head />
        {state.config ? <Throbber label="Reading the record" /> : <p className="muted">The data store has not been read yet, or its config has errors: see the Sets screen.</p>}
      </div>
    );
  }
  if (ratings) return <Ratings training={training} onClose={() => setRatings(false)} />;
  return <Cards training={training} onRatings={() => setRatings(true)} />;
}

function Head() {
  return (
    <header className="page-head">
      <h1>Progress</h1>
      <SyncStatus />
    </header>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel card">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Cards({ training, onRatings }: { training: Training; onRatings: () => void }) {
  const config = training.config!;
  const { routine } = config;
  // The day changes at midnight whether or not anything else happens.
  useTick(60_000);
  const today = training.today();
  const { revision } = training;
  const state = training.standing;

  const history = useMemo(() => training.history(), [training, revision]);
  const time = useMemo(() => trainingTime(history, today, config), [history, today, config]);
  const recall = useMemo(() => recallTrend(training.attempts, today, routine), [training, revision, today, routine]);
  const mastered = useMemo(() => masteredByCollection(state, today, routine), [state, today, routine]);
  const guards = useMemo(() => {
    const plan = planDay(config, 'standard', planOptions(state, config, today));
    return guardsOn(training.state, training.attempts, today, routine, Object.fromEntries(plan.map((block) => [block.block, block])));
  }, [training, revision, state, today, config, routine]);
  const load = useMemo(() => reviewLoad(training.state, today, routine.progress.review_load_days), [training, revision, today, routine]);

  const [endings, setEndings] = useState<EndingProgress[]>();
  const [ratings, setRatings] = useState<{ ratings: GameRating[]; problems: string[] }>();
  useEffect(() => {
    let alive = true;
    void endingsProgress(training).then((progress) => alive && setEndings(progress));
    void training.store.read(RATINGS_PATH).then((text) => alive && setRatings(readRatings(text)));
    return () => {
      alive = false;
    };
  }, [training, revision]);

  // Training time
  const { cycle } = time;
  const tallest = Math.max(time.sessionTarget, ...time.sessions.map((session) => session.minutes));

  // Positions mastered
  const masteredNow = mastered.reduce((sum, entry) => sum + entry.mastered, 0);
  const shownNow = mastered.reduce((sum, entry) => sum + entry.shown, 0);
  const change = cycle.masteredBefore === undefined ? undefined : masteredNow - cycle.masteredBefore;

  // Calculation
  const calcIndex = calcLevelIndex(state, routine);
  const level = routine.calc.levels[calcIndex]!;
  const climb = climbGate(state, level, routine);
  const split = calcSplit(training.attempts, folderOf(level.set), routine.calc.climb.last);
  const material = calcSplit(training.attempts, folderOf(routine.calc.win_material.set), routine.calc.band.last);
  const nextLevel = routine.calc.levels[calcIndex + 1];

  // Vision
  const squareRuns = VISION_LEVELS[0]!;
  const laterRuns: VisionRun[] = [...VISION_LEVELS.slice(1).flat()];
  const otherDrills = [...laterRuns.map((run) => ({ name: RUN_NAMES[runKey(run)]!, drill: run.drill as string, side: run.side as string })), { name: 'Knight routes', drill: 'knight', side: '' }]
    .map((entry) => ({ ...entry, figures: drillFigures(training.vision, entry.drill, entry.side) }))
    .filter((entry) => entry.figures.answers > 0);
  const anySquares = squareRuns.some((run) => training.vision.some((line) => line.drill === run.drill && line.side === run.side));

  // Guards and today's limits
  const notes = guardNotes(guards, routine);
  const newMates = guards.backlog.mates1.active ? 0 : guardedLimit(matesNewPerDay(training.state, routine), guards, routine);
  const themesOpen = tacticsOf(state).started !== '';
  const newPuzzles = guards.backlog.tactics.active ? 0 : guardedLimit(routine.tactics.mix.per_day.max, guards, routine);

  const latestRating = ratings?.ratings.at(-1);
  const ratingDue = latestRating !== undefined && addDays(latestRating.date, routine.progress.game_rating_every_months * 30) < today;
  const current = endings?.find((ending) => !ending.passed);

  // Levels
  const visionNow = visionLevel(state, routine);
  const themes = tacticsOf(state).themes.length;
  const endingsPassed = endings?.filter((ending) => ending.passed).length ?? 0;

  return (
    <div className="page progress">
      <Head />

      <Card title="Levels">
        <dl className="facts">
          <dt>Vision</dt>
          <dd>
            Level {visionNow + 1} of {visionLevelCount(routine)} ({LEVEL_NAMES[visionNow]})
          </dd>
          <dt>Tactics</dt>
          <dd>{themesOpen ? `${themes} of ${themeOrder(routine).length} themes opened` : 'Not open yet'}</dd>
          <dt>Calculation</dt>
          <dd>
            Level {calcIndex + 1} of {routine.calc.levels.length} ({capital(CALC_NAMES[level.name] ?? level.name)})
          </dd>
          <dt>Endings</dt>
          <dd>
            {!endings ? (
              <span className="muted">Reading…</span>
            ) : current ? (
              `Ending ${endingsPassed + 1} of ${endings.length} (${themeName(current.name.replaceAll('-', ' '))})`
            ) : (
              `All ${endings.length} passed`
            )}
          </dd>
        </dl>
      </Card>

      <Card title="Training time">
        <p className="figure digits">{toTheMinute(cycle.activeMinutes)}</p>
        <p>
          {cycle.sessions.length} of {cycle.of} sessions done this cycle
        </p>
        <p className="muted small">
          The last session of a cycle is the consolidation session. The goal is about {toTheMinute(time.sessionTarget)} per training session.
        </p>
        {time.sessions.length > 0 && (
          <div className="bars" role="img" aria-label={`Active minutes of the last ${plural(time.sessions.length, 'session')}: ${time.sessions.map((session) => Math.round(session.minutes)).join(', ')}`}>
            <span className="bars-target" style={{ bottom: `${(time.sessionTarget / tallest) * 100}%` }} />
            {time.sessions.map((session) => (
              <div key={session.day} className={`bar${session.counted ? '' : ' uncounted'}${session.type === 'consolidation' ? ' consolidation' : ''}`} title={`${dateName(session.day)}: session ${session.session}, ${toTheMinute(session.minutes)} active${session.counted ? '' : ', not counted'}`}>
                <span style={{ height: `${Math.max(2, (session.minutes / tallest) * 100)}%` }} />
                <small className="digits">{Math.round(session.minutes)}</small>
              </div>
            ))}
          </div>
        )}
        {time.sessions.length > 0 && <p className="muted small">Active minutes of the latest sessions; the line is the goal. A session under {toTheMinute(routine.session.counts_after_minutes)} is drawn pale and does not count.</p>}
      </Card>

      <Card title="Recall on reviews">
        {recall.recall.reviews === 0 ? (
          <p className="muted">No reviews in the last {routine.guards.recall.over_days} days. Target is {percent(routine.scheduler.target_recall)}.</p>
        ) : (
          <>
            <p className="figure digits">
              {percent(recall.recall.share)}{' '}
              <span className="muted">
                of {plural(recall.recall.reviews, 'review')} in the last {routine.guards.recall.over_days} days · target {percent(routine.scheduler.target_recall)}
              </span>
            </p>
            <p className="digits">
              <span className="muted">Week by week: </span>
              {recall.weeks.map((week) => (week.reviews === 0 ? '–' : `${percent(week.right / week.reviews)} (${week.reviews})`)).join(' · ')}
            </p>
            <p className="digits">
              <span className="muted">Misses: </span>
              {recall.wrong + recall.unknown}
            </p>
          </>
        )}
      </Card>

      <Card title="Positions mastered">
        <p className="figure digits">
          {masteredNow} <span className="muted">of {shownNow} shown{change === undefined ? '' : ` · ${change >= 0 ? '+' : '−'}${Math.abs(change)} since the last cycle`}</span>
        </p>
        {mastered.length > 0 && (
          <table className="day-table figures">
            <thead>
              <tr>
                <th>Collection</th>
                <th>Shown</th>
                <th>Mastered</th>
              </tr>
            </thead>
            <tbody>
              {mastered.map((entry) => (
                <tr key={entry.collection}>
                  <td>{entry.collection}</td>
                  <td className="digits">{entry.shown}</td>
                  <td className="digits">{entry.mastered}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">
          A position is considered mastered when the next review is at least {routine.scheduler.mastered.due_in_days} days away and the last {routine.scheduler.mastered.last_right} attempts were right within the target time.
        </p>
      </Card>

      <Card title="Vision">
        <dl className="entries">
          <VisionEntries training={training} />
        </dl>
        {(anySquares || otherDrills.length > 0) && (
          <>
            <div className="heats">
              {squareRuns.map((run) => (
                <Heat key={runKey(run)} run={run} stats={squareStats(training.vision, run.drill, run.side, routine.vision.squares.answer_cap_seconds * 1000)} targetMs={targetSeconds(run.drill, routine, askedStep(state, runKey(run), routine)) * 1000} />
              ))}
            </div>
            <p className="muted small">Each board is seen from the side of its drill. A square is the redder the more often it was missed or the further its median time is over the time its drill is asked for now; a square never asked is left empty.</p>
            {otherDrills.length > 0 && (
              <table className="day-table figures">
                <thead>
                  <tr>
                    <th>Drill</th>
                    <th>Answers</th>
                    <th>Right</th>
                    <th>Median</th>
                  </tr>
                </thead>
                <tbody>
                  {otherDrills.map((entry) => (
                    <tr key={entry.name}>
                      <td>{entry.name}</td>
                      <td className="digits">{entry.figures.answers}</td>
                      <td className="digits">{percent(entry.figures.right / entry.figures.answers)}</td>
                      <td className="digits">{measured(entry.figures.ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </Card>

      <Card title="Mate in 1">
        <Mates1Lines training={training} />
      </Card>

      <Card title="Tactics">
        <TacticsLines training={training} />
      </Card>

      <Card title="Calculation">
        {climb.results === 0 ? (
          <p>None played yet</p>
        ) : (
          <>
            <p className="figure digits">{percent(climb.share)}</p>
            <Split split={split} total={climb.results} last={routine.calc.climb.last} days={climb.days} />
          </>
        )}
        <p className="muted small">
          {nextLevel
            ? nextLevel.hide_board_after_seconds === undefined
              ? `${capital(CALC_NAMES[nextLevel.name] ?? nextLevel.name)} opens at ${percent(routine.calc.climb.calculated)} or higher over the last ${routine.calc.climb.last} new positions, played on at least ${plural(routine.calc.climb.days, 'day')}.`
              : 'The blindfold levels come with release 2.'
            : 'This is the last level.'}{' '}
          Below {percent(routine.calc.band.low)}, positions that start with a check come first.
        </p>
        {(calcIndex >= 1 || material.results > 0) && (
          <>
            <p className="digits">
              <span className="muted">Win material: </span>
              {material.results === 0 ? 'none played yet' : percent(material.calculated / material.results)}
              {materialDue(state, routine) && <span className="muted"> · the next block is a win-material block</span>}
            </p>
            {material.results > 0 && <Split split={material} total={material.results} last={routine.calc.band.last} />}
          </>
        )}
      </Card>

      <Card title="Endings">
        {!endings ? (
          <p className="muted">Reading the endings…</p>
        ) : (
          <>
            <table className="day-table figures">
              <thead>
                <tr>
                  <th>Ending</th>
                  <th>Played</th>
                  {ENDING_GRADES.map(([, name]) => (
                    <th key={name}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {endings.map((ending) => {
                  const total = ending.positions.length;
                  const played = ending.positions.filter((position) => position.grade !== undefined).length;
                  return (
                    <tr key={ending.name} className={ending === current ? 'here' : undefined}>
                      <td className={ending.passed ? 'verdict-right' : undefined}>
                        {themeName(ending.name.replaceAll('-', ' '))}
                        {ending.passed ? ' ✓' : ''}
                      </td>
                      {total === 0 ? (
                        <td colSpan={ENDING_GRADES.length + 1} className="muted">
                          No positions in the data store yet
                        </td>
                      ) : (
                        <>
                          <td className="digits">
                            {played} of {total}
                          </td>
                          {ENDING_GRADES.map(([grade, name]) => {
                            const count = ending.positions.filter((position) => position.grade === grade).length;
                            return (
                              <td key={name} className="digits">
                                {count === 0 ? <span className="muted">–</span> : count}
                              </td>
                            );
                          })}
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="muted small">
              An ending is passed once every position is played and {percent(routine.endings.pass_share)} of them are {ENDING_NAMES.good} or better.
            </p>
          </>
        )}
      </Card>

      <Card title={`Review load, next ${routine.progress.review_load_days} days`}>
        <div className="scroll-x">
          <table className="day-table figures load">
            <thead>
              <tr>
                <th>Block</th>
                {load.map((entry, index) => (
                  <th key={entry.day}>{index === 0 ? 'Today' : dayName(entry.day)}</th>
                ))}
                <th>Saturation</th>
              </tr>
            </thead>
            <tbody>
              {LOAD_DRILLS.map((drill) => {
                const backlog = drill === 'calc' ? undefined : guards.backlog[drill];
                const fits = !backlog ? undefined : backlog.limitReviews > 0 ? Math.floor(backlog.limitReviews) : backlog.secondsEach > 0 && backlog.limitSeconds > 0 ? Math.floor(backlog.limitSeconds / backlog.secondsEach) : undefined;
                return (
                  <tr key={drill}>
                    <td>{BLOCK_NAMES[drill]}</td>
                    {load.map((entry) => (
                      <td key={entry.day} className={`digits${fits !== undefined && entry.due[drill] > fits ? ' over-guard' : ''}`}>
                        {entry.due[drill] === 0 ? <span className="muted">·</span> : entry.due[drill]}
                      </td>
                    ))}
                    <td className="digits muted">{fits === undefined ? '–' : fits}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Estimated review dates based on the current calendar time. Today includes what is overdue. “Saturation” is how many reviews fit in {shareName(routine.guards.backlog.share_of_block)} of the block. A number in red is over it: that day brings no new positions.
        </p>
      </Card>

      <Card title="Tests and ratings">
        <dl className="facts">
          <dt>Mixed test</dt>
          <dd className="digits">
            {cycle.test.items === 0 ? <span className="muted">Not taken yet</span> : `${percent(cycle.test.right / cycle.test.items)} (${cycle.test.right} of ${cycle.test.items}) over the last ${plural(cycle.test.cycles, 'cycle')}`}
          </dd>
          <dt>Benchmark</dt>
          <dd className="muted">The benchmark test comes with release 2.</dd>
          <dt>Game rating</dt>
          <dd className="with-action">
            <span>
              {!ratings ? (
                <span className="muted">Reading…</span>
              ) : latestRating === undefined ? (
                <span className="muted">None entered yet</span>
              ) : (
                <>
                  <span className="digits">
                    {latestRating.rating} on {dateName(latestRating.date)}
                    {latestRating.note ? ` · ${latestRating.note}` : ''}
                  </span>
                  {ratings.ratings.length > 1 && (
                    <span className="muted digits">
                      {' '}
                      · before: {ratings.ratings.slice(-6, -1).map((entry) => `${entry.rating} (${entry.date})`).join(', ')}
                    </span>
                  )}
                  {ratingDue && <span className="muted"> · more than {routine.progress.game_rating_every_months} months old: time for a new entry</span>}
                </>
              )}
              {ratings && ratings.problems.length > 0 && (
                <span className="problem small">
                  {' '}
                  {RATINGS_PATH}: {ratings.problems.join('; ')}
                </span>
              )}
            </span>
            {ratings &&
              (latestRating === undefined ? (
                <button type="button" className="quiet tiny plus" aria-label="Add" title="Add" onClick={onRatings}>
                  +
                </button>
              ) : (
                <button type="button" className="quiet tiny" onClick={onRatings}>
                  Edit
                </button>
              ))}
          </dd>
        </dl>
      </Card>

      <Card title="Guards">
        {notes.length > 0 ? <ul className="guard-notes">{notes}</ul> : <p className="muted">No guard is active</p>}
        <p className="digits">
          <span className="muted">New items today: </span>
          Mate in 1 (up to {newMates}){themesOpen ? ` · theme puzzles (up to ${newPuzzles})` : ''}
        </p>
      </Card>

      {/* Operations on the record that cannot be undone, each in a section of its own. */}
      <Card title="Danger Zone">
        <EraseRecord training={training} />
      </Card>
    </div>
  );
}

/** The grades an ending's position can hold, best first, with the name of each on screen. */
const ENDING_GRADES = [
  ['easy', ENDING_NAMES.easy],
  ['good', ENDING_NAMES.good],
  ['hard', ENDING_NAMES.slower],
  ['again', ENDING_NAMES.failed],
] as const;

/**
 * The latest new Calculation positions, `last` of them at most: one bar by their results as the drill names them, with
 * a legend, then their number and the days they were played on. The results are known for the weeks the device holds, the number for
 * the whole record: where some are older than that, the number stands alone.
 */
function Split({ split, total, last, days }: { split: CalcSplit; total: number; last: number; days?: number }) {
  const whole = split.results === total;
  /** Each result with its count, its part of the bar and the same color for its number. */
  const parts: [name: string, count: number, bar: string, text: string][] = [
    [CALC_RESULTS.calculated, split.calculated, 'split-right', 'verdict-right'],
    [CALC_RESULTS.found, split.found, 'split-found', 'verdict-found'],
    [CALC_RESULTS.missed, split.missed, 'split-wrong', 'verdict-wrong'],
  ];
  return (
    <>
      {whole && (
        <>
          <div className="split" role="img" aria-label={parts.map(([name, count]) => `${name}: ${count}`).join(', ')}>
            {parts.map(([name, count, tone]) => (count === 0 ? null : <span key={name} className={tone} style={{ flexGrow: count }} title={`${name}: ${count}`} />))}
          </div>
          <p className="legend muted small">
            {parts.map(([name, , tone]) => (
              <span key={name}>
                <i className={tone} />
                {name}
              </span>
            ))}
          </p>
        </>
      )}
      <p className="digits small">
        Positions: {total < last ? total : `last ${total}`}
        {whole && (
          <>
            {' ('}
            {parts.map(([name, count, , text], index) => (
              <Fragment key={name}>
                {index > 0 && '/'}
                <span className={text} title={name}>
                  {count}
                </span>
              </Fragment>
            ))}
            )
          </>
        )}
        {days !== undefined && (
          <>
            <br />
            Period: {plural(days, 'day')}
          </>
        )}
      </p>
    </>
  );
}

/** One square drill as a small board: each square shaded by how weak it is. */
function Heat({ run, stats, targetMs }: { run: VisionRun; stats: SquareStat[]; targetMs: number }) {
  const asked = stats.reduce((sum, stat) => sum + stat.asked, 0);
  const wrong = stats.reduce((sum, stat) => sum + stat.wrong, 0);
  // The drill is named as its screen names it: "Find square: White".
  const name = runTitle(run);
  if (asked === 0) {
    return (
      <figure className="heat">
        <figcaption>
          {name}
          <span className="muted">No answers yet</span>
        </figcaption>
      </figure>
    );
  }
  /** The average answer time, as the drill's gate takes it: an answer counts as the cap at most. */
  const average = stats.reduce((sum, stat) => sum + stat.total, 0) / asked;
  // From Black's side h1 is at the top left.
  const order = Array.from({ length: 64 }, (_, index) => {
    const row = index >> 3;
    const column = index & 7;
    return run.side === 'black' ? row * 8 + (7 - column) : (7 - row) * 8 + column;
  });
  const seen = stats.map((stat, square) => ({ ...stat, square })).filter((stat) => stat.asked > 0);
  const slowest = [...seen].sort((a, b) => b.ms - a.ms).slice(0, 3).filter((stat) => stat.ms > targetMs);
  const missed = [...seen].sort((a, b) => b.wrong / b.asked - a.wrong / a.asked).slice(0, 3).filter((stat) => stat.wrong > 0);
  return (
    <figure className="heat">
      {/* One figure to a line. */}
      <figcaption>
        {name}
        <span className="muted digits">Answers: {asked}</span>
        <span className="muted digits">Success rate: {percent((asked - wrong) / asked)}</span>
        <span className="muted digits">Average answer time: {measured(average)}</span>
        <span className="muted digits">Target answer time: {duration(targetMs / 1000)}</span>
      </figcaption>
      <div className="heat-board" role="img" aria-label={`${name}: slow and missed squares`}>
        {order.map((square) => {
          const stat = stats[square]!;
          const weak = weakness(stat, targetMs);
          return (
            <span
              key={square}
              className={weak === undefined ? 'unasked' : undefined}
              style={weak === undefined ? undefined : { background: `color-mix(in srgb, var(--wrong) ${Math.round(weak * 100)}%, var(--raised))` }}
              title={stat.asked === 0 ? `${squareName(square)}: not asked` : `${squareName(square)}: ${stat.asked} asked, ${stat.wrong} missed, median ${measured(stat.ms)}`}
            />
          );
        })}
      </div>
      <p className="small digits">
        <span className="muted">Slowest: </span>
        {slowest.length === 0 ? 'none over the target' : slowest.map((stat) => `${squareName(stat.square)} (${measured(stat.ms)})`).join(', ')}
        <br />
        <span className="muted">Most missed: </span>
        {missed.length === 0 ? 'none' : missed.map((stat) => `${squareName(stat.square)} (${stat.wrong} of ${stat.asked})`).join(', ')}
      </p>
    </figure>
  );
}
