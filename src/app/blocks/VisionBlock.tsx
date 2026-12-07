// Vision: a series of timed runs, each one drill from one side. The drills
// not yet passed take turns; the first run of a drill each day draws evenly
// and counts toward its gate, later runs favour the weak squares.

import { useRef, useState } from 'react';
import { RUN_NAMES, SQUARE_RUNS, planRuns, runKey, squareWeights, targetSeconds } from '../../core/drills/squares.ts';
import type { VisionRun } from '../../core/drills/squares.ts';
import { daysPassed, gateOf, median, meetsGate } from '../../core/state/state.ts';
import type { Training, VisionFields } from '../../core/training/training.ts';
import { SquareRun } from '../drills/SquareRun.tsx';
import { seconds } from '../drills/shared.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, useRunner } from './runner.tsx';
import type { BlockProps, Next } from './runner.tsx';

interface Planned {
  run: VisionRun;
  number: number;
  gate: boolean;
  weights: number[];
}

export function VisionBlock({ training, limits, clock, paused, controls, onEnd }: BlockProps & { training: Training }) {
  const routine = training.config!.routine;
  const runSeconds = routine.vision.run_minutes.quick * 60;
  const plan = useRef<VisionRun[] | undefined>(undefined);
  // Between two runs the next one is announced and waits for a tap, off the clock.
  const [between, setBetween] = useState<{ summary?: string; go?: () => void }>();

  const runsDone = (): Set<string> => {
    const today = training.today();
    return new Set(training.vision.filter((line) => line.day === today && line.drill !== 'knight').map((line) => line.run));
  };

  const next = async (): Promise<Next<Planned>> => {
    const total = limits.seconds === undefined ? SQUARE_RUNS.length : Math.max(1, Math.round(limits.seconds / runSeconds));
    plan.current ??= planRuns(training.state, routine, total);
    const done = runsDone().size;
    const run = plan.current[done];
    if (!run) return { end: 'time' };
    const today = training.today();
    const gate = !training.vision.some((line) => line.day === today && line.gate === '1' && line.drill === run.drill && line.side === run.side);
    const planned: Planned = { run, number: done + 1, gate, weights: squareWeights(training.vision, run, targetSeconds(run.drill, routine) * 1000) };
    await new Promise<void>((go) => setBetween((now) => ({ ...(now?.summary === undefined ? {} : { summary: now.summary }), go })));
    setBetween(undefined);
    return { item: planned };
  };

  const runner = useRunner<Planned>({ clock, paused, next, onEnd });

  const finished = (planned: Planned, answers: VisionFields[]) => {
    runner.answered();
    const name = RUN_NAMES[runKey(planned.run)]!;
    const right = answers.filter((answer) => answer.ok === '1').length;
    const times = answers.map((answer) => Number(answer.ms));
    let summary = `${name}: ${answers.length} answers, ${right} right, median ${seconds(median(times))}.`;
    const gate = gateOf(runKey(planned.run), routine);
    if (planned.gate && gate) {
      const met = meetsGate({ right, wrong: answers.length - right, times }, gate);
      summary += met ? ' The target was met today.' : ` The target is ${Math.round(gate.correct * 100)}% right with a median under ${gate.medianSeconds} s.`;
    }
    setBetween({ summary });
    void training
      .visionAnswers(answers, `Vision: ${name}, ${answers.length} answers`)
      .then(() => runner.advance());
  };

  const done = runsDone().size;
  const total = plan.current?.length ?? 0;
  const head = <BlockHead title={BLOCK_NAMES.vision!} clock={clock} count={total > 0 ? `run ${Math.min(done + 1, total)} of ${total}` : undefined} controls={controls} />;

  if (!runner.current || runner.loading) {
    const upcoming = plan.current?.[done];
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
                  {routine.vision.run_minutes.quick} minutes. {daysPassed(training.state, runKey(upcoming), routine).length} of {gateOf(runKey(upcoming), routine)?.days} days passed.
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
  return (
    <SquareRun
      key={runner.current.key}
      run={planned.run}
      seconds={runSeconds}
      number={planned.number}
      gate={planned.gate}
      weights={planned.weights}
      random={training.random}
      head={head}
      onDone={(answers) => finished(planned, answers)}
    />
  );
}
