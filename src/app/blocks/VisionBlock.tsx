// Vision: a series of timed runs, each one drill from one side. Each drill of
// the current level is taken once from each side not yet passed, for the
// drill's own minutes; on a consolidation day passed drills are checked first. The first run of a drill each day draws
// evenly and counts toward its gate, later runs favor the weak items.
//
// A run ends when its time is up, and stays on screen as it stood, with Next at the top right: nothing changes
// place until that is tapped. Then the next run is on screen, drawn as it will be and waiting for Start, off the
// clock. In a repeat a run can be skipped, running or waiting. Nothing is said about the run that ended: Progress has its figures.
// After the last run there is nothing to show: what was on screen stays until the session has gone on.

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SQUARE_DRILLS, squareWeights } from '../../core/drills/squares.ts';
import type { VisionRun as SquaresRun } from '../../core/drills/squares.ts';
import { RUN_NAMES, drillMinutes, itemWeights, planVision, reachPieces, runKey, runsOn, targetSeconds, visionSeconds } from '../../core/drills/vision.ts';
import type { PlannedRun, VisionRun } from '../../core/drills/vision.ts';
import type { SessionType } from '../../core/session/plan.ts';
import { askedStep, hasPassed } from '../../core/state/state.ts';
import type { Training, VisionFields } from '../../core/training/training.ts';
import { ItemRun } from '../drills/ItemRun.tsx';
import { SquareRun } from '../drills/SquareRun.tsx';
import type { RunHead } from '../drills/shared.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, useRunner } from './runner.tsx';
import type { BlockProps, Next } from './runner.tsx';

interface Planned {
  run: VisionRun;
  reason: PlannedRun['reason'];
  number: number;
  /** How long the run lasts today. */
  seconds: number;
  gate: boolean;
}

const isSquares = (run: VisionRun): run is SquaresRun => (SQUARE_DRILLS as readonly string[]).includes(run.drill);

export function VisionBlock({ training, limits, sessionType = 'standard', clock, paused, controls, onEnd }: BlockProps & { training: Training; sessionType?: SessionType | undefined }) {
  const routine = training.config!.routine;
  // Between two runs the next one waits for a tap, off the clock: this is what starts it, or in a repeat skips it.
  const [go, setGo] = useState<(what: 'start' | 'skip') => void>();
  /** The runs skipped in a repeat: they count as made for as long as this block is on screen. */
  const skipped = useRef(new Set<string>());

  /** The day's runs, those made first, and how long one lasts today: a block already started keeps the time it began with, and its runs are longer or shorter in step. */
  const dayPlan = (): { plan: PlannedRun[]; secondsOf: (entry: PlannedRun) => number } => {
    const today = training.today();
    const plan = planVision(training.state, routine, drillMinutes(training.config!.blocks, sessionType), sessionType, today, runsOn(training.vision, today)).map((entry) =>
      skipped.current.has(runKey(entry.run)) ? { ...entry, done: true } : entry,
    );
    const full = visionSeconds(plan);
    const scale = limits.seconds === undefined || full === 0 ? 1 : limits.seconds / full;
    return { plan, secondsOf: (entry) => Math.max(1, Math.round(entry.minutes * 60 * scale)) };
  };

  const next = async (): Promise<Next<Planned>> => {
    for (;;) {
      const { plan, secondsOf } = dayPlan();
      const done = plan.findIndex((entry) => !entry.done);
      const entry = plan[done];
      if (!entry) return { end: skipped.current.size > 0 ? 'skipped' : 'time' };
      const { run } = entry;
      const today = training.today();
      // The day's first run of a drill counts toward its gate; Reach has a gate only once it is at its most pieces.
      const gated = run.drill !== 'reach' || reachPieces(training.state, routine) === routine.vision.reach.pieces.max;
      const gate = gated && !training.vision.some((line) => line.day === today && line.gate === '1' && line.drill === run.drill && line.side === run.side);
      const planned: Planned = { run, reason: entry.reason, number: done + 1, seconds: secondsOf(entry), gate };
      const what = await new Promise<'start' | 'skip'>((choose) => setGo(() => choose));
      setGo(undefined);
      if (what === 'start') return { item: planned };
      skipped.current.add(runKey(run));
    }
  };

  const runner = useRunner<Planned>({ clock, paused, next, onEnd });
  /** The keeping of the last run's answers. */
  const saved = useRef<Promise<unknown>>(undefined);
  /** What is on screen: it stays there after the last run. */
  const last = useRef<ReactNode>(null);
  /** The run whose time is up: it stays on screen until Next is tapped. */
  const [over, setOver] = useState<number>();

  /** A run's time is up: its answers are kept at once, and the run stays on screen for Next. */
  const finished = (planned: Planned, answers: VisionFields[], key: number | string) => {
    runner.answered();
    clock.stop();
    saved.current = training.visionAnswers(answers, `Vision: ${RUN_NAMES[runKey(planned.run)]!}, ${answers.length} answers`);
    if (typeof key === 'number') setOver(key);
  };
  /** Next, after a run: the next one comes on screen, once the answers of this one are kept. */
  const afterRun = () => void (saved.current ?? Promise.resolve()).then(() => runner.advance());

  const { plan, secondsOf } = dayPlan();
  /** Skip, at the end of the line above a run, in a repeat only: the run on screen, running or waiting, is passed over. */
  const skipRun = () => {
    if (go) return go('skip');
    const now = runner.current;
    if (!now) return;
    skipped.current.add(runKey(now.item.run));
    runner.answered();
    clock.stop();
    runner.advance();
  };
  // Where a repeat has Skip, a run that is over has Next: the one button at the top right.
  const skip =
    !runner.loading && runner.current !== undefined && runner.current.key === over ? (
      // A button of its own, not Skip with other words: it takes the keyboard when it comes.
      <button type="button" key="next" onClick={afterRun} autoFocus>
        Next
      </button>
    ) : training.unrecorded ? (
      <button type="button" key="skip" className="quiet" onClick={skipRun}>
        Skip
      </button>
    ) : undefined;
  const head = <BlockHead title={BLOCK_NAMES.vision!} clock={clock} controls={controls} />;
  /** The line above a run, running or waiting: the run's own name and time take the place of the block's. */
  const runHead = ({ title, time }: RunHead) => <BlockHead title={title} clock={clock} time={time} controls={controls} next={skip} />;

  /** A run on screen: running, or waiting for Start with every part in its place. */
  const show = (planned: Planned, key: number | string, preview?: { onStart: () => void }) => {
    const { run } = planned;
    const targetMs = targetSeconds(run.drill, routine, askedStep(training.state, runKey(run), routine)) * 1000;
    if (isSquares(run)) {
      return (
        <SquareRun
          key={key}
          run={run}
          seconds={planned.seconds}
          number={planned.number}
          gate={planned.gate}
          weights={squareWeights(training.vision, run, targetMs)}
          random={training.random}
          head={runHead}
          onDone={(answers) => finished(planned, answers, key)}
          preview={preview}
        />
      );
    }
    return (
      <ItemRun
        key={key}
        run={run}
        seconds={planned.seconds}
        number={planned.number}
        gate={planned.gate}
        weights={itemWeights(training.vision, run, targetMs)}
        minDiagonal={routine.vision.lines.min_diagonal_squares}
        pieces={reachPieces(training.state, routine)}
        minJumps={hasPassed(training.state, 'knight', routine) ? routine.knight.min_jumps_after_gate : 1}
        random={training.random}
        head={runHead}
        onDone={(answers) => finished(planned, answers, key)}
        preview={preview}
      />
    );
  };

  // Paused: the session says so above this line, and there is nothing to add to it.
  if (paused) return <BlockWait head={head} />;
  if (runner.current && !runner.loading) last.current = show(runner.current.item, runner.current.key);
  else {
    const done = plan.findIndex((entry) => !entry.done);
    const coming = plan[done];
    if (coming) last.current = show({ run: coming.run, reason: coming.reason, number: done + 1, seconds: secondsOf(coming), gate: false }, `waiting ${done}`, { onStart: () => go?.('start') });
  }
  return last.current;
}
