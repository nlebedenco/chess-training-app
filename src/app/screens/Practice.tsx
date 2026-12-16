// Practice: a tile per drill. A tile opens the drill's own screen, which holds
// its options (a count, a duration or no limit, the side, the collection or
// theme) and Continue; they give way to the drill, which waits for Start as it
// does in the routine. Set positions come only from those the routine has
// already shown. An ending is practiced on fresh positions made from its
// pieces, one after the other until it is stopped, each open to exploring.
// Nothing is recorded; a summary is shown at the end and then dropped.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { randomRoute } from '../../core/drills/knight.ts';
import { exampleOf, freshExtra } from '../../core/drills/ending.ts';
import { tableMaterial } from '../../core/drills/endingTables.ts';
import type { Route } from '../../core/drills/knight.ts';
import { SQUARE_DRILLS, squareWeights } from '../../core/drills/squares.ts';
import type { VisionRun as SquaresRun } from '../../core/drills/squares.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import { itemWeights, reachPieces, runKey, targetSeconds } from '../../core/drills/vision.ts';
import type { VisionRun } from '../../core/drills/vision.ts';
import { askedStep, hasPassed, median } from '../../core/state/state.ts';
import { PracticeQueue, practiceTiles, recordedPosition } from '../../core/training/practice.ts';
import type { PracticeItem, PracticeSource, PracticeTile, TileGroup } from '../../core/training/practice.ts';
import { calcMoves, isMaterial } from '../../core/training/queues.ts';
import type { Training, VisionFields } from '../../core/training/training.ts';
import { BlockClock } from '../blocks/clock.ts';
import type { EndedBy } from '../blocks/clock.ts';
import { BackArrow } from '../BackArrow.tsx';
import { BlockHead, BlockWait, countText, useRunner } from '../blocks/runner.tsx';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import { drillDone } from '../feedback.ts';
import type { Next } from '../blocks/runner.tsx';
import { CALC_RESULTS } from '../drills/calcText.ts';
import { CalcDrill } from '../drills/CalcDrill.tsx';
import { EndingPractice } from '../drills/EndingPractice.tsx';
import { ItemRun } from '../drills/ItemRun.tsx';
import { KnightDrill } from '../drills/KnightDrill.tsx';
import { LineDrill } from '../drills/LineDrill.tsx';
import { SquareRun } from '../drills/SquareRun.tsx';
import type { HeadNote, RunHead } from '../drills/shared.tsx';
import { Stage, clockText, seconds as secondsText, useTick } from '../drills/shared.tsx';
import { engine } from '../engine/stockfish.ts';
import { keepScreenOn, setSessionOpen } from '../session/sitting.ts';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';
import { useTraining } from '../TrainingContext.tsx';
import { withUnit } from '../units.ts';

/** What a practice run is limited by. */
type Limit = { by: 'minutes'; value: number } | { by: 'count'; value: number } | { by: 'none' };

export interface Choice {
  tile: PracticeTile;
  /** For a Vision drill: the drill from the side chosen. */
  run?: VisionRun;
  limit: Limit;
  /** For an ending: the seconds of thinking the first try at each position may take; none when left out. */
  positionSeconds?: number;
  /** The sources to draw from: all of the tile's, or the one chosen. */
  sources: PracticeSource[];
  /** One position of the record, in place of the sources: the run is that position and no other. */
  only?: { item: string; set: string; form: string };
}

/** What is shown when a practice run is over. It lives on this screen only. */
export interface Summary {
  choice: Choice;
  by: EndedBy;
  seconds: number;
  /** Each outcome with how often it came, in the order they are named. */
  results: [name: string, count: number][];
  /** The answer times in milliseconds. */
  times: number[];
  note?: string;
}

const GROUPS: TileGroup[] = ['Vision', 'Patterns', 'Calculation', 'Endings'];
/** The minutes offered: few for a square drill and for one position of an ending, more for a run of positions. */
const MINUTES = { short: [1, 2, 5, 10], knight: [5, 10, 15], long: [5, 10, 15, 30] };
const COUNTS = [5, 10, 20, 30];

/** The limit chosen on a drill's screen: its kind, and the minutes and the number that go with two of them. */
interface Limits {
  by: Limit['by'];
  minutes: number;
  count: number;
}
/** The limit a drill opens with. An ending's is that of each position. */
function openingLimits(tile: PracticeTile): Limits {
  if (tile.kind === 'knight' || tile.runs?.[0]?.drill === 'colors') return { by: 'minutes', minutes: 5, count: 10 };
  if (tile.kind === 'vision' || tile.ending) return { by: 'minutes', minutes: 2, count: 10 };
  return { by: 'count', minutes: 10, count: 10 };
}
/** Worth saying about how a run ended: only what the choice of limit does not already tell. */
const ENDED: Record<string, string> = {
  empty: 'Every position the routine has shown you from this choice came once.',
};
/** The Vision runs that are answered on a board. */
const BOARD_RUNS = ['find', 'name', 'diagonals', 'ranks'];

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
const isSquares = (run: VisionRun): run is SquaresRun => (SQUARE_DRILLS as readonly string[]).includes(run.drill);

export function Practice() {
  const { state } = useStore();
  const { training, tablebase } = useTraining();
  if (!state) return null;
  if (!state.config || !training) {
    return (
      <div className="page">
        <header className="page-head">
          <h1>Practice</h1>
          <SyncStatus />
        </header>
        {state.config ? <Throbber label="Reading the record" /> : <p className="muted">The data store has not been read yet, or its config has errors: see the Sets screen.</p>}
      </div>
    );
  }
  return <Chooser training={training} tablebase={tablebase} />;
}

function Chooser({ training, tablebase }: { training: Training; tablebase: Tablebase }) {
  const routine = training.config!.routine;
  const { revision } = training;
  const tiles = useMemo(() => practiceTiles(training.standing, routine), [training, revision, routine]);
  const [picked, setPicked] = useState<string>();
  /** The limits changed, by the key of their drill: each drill keeps its own. */
  const [limits, setLimits] = useState<Record<string, Limits>>({});
  const [source, setSource] = useState('');
  const [side, setSide] = useState<'white' | 'black'>('white');
  /** The run chosen with Continue. It has a key once Start is tapped, and waits for that until then. */
  const [running, setRunning] = useState<{ choice: Choice; key?: number }>();
  const [summary, setSummary] = useState<Summary>();

  if (running && running.key === undefined) {
    return <WaitingRun training={training} choice={running.choice} onStart={() => setRunning({ choice: running.choice, key: Date.now() })} onBack={() => setRunning(undefined)} />;
  }
  if (running) {
    return (
      <PracticeRun
        key={running.key}
        training={training}
        tablebase={tablebase}
        choice={running.choice}
        onEnd={(result) => {
          setRunning(undefined);
          setSummary(result);
        }}
      />
    );
  }

  const tile = tiles.find((item) => item.key === picked);
  if (!tile) {
    return (
      <div className="page">
        <header className="page-head">
          <h1>Practice</h1>
          <SyncStatus />
        </header>
        <p className="muted">Choose a drill for free practice. Results are not recorded and will not affect the training routine.</p>
        {GROUPS.map((group) => {
          const mine = tiles.filter((item) => item.group === group);
          if (mine.length === 0) return null;
          return (
            <section key={group} className="tile-group">
              <h2>{group}</h2>
              <div className="tiles">
                {mine.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    className="tile"
                    disabled={!item.available}
                    onClick={() => {
                      setPicked(item.key);
                      setSource('');
                      setSummary(undefined);
                    }}
                  >
                    <span>{item.name}</span>
                    {item.kind !== 'vision' && item.kind !== 'knight' && !item.ending && (
                      <small>{item.available ? plural(item.sources.reduce((sum, entry) => sum + entry.ids.length, 0), 'position') : 'none played yet'}</small>
                    )}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    );
  }

  // The drill's own screen: its options and Continue, which give way to the drill, and the last run's result.
  const isVision = tile.kind === 'vision';
  const isEnding = tile.ending !== undefined;
  const minuteChoices = isVision || isEnding ? MINUTES.short : tile.kind === 'knight' ? MINUTES.knight : MINUTES.long;
  // A Vision run has no count: its answers take a second or two each. Neither has an ending.
  const counted = !isVision && !isEnding;
  const own = limits[tile.key] ?? openingLimits(tile);
  const { by, minutes, count } = own;
  const change = (part: Partial<Limits>) => setLimits((all) => ({ ...all, [tile.key]: { ...own, ...part } }));
  const timeName = isEnding ? 'Time for each position' : 'Time';
  // An ending has no limit on the run: one position follows the other until it is stopped.
  const limit: Limit = isEnding || by === 'none' ? { by: 'none' } : by === 'minutes' ? { by: 'minutes', value: minutes } : { by: 'count', value: count };
  const sources = tile.sources.find((item) => item.key === source) ? tile.sources.filter((item) => item.key === source) : tile.sources;
  const positions = sources.reduce((sum, item) => sum + item.ids.length, 0);
  const sided = (tile.runs?.length ?? 0) > 1;
  const run = tile.runs?.find((item) => item.side === side) ?? tile.runs?.[0];
  const choice: Choice = { tile, limit, sources, ...(run ? { run } : {}), ...(isEnding && by === 'minutes' ? { positionSeconds: minutes * 60 } : {}) };
  const radio = (chosen: boolean, pick: () => void, label: string) => (
    <button type="button" key={label} role="radio" aria-checked={chosen} className={chosen ? 'chosen' : 'quiet'} onClick={pick}>
      {label}
    </button>
  );

  const head = (
    <section className="panel block-head">
      <BackArrow
        label="Back to Practice"
        onBack={() => {
          setPicked(undefined);
          setSummary(undefined);
        }}
      />
      <div>
        <h2>{tile.name}</h2>
      </div>
    </section>
  );

  const answers = summary ? summary.results.reduce((sum, [, n]) => sum + n, 0) : 0;
  const said = summary ? [ENDED[summary.by], summary.note].filter((part) => part !== undefined).join(' ') : '';
  const result = summary && (
    <section className="panel">
      <h2>Last run</h2>
      <p className="prompt">
        {plural(answers, 'answer')} in {clockText(summary.seconds)}
      </p>
      {said !== '' && <p className="muted">{said}</p>}
      {answers > 0 && (
        <dl className="facts">
          {summary.results.map(([name, n]) => (
            <FactRow key={name} name={name} tone={summary.choice.tile.ending ? ENDING_TONES[name] : undefined} value={`${n} · ${Math.round((n / answers) * 100)}%`} />
          ))}
          {summary.times.length > 0 && <FactRow apart name="Median time" value={secondsText(median(summary.times))} />}
        </dl>
      )}
    </section>
  );

  const options = (
    <section className="panel">
      {tile.sources.length > 1 && (
        <label className="option">
          <span>{tile.kind === 'tactics' ? 'Theme' : 'Collection'}</span>
          <select value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="">All ({tile.sources.reduce((sum, entry) => sum + entry.ids.length, 0)})</option>
            {tile.sources.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.name} ({entry.ids.length})
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="option-group">
        <span>Limit</span>
        <div className="choices" role="radiogroup" aria-label="Limit">
          {counted && radio(by === 'count', () => change({ by: 'count' }), 'Positions')}
          {radio(by === 'minutes', () => change({ by: 'minutes' }), 'Time')}
          {radio(by === 'none', () => change({ by: 'none' }), 'None')}
        </div>
      </div>
      {by === 'minutes' && (
        <div className="option-group">
          <span>{timeName}</span>
          <div className="choices" role="radiogroup" aria-label={timeName}>
            {minuteChoices.map((value) => radio(value === minutes, () => change({ minutes: value }), withUnit(value, 'min')))}
          </div>
        </div>
      )}
      {by === 'count' && (
        <div className="option-group">
          <span>Positions</span>
          <div className="choices" role="radiogroup" aria-label="Positions">
            {COUNTS.map((value) => radio(value === count, () => change({ count: value }), String(value)))}
          </div>
        </div>
      )}
      {sided && (
        <div className="option-group">
          <span>Side</span>
          <div className="choices" role="radiogroup" aria-label="Side">
            {radio(side === 'white', () => setSide('white'), 'White')}
            {radio(side === 'black', () => setSide('black'), 'Black')}
          </div>
        </div>
      )}
      {tile.kind !== 'vision' && tile.kind !== 'knight' && !tile.ending && <p className="muted small">{plural(positions, 'position')} to draw from, in mixed order, each once.</p>}
    </section>
  );

  /** Continue stands where Start comes after it: at the bottom of a phone's screen, as wide as the drill. */
  const onward = (
    <div className="actions drill-start">
      <button type="button" autoFocus onClick={() => setRunning({ choice })}>
        Continue
      </button>
    </div>
  );

  // A drill with a board keeps its place on the screen: on a wide screen the board is there before the drill starts.
  const boarded = tile.kind === 'vision' ? BOARD_RUNS.includes(run!.drill) : true;
  const bare = tile.kind === 'vision' || tile.kind === 'knight';
  return (
    <Stage result board={boarded ? <Board fen={EMPTY_BOARD} orientation={sided ? side : 'white'} coordinates={!bare} /> : undefined} head={head}>
      {options}
      {result}
      {onward}
    </Stage>
  );
}

/** A row of the summary; `apart` leaves a blank line above it, and `tone` colors its name. */
function FactRow({ name, value, apart = false, tone }: { name: string; value: string; apart?: boolean; tone?: string | undefined }) {
  return (
    <>
      <dt className={[apart ? 'apart' : '', tone ?? ''].join(' ').trim() || undefined}>{name}</dt>
      <dd className={apart ? 'digits apart' : 'digits'}>{value}</dd>
    </>
  );
}

interface RunProps {
  training: Training;
  tablebase: Tablebase;
  choice: Choice;
  onEnd: (summary: Summary) => void;
}

/** Counts what happens in a run; nothing of it leaves the screen. */
class Tally {
  private readonly counts = new Map<string, number>();
  readonly times: number[] = [];

  constructor(names: readonly string[]) {
    for (const name of names) this.counts.set(name, 0);
  }

  add(name: string, ms?: number): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    if (ms !== undefined) this.times.push(ms);
  }

  get answers(): number {
    return [...this.counts.values()].reduce((sum, count) => sum + count, 0);
  }

  results(): [string, number][] {
    return [...this.counts];
  }
}

/**
 * A run that waits for Start, off the clock: drawn as the drill will be, as in the routine, so that nothing moves
 * when Start is tapped. The way back leads to the options.
 */
function WaitingRun({ training, choice, onStart, onBack }: { training: Training; choice: Choice; onStart: () => void; onBack: () => void }) {
  const { tile, limit } = choice;
  // A clock that stands still: the line above shows what the run has.
  const clock = useMemo(() => new BlockClock(limitSeconds(limit)), [limit]);
  if (tile.kind === 'vision') return <VisionPractice training={training} choice={choice} waiting={{ onStart, onBack }} onEnd={onBack} />;
  // The line is the one the drill begins with: Knight routes shows no count, and an ending the time of its position.
  const count = tile.kind === 'knight' || tile.ending ? undefined : limit.by === 'count' ? `0/${limit.value}` : '0 done';
  return (
    <Stage
      board={<Board fen={EMPTY_BOARD} orientation="white" coordinates={tile.kind !== 'knight'} />}
      head={<BlockHead title={tile.name} clock={clock} count={count} time={tile.ending ? clockText(choice.positionSeconds ?? 0) : undefined} back={<BackArrow label="Back to the options" onBack={onBack} />} />}
      prompt={<p className="asked square-name" />}
    >
      <div className="actions drill-start">
        <button type="button" onClick={onStart} autoFocus>
          Start
        </button>
      </div>
    </Stage>
  );
}

/** A practice run: the drill's own component, with the answers counted here instead of recorded. */
export function PracticeRun({ training, tablebase, choice, onEnd }: RunProps) {
  // While a drill runs, the navigation gives way on a phone, the screen stays on, and the app does not update itself.
  useEffect(() => {
    setSessionOpen(true);
    const release = keepScreenOn();
    return () => {
      release();
      setSessionOpen(false);
    };
  }, []);
  const { tile } = choice;
  if (tile.kind === 'vision') return <VisionPractice training={training} choice={choice} onEnd={onEnd} />;
  if (tile.kind === 'knight') return <KnightPractice training={training} choice={choice} onEnd={onEnd} />;
  return <PositionPractice training={training} tablebase={tablebase} choice={choice} onEnd={onEnd} />;
}

/** The seconds a run may take; none when it is limited by a number, or not at all. */
const limitSeconds = (limit: Limit): number | undefined => (limit.by === 'minutes' ? limit.value * 60 : undefined);

/** The way out of a run: it stops the run and goes back to the drill's own screen, which shows what was done. */
function StopArrow({ onStop }: { onStop: () => void }) {
  return <BackArrow label="Stop" onBack={onStop} />;
}

function VisionPractice({ training, choice, waiting, onEnd }: Omit<RunProps, 'tablebase'> & { /** Given while the run waits for Start. */ waiting?: { onStart: () => void; onBack: () => void } }) {
  const routine = training.config!.routine;
  const run = choice.run!;
  // Without a limit the run goes on until it is stopped.
  const total = limitSeconds(choice.limit);
  const clock = useMemo(() => new BlockClock(total), [total]);
  const tally = useRef(new Tally(['Right', 'Wrong']));
  const held = waiting !== undefined;
  useEffect(() => {
    if (held) return;
    clock.start();
    return () => clock.stop();
  }, [clock, held]);

  const end = (by: EndedBy) => {
    clock.stop();
    onEnd({ choice, by, seconds: clock.usedSeconds(), results: tally.current.results(), times: tally.current.times });
  };
  const count = (answer: VisionFields) => tally.current.add(answer.ok === '1' ? 'Right' : 'Wrong', Number(answer.ms));
  /**
   * The line above a run: its name with the side, and the time. It has no Next: a run's Next
   * comes only when the run is over, and would lead where the back arrow leads.
   */
  const runHead = ({ title, time }: RunHead) => (
    <section className="panel block-head">
      {waiting ? <BackArrow label="Back to the options" onBack={waiting.onBack} /> : <StopArrow onStop={() => end('stopped')} />}
      <div>
        <h2>{title}</h2>
        <p className="muted small digits">{time}</p>
      </div>
    </section>
  );
  const targetMs = targetSeconds(run.drill, routine, askedStep(training.state, runKey(run), routine)) * 1000;
  // The weak items come more often, as in the routine's later runs of a day.
  if (isSquares(run)) {
    return <SquareRun run={run} seconds={total} number={1} gate={false} weights={squareWeights(training.vision, run, targetMs)} random={training.random} head={runHead} onAnswer={count} onDone={() => end('time')} preview={waiting} />;
  }
  return (
    <ItemRun
      run={run}
      seconds={total}
      number={1}
      gate={false}
      weights={itemWeights(training.vision, run, targetMs)}
      minDiagonal={routine.vision.lines.min_diagonal_squares}
      pieces={reachPieces(training.state, routine)}
      minJumps={hasPassed(training.state, 'knight', routine) ? routine.knight.min_jumps_after_gate : 1}
      random={training.random}
      head={runHead}
      onAnswer={count}
      onDone={() => end('time')}
      preview={waiting}
    />
  );
}

/** The time a run has left, counting down by itself. */
function Countdown({ clock }: { clock: BlockClock }) {
  useTick(500);
  const left = clock.left();
  return <>{left > 0 ? clockText(left) : 'time is up'}</>;
}

function KnightPractice({ training, choice, onEnd }: Omit<RunProps, 'tablebase'>) {
  const routine = training.config!.routine;
  const { limit } = choice;
  const clock = useMemo(() => new BlockClock(limitSeconds(limit)), [limit]);
  const tally = useRef(new Tally(['Shortest', 'Missed']));
  const end = (by: EndedBy) => {
    if (by !== 'stopped') drillDone();
    onEnd({ choice, by, seconds: clock.usedSeconds(), results: tally.current.results(), times: tally.current.times });
  };

  const next = async (): Promise<Next<Route>> => {
    if (clock.expired()) return { end: 'time' };
    if (limit.by === 'count' && tally.current.answers >= limit.value) return { end: 'count' };
    return { item: randomRoute(training.random, hasPassed(training.state, 'knight', routine) ? routine.knight.min_jumps_after_gate : 1) };
  };
  const runner = useRunner<Route>({ clock, paused: false, next, onEnd: end });
  // The routes done are not shown: they only take the eye off the board. A run limited by time shows its countdown.
  const head = () => (
    <section className="panel block-head">
      <StopArrow onStop={() => end('stopped')} />
      <div>
        <h2>Knight routes</h2>
        <p className="muted small digits">
          {limit.by === 'minutes' && <Countdown clock={clock} />}
        </p>
      </div>
    </section>
  );
  if (!runner.current) return <BlockWait head={head()}><Throbber label="Getting the next position" /></BlockWait>;
  const { key } = runner.current;
  return (
    <KnightDrill
      key={key}
      route={runner.current.item}
      head={head}
      onAnswer={(given) => {
        runner.answered();
        tally.current.add(given.ok ? 'Shortest' : 'Missed', given.ms);
      }}
      // A position opened alone stays on screen with its answer: the arrow is the way back.
      onNext={choice.only ? () => undefined : runner.advance}
    />
  );
}

type Shown = PracticeItem;

const OUTCOMES: Record<string, string[]> = {
  mates1: ['Right', 'Wrong'],
  tactics: ['Right', 'Wrong'],
  calc: [CALC_RESULTS.calculated, CALC_RESULTS.found, CALC_RESULTS.missed],
  endings: ['Good', 'Fair', 'Slow', 'Failed'],
};
/** The color of each result of an ending, as a class: green, yellow, orange, red. */
const ENDING_TONES: Record<string, string> = { Good: 'result-good', Fair: 'result-fair', Slow: 'result-slow', Failed: 'result-failed' };
const NAMES: Record<string, string> = {
  right: 'Right',
  wrong: 'Wrong',
  calculated: CALC_RESULTS.calculated,
  found: CALC_RESULTS.found,
  missed: CALC_RESULTS.missed,
  // An ending's results.
  easy: 'Good',
  good: 'Fair',
  slower: 'Slow',
  failed: 'Failed',
};

function PositionPractice({ training, tablebase, choice, onEnd }: RunProps) {
  const routine = training.config!.routine;
  const { tile, limit } = choice;
  const clock = useMemo(() => new BlockClock(limitSeconds(limit)), [limit]);
  const tally = useRef(new Tally(OUTCOMES[tile.kind] ?? []));
  const [, counted] = useState(0);
  const queue = useRef<PracticeQueue | undefined>(undefined);
  const note = useRef<string | undefined>(undefined);
  // An ending the device has no table for is played against the Lichess tablebase, which needs a connection.
  const isEnding = tile.kind === 'endings';
  const [offline, setOffline] = useState(() => tile.ending !== undefined && !navigator.onLine && tableMaterial(exampleOf(tile.ending.letters, 'white')) === undefined);
  const given = useRef(false);
  /** The number of the position on screen: the line above counts from 1, as in the routine, and changes with the position. */
  const at = useRef<number | undefined>(undefined);
  // The end of a run is signaled once: where its last position is done with, or else as it ends. A position opened alone is no run.
  const signaled = useRef(choice.only !== undefined);
  const complete = () => {
    if (!signaled.current) drillDone();
    signaled.current = true;
  };
  const end = (by: EndedBy) => {
    if (by !== 'stopped') complete();
    onEnd({ choice, by, seconds: clock.usedSeconds(), results: tally.current.results(), times: tally.current.times, ...(note.current === undefined ? {} : { note: note.current }) });
  };

  const next = async (): Promise<Next<Shown>> => {
    if (clock.expired()) return { end: 'time' };
    if (limit.by === 'count' && tally.current.answers >= limit.value) return { end: 'count' };
    if (choice.only) {
      // The one position asked for, as the record has it.
      if (given.current) return { end: 'count' };
      given.current = true;
      const item = await recordedPosition(training, choice.only);
      if (!item) {
        note.current = 'This position is no longer in the data store, or its set file could not be fetched.';
        return { end: 'empty' };
      }
      if (item.type === 'position' && isMaterial(item.item.set)) {
        try {
          await engine().start();
        } catch (error) {
          note.current = `This position needs the engine: ${error instanceof Error ? error.message : 'it could not be started'}.`;
          return { end: 'empty' };
        }
      }
      return { item };
    }
    if (tile.ending) {
      // A fresh position each time, made as the routine makes its extras: there is no end to them.
      const { name, letters } = tile.ending;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const extra = await freshExtra(exampleOf(letters, training.random() < 0.5 ? 'white' : 'black'), routine.endings, tablebase, training.random);
          if (extra) return { item: { type: 'ending', item: { id: extra.fen, set: `endings/${name}`, kind: 'extra', form: '', fen: extra.fen } } };
        }
        note.current = 'No further position could be made.';
      } catch (error) {
        note.current = `No further position could be made: ${error instanceof Error ? error.message : 'the tablebase could not be asked'}`;
      }
      return { end: 'stopped' };
    }
    queue.current ??= new PracticeQueue(training, choice.sources);
    for (;;) {
      const item = await queue.current.next();
      if (!item) return { end: 'empty' };
      if (tile.kind === 'calc' && isMaterial(item.set)) {
        // A win of material is judged by the engine; without it these positions cannot be practiced.
        try {
          await engine().start();
        } catch (error) {
          note.current = `The win-material positions were left out: ${error instanceof Error ? error.message : 'the engine could not be started'}.`;
          continue;
        }
      }
      at.current = tally.current.answers + 1;
      return { item: { type: 'position', item } };
    }
  };
  const runner = useRunner<Shown>({ clock, paused: offline, next, onEnd: end });

  const count = (result: string, ms: number) => {
    runner.answered();
    // A position given up is a failure like any other.
    tally.current.add(result === 'unknown' ? 'Wrong' : (NAMES[result] ?? result), ms);
    // The count in the head is drawn here, so an answer has to draw it again.
    counted((n) => n + 1);
  };
  const done = tally.current.answers;
  /** Whether the run has had its last position: its time is up, or its number is reached. */
  const isOver = () => clock.expired() || (limit.by === 'count' && tally.current.answers >= limit.value);
  /** Nothing is left to play or to show in the position on screen: where it is the last one, the run is complete. */
  const positionDone = () => {
    if (isOver()) complete();
  };
  // An ending's clock is the position's own, and its positions are counted in the summary only.
  const positionHead = (time: string, controls?: ReactNode, note?: HeadNote) => (
    <section className="panel block-head">
      <StopArrow onStop={() => end('stopped')} />
      <div className="block-title">
        <h2>{tile.name}</h2>
        <p className="muted small digits">
          {time}
          {note && (
            <>
              {time && ' · '}
              <span className={note.tone}>{note.text}</span>
            </>
          )}
        </p>
      </div>
      {/* A position practiced alone has no next one: the arrow is the way back. */}
      {controls && !choice.only && <div className="block-controls">{controls}</div>}
    </section>
  );
  // Once the last position has its answer, Next would only end the run, which the back arrow does: it is left out.
  const over = isOver();
  /** The line above a set position, with Next at its right end once the position has its answer. */
  const blockHead = (next?: ReactNode, note?: HeadNote) => (
    <BlockHead
      title={tile.name}
      clock={clock}
      note={note}
      count={choice.only ? undefined : limit.by === 'count' ? countText(at.current ?? done + 1, limit.value) : `${done} done`}
      back={<StopArrow onStop={() => end('stopped')} />}
      next={over ? undefined : next}
    />
  );
  const head = isEnding ? positionHead(clockText(choice.positionSeconds ?? 0)) : blockHead();

  if (offline) {
    return (
      <BlockWait head={head}>
        <p>This ending needs an internet connection.</p>
        <div className="actions">
          <button type="button" onClick={() => setOffline(!navigator.onLine)}>
            Try again
          </button>
        </div>
      </BlockWait>
    );
  }
  if (!runner.current) return <BlockWait head={head}><Throbber label="Getting the positions" /></BlockWait>;
  const shown = runner.current.item;
  if (shown.type === 'ending') {
    return <EndingPractice key={runner.current.key} fen={shown.item.fen} tablebase={tablebase} rules={routine.endings} limitSeconds={choice.positionSeconds} head={positionHead} onResult={count} onNext={runner.advance} />;
  }
  const { item } = shown;
  if (tile.kind === 'calc') {
    const moves = calcMoves(item.set);
    const { engine: budget } = routine.calc.win_material;
    return (
      <CalcDrill
        key={runner.current.key}
        item={item}
        moves={moves}
        material={isMaterial(item.set) ? { engine: engine(), seconds: budget.seconds_per_reply, minPawns: budget.min_advantage_pawns } : undefined}
        head={blockHead}
        onAnswer={(given) => count(given.result, given.ms)}
        onNext={runner.advance}
        onSolved={() => clock.stop()}
        onDone={positionDone}
      />
    );
  }
  return (
    <LineDrill
      key={runner.current.key}
      item={item}
      head={blockHead}
      onAnswer={(given) => {
        count(given.answer, given.ms);
        return undefined;
      }}
      onSolved={() => clock.stop()}
      onDone={positionDone}
      // A position opened alone stays on screen with its answer: the arrow is the way back.
      onNext={choice.only ? () => undefined : runner.advance}
    />
  );
}
