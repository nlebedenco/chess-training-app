// Calculation: positions that come back first, then new ones in the sequence of their set.

import { useRef } from 'react';
import { CalcNew, calcLevel, calcMoves, calcReturning, fetchSets } from '../../core/training/queues.ts';
import type { PositionItem } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { CalcDrill } from '../drills/CalcDrill.tsx';
import type { CalcAnswer } from '../drills/CalcDrill.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, useRunner } from './runner.tsx';
import type { BlockProps, Next } from './runner.tsx';

export function CalcBlock({ training, limits, clock, paused, controls, onEnd }: BlockProps & { training: Training }) {
  const routine = training.config!.routine;
  const level = calcLevel(routine);
  const run = useRef<{ returning: PositionItem[]; fresh: CalcNew; done: number } | undefined>(undefined);

  const next = async (): Promise<Next<PositionItem>> => {
    if (!run.current) {
      await fetchSets(training, [level.set], 'calc');
      const today = training.today();
      run.current = {
        returning: await calcReturning(training),
        fresh: new CalcNew(training, level),
        done: training.attempts.filter((line) => line.day === today && line.block === 'calc').length,
      };
    }
    const now = run.current;
    if (clock.expired()) return { end: 'time' };
    if (limits.positions !== undefined && now.done >= limits.positions) return { end: 'count' };
    const item = now.returning.shift() ?? (await now.fresh.next());
    return item ? { item } : { end: 'empty' };
  };

  const runner = useRunner<PositionItem>({ clock, paused, next, onEnd });

  const answer = (item: PositionItem, given: CalcAnswer) => {
    runner.answered();
    run.current!.done += 1;
    void training.attempt(
      { block: 'calc', kind: item.kind, set: item.set, item: item.id, form: item.form, result: given.result, grade: '', ms: String(given.ms), moves: '', par: '', rating: '', rd: '', note: given.note },
      `Calculation: no. ${item.position.number} ${given.result === 'unknown' ? 'not known' : given.result}`,
    );
  };

  const done = run.current?.done ?? 0;
  const count = limits.positions === undefined ? `${done} done` : `${Math.min(done + 1, limits.positions)} of ${limits.positions}`;
  const head = <BlockHead title={BLOCK_NAMES.calc!} clock={clock} count={count} controls={controls} />;

  if (!runner.current) return <BlockWait head={head}>{paused ? <p>Paused. Lines not yet committed are lost; the position comes back.</p> : <p className="muted">Getting the positions…</p>}</BlockWait>;
  const item = runner.current.item;
  // A position that returns from another level keeps its own depth.
  const moves = calcMoves(item.set);
  const own = routine.calc.levels.find((entry) => entry.moves === moves) ?? level;
  return (
    <CalcDrill key={runner.current.key} item={item} moves={moves} softLimitSeconds={own.soft_limit_minutes * 60} head={head} onAnswer={(given) => answer(item, given)} onNext={runner.advance} />
  );
}
