// Knight routes: one route after the other until the block's time or number is reached.

import { makeSquare } from 'chessops/util';
import { useRef } from 'react';
import type { ReactNode } from 'react';
import { randomRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { hasPassed } from '../../core/state/state.ts';
import type { Training } from '../../core/training/training.ts';
import { KnightDrill } from '../drills/KnightDrill.tsx';
import { Throbber } from '../Throbber.tsx';
import type { KnightAnswer } from '../drills/KnightDrill.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, useRunner } from './runner.tsx';
import type { BlockProps, Next } from './runner.tsx';

export function KnightBlock({ training, limits, clock, paused, controls, onEnd }: BlockProps & { training: Training }) {
  const routine = training.config!.routine;
  const done = useRef<number | undefined>(undefined);

  const next = async (): Promise<Next<Route>> => {
    const today = training.today();
    done.current ??= training.vision.filter((line) => line.day === today && line.drill === 'knight').length;
    if (clock.expired()) return { end: 'time' };
    if (limits.positions !== undefined && done.current >= limits.positions) return { end: 'count' };
    // Once the gate is met, only the longer routes are set.
    const minJumps = hasPassed(training.state, 'knight', routine) ? routine.knight.min_jumps_after_gate : 1;
    return { item: randomRoute(training.random, minJumps) };
  };

  const runner = useRunner<Route>({ clock, paused, next, onEnd });

  const answer = (route: Route, given: KnightAnswer) => {
    runner.answered();
    done.current = (done.current ?? 0) + 1;
    const asked = `${makeSquare(route.from)}-${makeSquare(route.to)}`;
    void training.visionAnswers(
      [{ time: new Date().toISOString(), drill: 'knight', side: '', run: '1', gate: '1', asked, answer: given.answer, ok: given.ok ? '1' : '0', ms: String(given.ms) }],
      `Knight routes: ${asked} ${given.ok ? 'shortest' : 'a miss'}`,
    );
  };

  // The line above says how far the block is, by its one limit: the time left, or the routes done of all.
  const count = limits.positions === undefined ? undefined : `${Math.min(done.current ?? 0, limits.positions)}/${limits.positions}`;
  const head = (next?: ReactNode) => <BlockHead title={BLOCK_NAMES.knight!} clock={clock} count={count} controls={controls} next={next} />;
  if (!runner.current) return <BlockWait head={head()}>{paused ? <p>Paused. The route on screen was set aside.</p> : <Throbber label="Getting the next route" />}</BlockWait>;
  const route = runner.current.item;
  return <KnightDrill key={runner.current.key} route={route} head={head} onAnswer={(given) => answer(route, given)} onNext={runner.advance} onAuto={runner.advanceUnasked} />;
}
