// Knight routes: the start and the target are named, not marked. Tap the
// start square, then each jump. Every jump has to be legal and the route the
// shortest there is.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isKnightJump, shortestRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { Board } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { seconds, useKeys, useTick } from './shared.tsx';

export interface KnightAnswer {
  ok: boolean;
  ms: number;
  /** The squares tapped, or "unknown". */
  answer: string;
}

export interface KnightDrillProps {
  route: Route;
  head?: ReactNode;
  onAnswer: (answer: KnightAnswer) => void;
  onNext: () => void;
}

/** A board with nothing on it but a white knight, or nothing at all. */
function knightFen(square: number | undefined): string {
  if (square === undefined) return '8/8/8/8/8/8/8/8';
  const ranks: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    const file = square >> 3 === rank ? square & 7 : -1;
    ranks.push(file < 0 ? '8' : `${file > 0 ? file : ''}N${file < 7 ? 7 - file : ''}`);
  }
  return ranks.join('/');
}

const RIGHT_SHOWN_MS = 700;

export function KnightDrill({ route, head, onAnswer, onNext }: KnightDrillProps) {
  const [tapped, setTapped] = useState<number[]>([]);
  // The taps so far, where the next tap finds them at once.
  const taps = useRef<number[]>([]);
  const closed = useRef(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; ms: number; why: string }>();
  // After a miss a shortest route is shown and played once.
  const [shown, setShown] = useState<number[]>();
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
    else {
      setShown([route.from, ...shortestRoute(route.from, route.to)]);
      setPlayed(0);
    }
  };

  const tap = (key: Key) => {
    const square = parseSquare(key)!;
    if (shown) {
      // Playing the shown route once: only its next square is taken.
      if (square === shown[played]) setPlayed(played + 1);
      return;
    }
    if (closed.current) return;
    const squares = [...taps.current, square];
    taps.current = squares;
    setTapped(squares);
    if (squares.length === 1) {
      if (square !== route.from) finish(false, squares, `that is ${makeSquare(square)}, not the start square`);
      return;
    }
    const jumps = squares.length - 1;
    if (!isKnightJump(squares[jumps - 1]!, square)) return finish(false, squares, 'not a knight jump');
    if (square === route.to) return finish(jumps === route.jumps, squares, jumps === route.jumps ? '' : `${jumps} jumps, and ${route.jumps} are enough`);
    if (jumps >= route.jumps) finish(false, squares, `${route.jumps} ${route.jumps === 1 ? 'jump is' : 'jumps are'} enough`);
  };

  const replayed = shown !== undefined && played >= shown.length;
  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && outcome && (outcome.ok || replayed)) next();
  });

  const at = shown ? (played > 0 ? shown[played - 1] : undefined) : tapped.at(-1);
  const marks = new Map<Key, string>();
  const trail = shown ? shown.slice(0, played) : tapped;
  for (const square of trail) marks.set(makeSquare(square), outcome && !shown ? (outcome.ok ? 'right' : 'wrong') : 'picked');
  if (shown && !replayed) marks.set(makeSquare(shown[played]!), 'asked');

  return (
    <div className="stage">
      <div className="stage-board">
        <Board fen={knightFen(outcome && !outcome.ok && !shown ? undefined : at)} orientation="white" coordinates={false} marks={marks} onSelect={tap} />
      </div>
      <aside className="stage-panel">
        {head}
        <section className="panel">
          <p className="asked">
            {makeSquare(route.from)} → {makeSquare(route.to)}
          </p>
          {!outcome && (
            <>
              <p className="muted">{tapped.length === 0 ? 'Tap the start square, then each jump of the shortest route.' : `${tapped.length - 1} of the jumps played.`}</p>
              <p className="clock digits">{seconds(performance.now() - started.current)}</p>
              <div className="actions">
                <button type="button" className="quiet" onClick={() => finish(false, tapped, 'not known', true)}>
                  I don&apos;t know
                </button>
              </div>
            </>
          )}
          {outcome?.ok && <p className="prompt verdict-right">Shortest · {seconds(outcome.ms)}</p>}
          {outcome && !outcome.ok && shown && (
            <>
              <p className="prompt verdict-wrong">A miss: {outcome.why}</p>
              <p className="moves solution">{shown.map(makeSquare).join(' → ')}</p>
              <p className="muted">{replayed ? 'Played through.' : 'Play this shortest route once: tap each square in turn.'}</p>
              <div className="actions">
                <button type="button" onClick={next} disabled={!replayed}>
                  Next
                </button>
              </div>
            </>
          )}
        </section>
      </aside>
    </div>
  );
}
