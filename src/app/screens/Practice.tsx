// Practice: a tile per drill, a duration or a count, and for positions the
// collection or theme. Positions come only from those the routine has already
// shown; nothing is recorded; a summary is shown at the end and then dropped.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { randomRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { SQUARE_DRILLS, squareWeights } from '../../core/drills/squares.ts';
import type { VisionRun as SquaresRun } from '../../core/drills/squares.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import { itemWeights, reachPieces, targetSeconds } from '../../core/drills/vision.ts';
import type { VisionRun } from '../../core/drills/vision.ts';
import { hasPassed, median } from '../../core/state/state.ts';
import { PracticeQueue, practiceTiles } from '../../core/training/practice.ts';
import type { PracticeSource, PracticeTile, TileGroup } from '../../core/training/practice.ts';
import { calcMoves, isMaterial } from '../../core/training/queues.ts';
import type { EndingItem, PositionItem } from '../../core/training/queues.ts';
import type { Training, VisionFields } from '../../core/training/training.ts';
import { BlockClock } from '../blocks/clock.ts';
import type { EndedBy } from '../blocks/clock.ts';
import { BlockHead, BlockWait, useRunner } from '../blocks/runner.tsx';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import type { Next } from '../blocks/runner.tsx';
import { CalcDrill } from '../drills/CalcDrill.tsx';
import { EndingDrill } from '../drills/EndingDrill.tsx';
import { ItemRun } from '../drills/ItemRun.tsx';
import { KnightDrill } from '../drills/KnightDrill.tsx';
import { LineDrill } from '../drills/LineDrill.tsx';
import { SquareRun } from '../drills/SquareRun.tsx';
import { Stage, clockText, seconds as secondsText } from '../drills/shared.tsx';
import { engine } from '../engine/stockfish.ts';
import { keepScreenOn, setSessionOpen } from '../session/sitting.ts';
import { useStore } from '../store/StoreContext.tsx';
import { useTraining } from '../TrainingContext.tsx';

/** What a practice run is limited by. */
type Limit = { by: 'minutes'; value: number } | { by: 'count'; value: number } | { by: 'none' };

interface Choice {
  tile: PracticeTile;
  limit: Limit;
  /** The sources to draw from: all of the tile's, or the one chosen. */
  sources: PracticeSource[];
}

/** What is shown when a practice run is over. It lives on this screen only. */
interface Summary {
  choice: Choice;
  by: EndedBy;
  seconds: number;
  /** Each outcome with how often it came, in the order they are named. */
  results: [name: string, count: number][];
  /** The answer times in milliseconds. */
  times: number[];
  note?: string;
}

const GROUPS: TileGroup[] = ['Vision', 'Knight routes', 'Patterns', 'Calculation', 'Endings'];
const MINUTES = { vision: [1, 2, 5, 10], other: [5, 10, 15, 30] };
const COUNTS = [5, 10, 20, 30];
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
        <h1>Practice</h1>
        <p className="muted">{state.config ? 'Reading the record…' : 'The data store has not been read yet, or its config has errors: see the Sets screen.'}</p>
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
  const [by, setBy] = useState<Limit['by']>('minutes');
  const [minutes, setMinutes] = useState<number>();
  const [count, setCount] = useState(COUNTS[1]!);
  const [source, setSource] = useState('');
  const [running, setRunning] = useState<{ choice: Choice; key: number }>();
  const [summary, setSummary] = useState<Summary>();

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

  const start = (choice: Choice) => {
    setSummary(undefined);
    setRunning({ choice, key: Date.now() });
  };

  if (summary) {
    const answers = summary.results.reduce((sum, [, n]) => sum + n, 0);
    const { tile: done } = summary.choice;
    const said = [ENDED[summary.by], summary.note].filter((part) => part !== undefined).join(' ');
    const result = (
        <section className="panel">
          <h2>{done.name}</h2>
          <p className="prompt">
            {plural(answers, 'answer')} in {clockText(summary.seconds)}
          </p>
          {said !== '' && <p className="muted">{said}</p>}
          {answers > 0 && (
            <dl className="facts">
              {summary.results.map(([name, n]) => (
                <FactRow key={name} name={name} value={`${n}${answers > 0 ? ` · ${Math.round((n / answers) * 100)}%` : ''}`} />
              ))}
              {summary.times.length > 0 && <FactRow name="Median time" value={secondsText(median(summary.times))} />}
            </dl>
          )}
          <div className="actions">
            <button type="button" onClick={() => start(summary.choice)}>
              Again
            </button>
            <button type="button" className="quiet" onClick={() => setSummary(undefined)}>
              Done
            </button>
          </div>
        </section>
    );
    // A drill with a board keeps its screen: the result takes the place of the prompt, beside the board.
    const boarded = done.kind === 'vision' ? BOARD_RUNS.includes(done.run!.drill) : true;
    if (boarded) {
      const bare = done.kind === 'vision' || done.kind === 'knight';
      return (
        <Stage result board={<Board fen={EMPTY_BOARD} orientation={done.run?.side === 'black' ? 'black' : 'white'} coordinates={!bare} />} head={<h1 className="stage-title">Practice</h1>}>
          {result}
        </Stage>
      );
    }
    return (
      <div className="page">
        <h1>Practice</h1>
        {result}
      </div>
    );
  }

  const tile = tiles.find((item) => item.key === picked);
  const isVision = tile?.kind === 'vision';
  const minuteChoices = isVision ? MINUTES.vision : MINUTES.other;
  const chosenMinutes = minutes !== undefined && minuteChoices.includes(minutes) ? minutes : isVision ? routine.vision.run_minutes.quick : minuteChoices[1]!;
  // A timed Vision run has no count: its answers take a second or two each.
  const limit: Limit = by === 'none' ? { by: 'none' } : isVision || by === 'minutes' ? { by: 'minutes', value: chosenMinutes } : { by: 'count', value: count };
  const sources = tile ? (tile.sources.find((item) => item.key === source) ? tile.sources.filter((item) => item.key === source) : tile.sources) : [];
  const positions = sources.reduce((sum, item) => sum + item.ids.length, 0);

  return (
    <div className="page">
      <h1>Practice</h1>
      <p className="muted">Extra work on any drill, with the positions the routine has already shown you. Nothing is recorded, and review dates do not move.</p>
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
                  className={`tile${item.key === picked ? ' chosen' : ''}`}
                  aria-pressed={item.key === picked}
                  disabled={!item.available}
                  onClick={() => {
                    setPicked(item.key === picked ? undefined : item.key);
                    setSource('');
                  }}
                >
                  <span>{item.name}</span>
                  {item.kind !== 'vision' && item.kind !== 'knight' && (
                    <small>{item.available ? plural(item.sources.reduce((sum, entry) => sum + entry.ids.length, 0), 'position') : 'nothing shown yet'}</small>
                  )}
                </button>
              ))}
            </div>
            {tile && tile.group === group && (
              <div className="panel tile-options">
                <h2>{tile.name}</h2>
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
                {!isVision && (
                  <div className="choices" role="radiogroup" aria-label="Limit">
                    <button type="button" role="radio" aria-checked={by === 'minutes'} className={by === 'minutes' ? 'chosen' : 'quiet'} onClick={() => setBy('minutes')}>
                      By time
                    </button>
                    <button type="button" role="radio" aria-checked={by === 'count'} className={by === 'count' ? 'chosen' : 'quiet'} onClick={() => setBy('count')}>
                      By number
                    </button>
                    <button type="button" role="radio" aria-checked={by === 'none'} className={by === 'none' ? 'chosen' : 'quiet'} onClick={() => setBy('none')}>
                      No limit
                    </button>
                  </div>
                )}
                {isVision || limit.by === 'minutes' ? (
                  <div className="choices" role="radiogroup" aria-label="Minutes">
                    {minuteChoices.map((value) => {
                      const chosen = limit.by === 'minutes' && value === chosenMinutes;
                      return (
                        <button
                          type="button"
                          key={value}
                          role="radio"
                          aria-checked={chosen}
                          className={chosen ? 'chosen' : 'quiet'}
                          onClick={() => {
                            setMinutes(value);
                            if (by === 'none') setBy('minutes');
                          }}
                        >
                          {value} min
                        </button>
                      );
                    })}
                    {isVision && (
                      <button type="button" role="radio" aria-checked={by === 'none'} className={by === 'none' ? 'chosen' : 'quiet'} onClick={() => setBy('none')}>
                        No limit
                      </button>
                    )}
                  </div>
                ) : limit.by === 'none' ? null : (
                  <div className="choices" role="radiogroup" aria-label={tile.kind === 'knight' ? 'Routes' : 'Positions'}>
                    {COUNTS.map((value) => (
                      <button type="button" key={value} role="radio" aria-checked={value === count} className={value === count ? 'chosen' : 'quiet'} onClick={() => setCount(value)}>
                        {value}
                      </button>
                    ))}
                  </div>
                )}
                {tile.kind !== 'vision' && tile.kind !== 'knight' && <p className="muted small">{plural(positions, 'position')} to draw from, in mixed order, each once.</p>}
                {tile.kind === 'endings' && <p className="muted small">Endings are played against the tablebase, which needs a connection.</p>}
                <div className="actions">
                  <button type="button" onClick={() => start({ tile, limit, sources })}>
                    Start
                  </button>
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function FactRow({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt>{name}</dt>
      <dd className="digits">{value}</dd>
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

/** A practice run: the drill's own component, with the answers counted here instead of recorded. */
function PracticeRun({ training, tablebase, choice, onEnd }: RunProps) {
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

function StopButton({ onStop }: { onStop: () => void }) {
  return (
    <button type="button" className="quiet" onClick={onStop}>
      Stop
    </button>
  );
}

function VisionPractice({ training, choice, onEnd }: Omit<RunProps, 'tablebase'>) {
  const routine = training.config!.routine;
  const run = choice.tile.run!;
  // Without a limit the run goes on until it is stopped.
  const total = limitSeconds(choice.limit);
  const clock = useMemo(() => new BlockClock(total), [total]);
  const tally = useRef(new Tally(['Right', 'Wrong']));
  useEffect(() => {
    clock.start();
    return () => clock.stop();
  }, [clock]);

  const end = (by: EndedBy) => {
    clock.stop();
    onEnd({ choice, by, seconds: clock.usedSeconds(), results: tally.current.results(), times: tally.current.times });
  };
  const count = (answer: VisionFields) => tally.current.add(answer.ok === '1' ? 'Right' : 'Wrong', Number(answer.ms));
  const head = (
    <section className="panel block-head">
      <div>
        <h2>Practice</h2>
        <p className="muted small">Not recorded</p>
      </div>
      <div className="block-controls">
        <StopButton onStop={() => end('stopped')} />
      </div>
    </section>
  );
  const targetMs = targetSeconds(run.drill, routine) * 1000;
  // The weak items come more often, as in the routine's later runs of a day.
  if (isSquares(run)) {
    return <SquareRun run={run} seconds={total} number={1} gate={false} weights={squareWeights(training.vision, run, targetMs)} random={training.random} head={head} onAnswer={count} onDone={() => end('time')} />;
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
      head={head}
      onAnswer={count}
      onDone={() => end('time')}
    />
  );
}

function KnightPractice({ training, choice, onEnd }: Omit<RunProps, 'tablebase'>) {
  const routine = training.config!.routine;
  const { limit } = choice;
  const clock = useMemo(() => new BlockClock(limitSeconds(limit)), [limit]);
  const tally = useRef(new Tally(['Shortest', 'Missed', 'Not known']));
  const [, counted] = useState(0);
  const end = (by: EndedBy) => onEnd({ choice, by, seconds: clock.usedSeconds(), results: tally.current.results(), times: tally.current.times });

  const next = async (): Promise<Next<Route>> => {
    if (clock.expired()) return { end: 'time' };
    if (limit.by === 'count' && tally.current.answers >= limit.value) return { end: 'count' };
    return { item: randomRoute(training.random, hasPassed(training.state, 'knight', routine) ? routine.knight.min_jumps_after_gate : 1) };
  };
  const runner = useRunner<Route>({ clock, paused: false, next, onEnd: end });
  const done = tally.current.answers;
  const head = <BlockHead title="Practice · Knight routes" clock={clock} count={limit.by === 'count' ? `${Math.min(done, limit.value)}/${limit.value}` : `${done} done`} controls={<StopButton onStop={() => end('stopped')} />} />;
  if (!runner.current) return <BlockWait head={head}><p className="muted">One moment…</p></BlockWait>;
  return (
    <KnightDrill
      key={runner.current.key}
      route={runner.current.item}
      head={head}
      onAnswer={(given) => {
        runner.answered();
        tally.current.add(given.ok ? 'Shortest' : given.answer === 'unknown' ? 'Not known' : 'Missed', given.ms);
        counted((n) => n + 1);
      }}
      onNext={runner.advance}
    />
  );
}

type Shown = { type: 'position'; item: PositionItem } | { type: 'ending'; item: EndingItem };

const OUTCOMES: Record<string, string[]> = {
  mates1: ['Right', 'Wrong', 'Not known'],
  tactics: ['Right', 'Wrong', 'Not known'],
  calc: ['Calculated', 'Found on the board', 'Missed', 'Not known'],
  endings: ['Easy', 'Good', 'Slower', 'Failed', 'Not known'],
};
const NAMES: Record<string, string> = {
  right: 'Right',
  wrong: 'Wrong',
  unknown: 'Not known',
  calculated: 'Calculated',
  found: 'Found on the board',
  missed: 'Missed',
  easy: 'Easy',
  good: 'Good',
  slower: 'Slower',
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
  const [offline, setOffline] = useState(() => tile.kind === 'endings' && !navigator.onLine);
  const end = (by: EndedBy) =>
    onEnd({ choice, by, seconds: clock.usedSeconds(), results: tally.current.results(), times: tally.current.times, ...(note.current === undefined ? {} : { note: note.current }) });

  const next = async (): Promise<Next<Shown>> => {
    queue.current ??= new PracticeQueue(training, choice.sources);
    if (clock.expired()) return { end: 'time' };
    if (limit.by === 'count' && tally.current.answers >= limit.value) return { end: 'count' };
    if (tile.kind === 'endings') {
      const item = await queue.current.nextEnding();
      return item ? { item: { type: 'ending', item } } : { end: 'empty' };
    }
    for (;;) {
      const item = await queue.current.next();
      if (!item) return { end: 'empty' };
      if (tile.kind === 'calc' && isMaterial(item.set)) {
        // A win of material is judged by the engine; without it these positions cannot be practised.
        try {
          await engine().start();
        } catch (error) {
          note.current = `The win-material positions were left out: ${error instanceof Error ? error.message : 'the engine could not be started'}.`;
          continue;
        }
      }
      return { item: { type: 'position', item } };
    }
  };
  const runner = useRunner<Shown>({ clock, paused: offline, next, onEnd: end });

  const count = (result: string, ms: number) => {
    runner.answered();
    tally.current.add(NAMES[result] ?? result, ms);
    // The count in the head is drawn here, so an answer has to draw it again.
    counted((n) => n + 1);
  };
  const done = tally.current.answers;
  const head = <BlockHead title={`Practice · ${tile.name}`} clock={clock} count={limit.by === 'count' ? `${Math.min(done, limit.value)}/${limit.value}` : `${done} done`} controls={<StopButton onStop={() => end('stopped')} />} />;

  if (offline) {
    return (
      <BlockWait head={head}>
        <p>Endings are played against the tablebase, which needs a connection. There is none now.</p>
        <div className="actions">
          <button type="button" onClick={() => setOffline(!navigator.onLine)}>
            Try again
          </button>
        </div>
      </BlockWait>
    );
  }
  if (!runner.current) return <BlockWait head={head}><p className="muted">Getting the positions…</p></BlockWait>;
  const shown = runner.current.item;
  const plain: ReactNode = head;
  if (shown.type === 'ending') {
    return <EndingDrill key={runner.current.key} item={shown.item} tablebase={tablebase} rules={routine.endings} head={plain} onAnswer={(given) => count(given.result, given.ms)} onSkip={runner.advance} onNext={runner.advance} />;
  }
  const { item } = shown;
  if (tile.kind === 'calc') {
    const moves = calcMoves(item.set);
    const level = routine.calc.levels.find((entry) => entry.moves === moves) ?? routine.calc.levels[0]!;
    const { engine: budget } = routine.calc.win_material;
    return (
      <CalcDrill
        key={runner.current.key}
        item={item}
        moves={moves}
        material={isMaterial(item.set) ? { engine: engine(), seconds: budget.seconds_per_reply, minPawns: budget.min_advantage_pawns } : undefined}
        softLimitSeconds={level.soft_limit_minutes * 60}
        head={plain}
        onAnswer={(given) => count(given.result, given.ms)}
        onNext={runner.advance}
      />
    );
  }
  return (
    <LineDrill
      key={runner.current.key}
      item={item}
      head={plain}
      onAnswer={(given) => {
        count(given.answer, given.ms);
        return undefined;
      }}
      onNext={runner.advance}
    />
  );
}
