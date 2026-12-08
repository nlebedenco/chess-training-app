// Knight routes: a white knight stands on the start square and the target
// square has a ring. Tap each square the knight jumps to, in order: the
// knight goes there, the square it started from keeps a small ring, and each
// square it has left gets the number of its jump. Every jump has to be legal
// and the route the shortest there is. After a miss the knight is back at the
// start and one shortest route is shown, all its numbers at once. Next, at
// the top right, goes on; on a route not solved yet it first gives the route
// up, which is a miss.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isKnightJump, shortestRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { Board } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { Stage, seconds, useKeys } from './shared.tsx';

export interface KnightAnswer {
  ok: boolean;
  ms: number;
  /** The squares jumped to, or "unknown". */
  answer: string;
}

export interface KnightDrillProps {
  route: Route;
  /** The line above the drill, given the Next button for its right end. */
  head?: (next: ReactNode) => ReactNode;
  onAnswer: (answer: KnightAnswer) => void;
  onNext: () => void;
  /** Whether the time of the block or run is up: then a right answer does not move on by itself, and the screen says so and waits for Next. */
  timeIsUp?: () => boolean;
}

/** A board with nothing on it but a white knight. */
function knightFen(square: number): string {
  const ranks: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    const file = square >> 3 === rank ? square & 7 : -1;
    ranks.push(file < 0 ? '8' : `${file > 0 ? file : ''}N${file < 7 ? 7 - file : ''}`);
  }
  return ranks.join('/');
}

const RIGHT_SHOWN_MS = 700;

export function KnightDrill({ route, head, onAnswer, onNext, timeIsUp }: KnightDrillProps) {
  /** The squares jumped to so far. */
  const [tapped, setTapped] = useState<number[]>([]);
  // The same, where the next tap finds them at once.
  const taps = useRef<number[]>([]);
  /** A square tapped that is no knight jump away. */
  const [strayed, setStrayed] = useState<number>();
  const closed = useRef(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; ms: number; why: string; gaveUp: boolean }>();
  const started = useRef(performance.now());
  const timer = useRef<number>(undefined);
  const gone = useRef(false);
  /** The time was up when the answer came: the screen waits for Next. */
  const [held, setHeld] = useState(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const next = () => {
    if (gone.current) return;
    gone.current = true;
    onNext();
  };

  const finish = (ok: boolean, squares: number[], why: string, unknown = false) => {
    if (closed.current) return;
    closed.current = true;
    const ms = Math.round(performance.now() - started.current);
    setOutcome({ ok, ms, why, gaveUp: unknown });
    onAnswer({ ok, ms, answer: unknown ? 'unknown' : squares.map(makeSquare).join(' ') });
    if (timeIsUp?.()) setHeld(true);
    else if (ok) timer.current = window.setTimeout(() => (timeIsUp?.() ? setHeld(true) : next()), RIGHT_SHOWN_MS);
  };

  /** Next: a route with its answer gives way to the next one; a route not solved yet is given up first, which is a miss. */
  const pressNext = () => {
    if (closed.current) next();
    else finish(false, taps.current, '', true);
  };

  const missed = outcome !== undefined && !outcome.ok;
  // After a miss one shortest route takes the place of what was tapped.
  const answer = missed ? shortestRoute(route.from, route.to) : undefined;

  const tap = (key: Key) => {
    const square = parseSquare(key)!;
    if (closed.current) return;
    const from = taps.current.at(-1) ?? route.from;
    // A tap on the knight itself is no answer.
    if (square === from) return;
    const squares = [...taps.current, square];
    const jumps = squares.length;
    if (!isKnightJump(from, square)) {
      // The knight cannot go there, so it does not.
      setStrayed(square);
      return finish(false, squares, `${makeSquare(from)} to ${makeSquare(square)} is not a knight jump`);
    }
    taps.current = squares;
    setTapped(squares);
    if (square === route.to) return finish(jumps === route.jumps, squares, jumps === route.jumps ? '' : `${jumps} jumps, and ${route.jumps} are enough`);
    if (jumps >= route.jumps) finish(false, squares, `${route.jumps} ${route.jumps === 1 ? 'jump is' : 'jumps are'} enough`);
  };

  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && outcome) next();
  });

  // The knight stands where its last jump took it; after a miss it is back at the start, for the route that is shown.
  const knight = missed ? route.from : (tapped.at(-1) ?? route.from);
  const marks = new Map<Key, string>();
  marks.set(makeSquare(route.to), 'target');
  if (answer) {
    // The square tapped or jumped to by mistake stays marked beside the route. A route given up has no mistake in it.
    const wrong = outcome?.gaveUp ? undefined : (strayed ?? tapped.at(-1));
    if (wrong !== undefined && wrong !== route.from && !answer.includes(wrong)) marks.set(makeSquare(wrong), 'stray');
    answer.forEach((square, index) => marks.set(makeSquare(square), `jump step-${index + 1}${square === route.to ? ' target' : ''}`));
  } else if (tapped.length > 0) {
    marks.set(makeSquare(route.from), 'origin');
    // The square the knight stands on needs no number: the knight is there.
    tapped.slice(0, -1).forEach((square, index) => marks.set(makeSquare(square), `jump step-${index + 1}`));
  }

  return (
    <Stage
      board={<Board fen={knightFen(knight)} orientation="white" coordinates={false} marks={marks} onSelect={tap} />}
      head={head?.(
        <button type="button" onClick={pressNext}>
          Next
        </button>,
      )}
      prompt={
        <p className="asked">
          {makeSquare(route.from)} → {makeSquare(route.to)}
        </p>
      }
    >
      {outcome && (
        <section className="panel">
          {outcome.ok && <p className="prompt verdict-right">Shortest · {seconds(outcome.ms)}</p>}
          {missed && answer && (
            <>
              <p className="prompt verdict-wrong">A miss{outcome.why && `: ${outcome.why}`}</p>
              <p className="moves solution">{[route.from, ...answer].map(makeSquare).join(' → ')}</p>
            </>
          )}
          {held && <p className="prompt">Time is up</p>}
        </section>
      )}
    </Stage>
  );
}
