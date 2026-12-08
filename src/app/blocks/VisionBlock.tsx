// Vision: a series of timed runs, each one drill from one side. Each drill of
// the current level is taken once from each side not yet passed, for the
// drill's own minutes; on a consolidation day passed drills are checked first. The first run of a drill each day draws
// evenly and counts toward its gate, later runs favor the weak items.

import { useRef, useState } from 'react';
import { SQUARE_DRILLS, squareWeights } from '../../core/drills/squares.ts';
import type { VisionRun as SquaresRun } from '../../core/drills/squares.ts';
import { LEVEL_NAMES, RUN_NAMES, VISION_LEVELS, drillMinutes, itemWeights, planVision, reachPieces, runKey, runsOn, targetSeconds, visionSeconds } from '../../core/drills/vision.ts';
import type { PlannedRun, VisionRun } from '../../core/drills/vision.ts';
import type { SessionType } from '../../core/session/plan.ts';
import { askedStep, average, daysBack, daysPassed, gateOf, hasPassed, median, meetsGate } from '../../core/state/state.ts';
import type { Training, VisionFields } from '../../core/training/training.ts';
import { ItemRun } from '../drills/ItemRun.tsx';
import { SquareRun } from '../drills/SquareRun.tsx';
import type { RunHead } from '../drills/shared.tsx';
import { seconds } from '../drills/shared.tsx';
import { targetText } from '../targetText.ts';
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

/** A run's length in words: "2 minutes", "1.5 minutes", "45 seconds". */
const lengthText = (seconds: number): string => {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 6) / 10;
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
};

const isSquares = (run: VisionRun): run is SquaresRun => (SQUARE_DRILLS as readonly string[]).includes(run.drill);

const REASONS: Record<PlannedRun['reason'], string> = { level: '', check: ' A check of a drill already passed.', slipped: ' It missed what its last check asked and comes back until it has met it.' };

/** Where a drill stands before its next run: its days toward passing, or what a passed drill is asked for now. */
function standingOf(training: Training, run: VisionRun): string {
  const routine = training.config!.routine;
  const key = runKey(run);
  const first = gateOf(key, routine);
  if (!first) return '';
  if (!hasPassed(training.state, key, routine)) return `${daysPassed(training.state, key, routine).length} of ${first.days} days passed.`;
  const asked = targetText(gateOf(key, routine, askedStep(training.state, key, routine))!);
  const back = daysBack(training.state, key, routine);
  return back ? `${back.length} of ${routine.vision.slipped_pass_days} days at ${asked}.` : `It is asked for ${asked}.`;
}

export function VisionBlock({ training, limits, sessionType = 'standard', clock, paused, controls, onEnd }: BlockProps & { training: Training; sessionType?: SessionType | undefined }) {
  const routine = training.config!.routine;
  // Between two runs the next one is announced and waits for a tap, off the clock.
  const [between, setBetween] = useState<{ summary?: string; go?: () => void }>();

  /** The day's runs, those made first, and how long one lasts today: the block's time is that of the day's length. */
  const dayPlan = (): { plan: PlannedRun[]; secondsOf: (entry: PlannedRun) => number } => {
    const today = training.today();
    const plan = planVision(training.state, routine, drillMinutes(training.config!.blocks, sessionType), sessionType, today, runsOn(training.vision, today));
    const full = visionSeconds(plan);
    const scale = limits.seconds === undefined || full === 0 ? 1 : limits.seconds / full;
    return { plan, secondsOf: (entry) => Math.max(1, Math.round(entry.minutes * 60 * scale)) };
  };

  const next = async (): Promise<Next<Planned>> => {
    const { plan, secondsOf } = dayPlan();
    const done = plan.findIndex((entry) => !entry.done);
    const entry = plan[done];
    if (!entry) return { end: 'time' };
    const { run } = entry;
    const today = training.today();
    // The day's first run of a drill counts toward its gate; Reach has a gate only once it is at its most pieces.
    const gated = run.drill !== 'reach' || reachPieces(training.state, routine) === routine.vision.reach.pieces.max;
    const gate = gated && !training.vision.some((line) => line.day === today && line.gate === '1' && line.drill === run.drill && line.side === run.side);
    const planned: Planned = { run, reason: entry.reason, number: done + 1, seconds: secondsOf(entry), gate };
    await new Promise<void>((go) => setBetween((now) => ({ ...(now?.summary === undefined ? {} : { summary: now.summary }), go })));
    setBetween(undefined);
    return { item: planned };
  };

  const runner = useRunner<Planned>({ clock, paused, next, onEnd });
  /** The keeping of the last run's answers. */
  const saved = useRef<Promise<unknown>>(undefined);

  const finished = (planned: Planned, answers: VisionFields[]) => {
    runner.answered();
    const name = RUN_NAMES[runKey(planned.run)]!;
    const right = answers.filter((answer) => answer.ok === '1').length;
    const times = answers.map((answer) => Number(answer.ms));
    // The run is measured at the time step the drill was asked for when it started.
    const key = runKey(planned.run);
    const gate = gateOf(key, routine, askedStep(training.state, key, routine));
    const time = gate?.averageSeconds !== undefined ? `average ${seconds(average(times, (gate.capSeconds ?? Infinity) * 1000))}` : `median ${seconds(median(times))}`;
    let summary = `${name}: ${answers.length} answers, ${right} right, ${time}.`;
    if (planned.gate && gate) {
      const met = meetsGate({ right, wrong: answers.length - right, times }, gate);
      summary += met ? ' The target was met today.' : ` The target is ${targetText(gate)}.`;
    }
    setBetween({ summary });
    // The run's screen stays until Next is pressed, off the clock; its answers are kept at once.
    clock.stop();
    saved.current = training.visionAnswers(answers, `Vision: ${name}, ${answers.length} answers`);
  };
  /** Goes on from a run that is over, once its answers are kept. */
  const goOn = () => void (saved.current ?? Promise.resolve()).then(() => runner.advance());

  const { plan, secondsOf } = dayPlan();
  const total = plan.length;
  const done = plan.filter((entry) => entry.done).length;
  const count = total > 0 ? `run ${runner.current && !runner.loading ? runner.current.item.number : Math.min(done + 1, total)} of ${total}` : undefined;
  const head = <BlockHead title={BLOCK_NAMES.vision!} clock={clock} count={count} controls={controls} />;
  /** The line above a run: the run's own name and time take the place of the block's, and Next comes when it is over. */
  const runHead = ({ title, time, next }: RunHead) => <BlockHead title={title} clock={clock} count={count} time={time} controls={controls} next={next} />;

  if (!runner.current || runner.loading) {
    const coming = plan.find((entry) => !entry.done);
    const upcoming = coming?.run;
    const reason = coming?.reason ?? 'level';
    const stepNote = upcoming?.drill === 'reach' ? ` ${reachPieces(training.state, routine)} of ${routine.vision.reach.pieces.max} pieces besides the kings; the days count at ${routine.vision.reach.pieces.max}.` : '';
    const standing = upcoming ? standingOf(training, upcoming) : '';
    return (
      <BlockWait head={head}>
        {paused ? (
          <p>Paused. A run that was broken off starts again.</p>
        ) : (
          <>
            {between?.summary && <p>{between.summary}</p>}
            {upcoming && between?.go ? (
              <>
                <p className="prompt">Next: {RUN_NAMES[runKey(upcoming)]}</p>
                <p className="muted">
                  {LEVEL_NAMES[VISION_LEVELS.findIndex((runs) => runs.some((item) => runKey(item) === runKey(upcoming)))]} · {coming ? lengthText(secondsOf(coming)) : ''}.{' '}
                  {standing}
                  {REASONS[reason]}
                  {stepNote}
                </p>
                <div className="actions">
                  <button type="button" onClick={between.go} autoFocus>
                    Start the run
                  </button>
                </div>
              </>
            ) : (
              <p className="muted">One moment…</p>
            )}
          </>
        )}
      </BlockWait>
    );
  }
  const planned = runner.current.item;
  const { run } = planned;
  const targetMs = targetSeconds(run.drill, routine, askedStep(training.state, runKey(run), routine)) * 1000;
  if (isSquares(run)) {
    return (
      <SquareRun
        key={runner.current.key}
        run={run}
        seconds={planned.seconds}
        number={planned.number}
        gate={planned.gate}
        weights={squareWeights(training.vision, run, targetMs)}
        random={training.random}
        head={runHead}
        onDone={(answers) => finished(planned, answers)}
        onNext={goOn}
      />
    );
  }
  return (
    <ItemRun
      key={runner.current.key}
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
      onDone={(answers) => finished(planned, answers)}
      onNext={goOn}
    />
  );
}
