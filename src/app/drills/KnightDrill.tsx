// Knight routes: a white knight stands on the start square and the target
// square has a ring. Tap each square the knight jumps to, in order: the
// knight stays where it is, and each square tapped gets the number of its
// jump. The route has to be the shortest there is. A tap on a square that is
// no knight jump away is taken for a slip of the finger: the square shows red
// for a few seconds and the route goes on. A jump made cannot be taken back.
// After a miss one shortest route is shown for a few seconds, all its numbers at
// once. The next route comes by itself; there is no Next and no giving up.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isKnightJump, shortestRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { Board } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { measured } from '../units.ts';
import { Stage, useKeys } from './shared.tsx';

export interface KnightAnswer {
  ok: boolean;
  ms: number;
  /** The squares jumped to, or "unknown". */
  answer: string;
}

export interface KnightDrillProps {
  route: Route;
  /** The line above the drill. The drill has no Next button to give it: the next route comes by itself. */
  head?: (next: ReactNode) => ReactNode;
  onAnswer: (answer: KnightAnswer) => void;
  onNext: () => void;
  /** The same when the drill goes on by itself, after a right answer; left out, that is `onNext`. */
  onAuto?: () => void;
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
/** How long the shortest route stays on screen after a miss before the next route comes by itself. */
const MISSED_SHOWN_MS = 3000;
/** How long a square tapped by a slip of the finger stays red. */
const STRAYED_MS = 3000;

export function KnightDrill({ route, head, onAnswer, onNext, onAuto }: KnightDrillProps) {
  /** The squares jumped to so far. */
  const [tapped, setTapped] = useState<number[]>([]);
  // The same, where the next tap finds them at once.
  const taps = useRef<number[]>([]);
  /** A square tapped that is no knight jump away: shown red for a while, and no part of the answer. */
  const [strayed, setStrayed] = useState<number>();
  const strayTimer = useRef<number>(undefined);
  const closed = useRef(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; ms: number; why: string; gaveUp: boolean }>();
  const started = useRef(performance.now());
  const timer = useRef<number>(undefined);
  const gone = useRef(false);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(strayTimer.current);
    },
    [],
  );

  const next = (unasked = false) => {
    if (gone.current) return;
    gone.current = true;
    if (unasked && onAuto) onAuto();
    else onNext();
  };

  const finish = (ok: boolean, squares: number[], why: string, unknown = false) => {
    if (closed.current) return;
    closed.current = true;
    const ms = Math.round(performance.now() - started.current);
    setOutcome({ ok, ms, why, gaveUp: unknown });
    onAnswer({ ok, ms, answer: unknown ? 'unknown' : squares.map(makeSquare).join(' ') });
    // The next route comes by itself: at once after a right answer, and after a miss once its shortest route was shown.
    timer.current = window.setTimeout(() => next(true), ok ? RIGHT_SHOWN_MS : MISSED_SHOWN_MS);
  };

  const missed = outcome !== undefined && !outcome.ok;
  // After a miss one shortest route takes the place of what was tapped.
  const answer = missed ? shortestRoute(route.from, route.to) : undefined;

  const tap = (key: Key) => {
    const square = parseSquare(key)!;
    if (closed.current) return;
    const from = taps.current.at(-1) ?? route.from;
    // A tap on the square the route has reached is no answer.
    if (square === from) return;
    const squares = [...taps.current, square];
    const jumps = squares.length;
    if (!isKnightJump(from, square)) {
      // No knight jump leads there: a finger that slipped on a small board, not an answer.
      setStrayed(square);
      window.clearTimeout(strayTimer.current);
      strayTimer.current = window.setTimeout(() => setStrayed(undefined), STRAYED_MS);
      return;
    }
    window.clearTimeout(strayTimer.current);
    setStrayed(undefined);
    taps.current = squares;
    setTapped(squares);
    if (square === route.to) return finish(jumps === route.jumps, squares, jumps === route.jumps ? '' : `${jumps} jumps, and ${route.jumps} are enough`);
    if (jumps >= route.jumps) finish(false, squares, `${route.jumps} ${route.jumps === 1 ? 'jump is' : 'jumps are'} enough`);
  };

  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && outcome) next();
  });

  const marks = new Map<Key, string>();
  marks.set(makeSquare(route.to), 'target');
  if (answer) {
    // The square jumped to by mistake stays marked beside the route. A route given up has no mistake in it.
    const wrong = outcome?.gaveUp ? undefined : tapped.at(-1);
    if (wrong !== undefined && wrong !== route.from && !answer.includes(wrong)) marks.set(makeSquare(wrong), 'stray');
    answer.forEach((square, index) => marks.set(makeSquare(square), `jump step-${index + 1}${square === route.to ? ' target' : ''}`));
  } else {
    tapped.forEach((square, index) => marks.set(makeSquare(square), `jump step-${index + 1}${square === route.to ? ' target' : ''}`));
    if (strayed !== undefined && !outcome) marks.set(makeSquare(strayed), 'wrong');
  }

  return (
    <Stage
      board={<Board fen={knightFen(route.from)} orientation="white" coordinates={false} marks={marks} onSelect={tap} />}
      head={head?.(undefined)}
      prompt={
        // In the place and size a square's name has in the square drills, so that the board is where it was in them.
        <p className="asked square-name">
          {makeSquare(route.from)} → {makeSquare(route.to)}
        </p>
      }
    >
      {outcome && (
        <section className="panel">
          {/* In the row and at the height the result has in every drill. */}
          <div className="verdict-row">
            {outcome.ok ? <p className="prompt verdict-right">Shortest · {measured(outcome.ms)}</p> : <p className="prompt verdict-wrong">Failed{outcome.why && `: ${outcome.why}`}</p>}
          </div>
          {missed && answer && <p className="moves solution">{[route.from, ...answer].map(makeSquare).join(' → ')}</p>}
        </section>
      )}
    </Stage>
  );
}
