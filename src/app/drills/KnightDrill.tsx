// Knight routes: a white knight stands on the start square and the target
// square is marked. Tap each square the knight jumps to, in order; each tap
// gets its number. Every jump has to be legal and the route the shortest
// there is. After a miss one shortest route is shown, all its numbers at once,
// and is played once by tapping its squares in turn.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isKnightJump, shortestRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { Board } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { Stage, seconds, useKeys, useTick } from './shared.tsx';

export interface KnightAnswer {
  ok: boolean;
  ms: number;
  /** The squares jumped to, or "unknown". */
  answer: string;
}

export interface KnightDrillProps {
  route: Route;
  head?: ReactNode;
  onAnswer: (answer: KnightAnswer) => void;
  onNext: () => void;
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

export function KnightDrill({ route, head, onAnswer, onNext }: KnightDrillProps) {
  /** The squares jumped to so far. */
  const [tapped, setTapped] = useState<number[]>([]);
  // The same, where the next tap finds them at once.
  const taps = useRef<number[]>([]);
  const closed = useRef(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; ms: number; why: string }>();
  /** After a miss: how many squares of the route shown have been played. */
  const [played, setPlayed] = useState(0);
  const started = useRef(performance.now());
  const timer = useRef<number>(undefined);
  const gone = useRef(false);
  useTick(200, !outcome);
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
    setOutcome({ ok, ms, why });
    onAnswer({ ok, ms, answer: unknown ? 'unknown' : squares.map(makeSquare).join(' ') });
    if (ok) timer.current = window.setTimeout(next, RIGHT_SHOWN_MS);
  };

  const missed = outcome !== undefined && !outcome.ok;
  // After a miss one shortest route takes the place of what was tapped.
  const answer = missed ? shortestRoute(route.from, route.to) : undefined;
  const replayed = answer !== undefined && played >= answer.length;

  const tap = (key: Key) => {
    const square = parseSquare(key)!;
    if (answer) {
      // Playing the route shown once: only its next square is taken.
      if (square === answer[played]) setPlayed(played + 1);
      return;
    }
    if (closed.current) return;
    // A tap on the knight itself, before any jump, is no answer.
    if (taps.current.length === 0 && square === route.from) return;
    const from = taps.current.at(-1) ?? route.from;
    const squares = [...taps.current, square];
    taps.current = squares;
    setTapped(squares);
    const jumps = squares.length;
    if (!isKnightJump(from, square)) return finish(false, squares, `${makeSquare(from)} to ${makeSquare(square)} is not a knight jump`);
    if (square === route.to) return finish(jumps === route.jumps, squares, jumps === route.jumps ? '' : `${jumps} jumps, and ${route.jumps} are enough`);
    if (jumps >= route.jumps) finish(false, squares, `${route.jumps} ${route.jumps === 1 ? 'jump is' : 'jumps are'} enough`);
  };

  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && outcome && (outcome.ok || replayed)) next();
  });

  const marks = new Map<Key, string>();
  marks.set(makeSquare(route.to), 'asked');
  if (answer) {
    const wrong = tapped.at(-1);
    // The square tapped by mistake stays marked until the route is being played.
    if (played === 0 && wrong !== undefined && wrong !== route.from && !answer.includes(wrong)) marks.set(makeSquare(wrong), 'missed');
    answer.forEach((square, index) => marks.set(makeSquare(square), `${index < played ? 'right' : 'picked'} step-${index + 1}${square === route.to ? ' asked' : ''}`));
  } else {
    tapped.forEach((square, index) => marks.set(makeSquare(square), `${outcome?.ok ? 'right' : 'picked'} step-${index + 1}${square === route.to ? ' asked' : ''}`));
  }

  return (
    <Stage
      board={<Board fen={knightFen(route.from)} orientation="white" coordinates={false} marks={marks} onSelect={tap} />}
      head={head}
      prompt={
        <p className="asked">
          {makeSquare(route.from)} → {makeSquare(route.to)}
        </p>
      }
    >
      <section className="panel">
        {!outcome && (
          <>
            <p className="clock digits">{seconds(performance.now() - started.current)}</p>
            <div className="actions">
              <button type="button" className="quiet" onClick={() => finish(false, tapped, 'not known', true)}>
                I don&apos;t know
              </button>
            </div>
          </>
        )}
        {outcome?.ok && <p className="prompt verdict-right">Shortest · {seconds(outcome.ms)}</p>}
        {missed && answer && (
          <>
            <p className="prompt verdict-wrong">A miss: {outcome.why}</p>
            <p className="moves solution">{[route.from, ...answer].map(makeSquare).join(' → ')}</p>
            <p className="muted">{replayed ? 'Played through.' : 'Play it once: tap its squares in order.'}</p>
            <div className="actions">
              <button type="button" onClick={next} disabled={!replayed}>
                Next
              </button>
            </div>
          </>
        )}
      </section>
    </Stage>
  );
}
