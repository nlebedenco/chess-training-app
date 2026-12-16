// What the drills share: a board that plays by the rules, the frame of a drill
// screen, and small helpers for time and keys.

import type { Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import type { NormalMove, Role } from 'chessops/types';
import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { moveFromSquares } from '../../core/chess/position.ts';
import { Board } from '../Board.tsx';
import { DayPanel } from '../session/DayPanel.tsx';
import { withUnit } from '../units.ts';
import type { DrawShape, Key } from '../Board.tsx';


/** Seconds with one decimal: 6.4 s. */
export const seconds = (ms: number): string => withUnit((ms / 1000).toFixed(1), 's');

/** Minutes and seconds: 4:05. */
export function clockText(totalSeconds: number): string {
  const whole = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const sideName = (color: 'white' | 'black'): string => (color === 'white' ? 'White' : 'Black');

/** Draws the component again every `ms` while `active`, for clocks. */
/** What the line above a timed Vision run is given to show. */
export interface RunHead {
  /** The drill, and the side at the bottom where it has one. */
  title: string;
  /** The time the run has left, or that it is up. A run without a limit has none. */
  time: string | undefined;
}

export function useTick(ms = 250, active = true): void {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(tick, ms);
    return () => clearInterval(timer);
  }, [ms, active]);
}

/** Calls `handler` for every key pressed while the component is shown. */
export function useKeys(handler: (key: string, event: KeyboardEvent) => void): void {
  const current = useRef(handler);
  current.current = handler;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      current.current(event.key, event);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Whether something has gone on for a moment already: a line shown while waiting must not flash by when the wait is too short to read it. */
export function useLasting(on: boolean, ms = 400): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) {
      setLasting(false);
      return;
    }
    const timer = setTimeout(() => setLasting(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && lasting;
}

/**
 * A screen with a board. What is read comes first: the head and a short prompt
 * lead, then the board, then the buttons and whatever changes with the answer.
 * A phone stacks the three; a wide screen puts lead and rest in a column on
 * the left and the board on the right. A drill without a board leaves it out
 * and keeps the rest in its place.
 */
export function Stage({
  board,
  under,
  head,
  prompt,
  result = false,
  children,
}: {
  board?: ReactNode;
  /**
   * What sits right below the board: the buttons that step through the moves. A drill that can have them passes
   * `null` while it has none, so that on a wide screen the board keeps its size when they come.
   */
  under?: ReactNode;
  head?: ReactNode;
  prompt?: ReactNode;
  /** Shows a result, not a drill: a phone leaves the board out. */
  result?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`stage${result ? ' result' : ''}${under !== undefined ? ' with-under' : ''}${board === undefined ? ' boardless' : ''}`}>
      <div className="stage-lead">
        {head}
        {prompt && <section className="panel stage-prompt">{prompt}</section>}
      </div>
      {board !== undefined && (
        <div className="stage-board">
          {board}
          {under !== undefined && <div className="stage-under">{under}</div>}
        </div>
      )}
      <aside className="stage-tail">
        {children}
        <DayPanel />
      </aside>
    </div>
  );
}

/**
 * A few words for the line above a drill, after its count or its time: whose move it is, or how the answer
 * went. `tone` is the class that colors a verdict.
 */
export interface HeadNote {
  text: string;
  tone?: string | undefined;
}

/** The most letters a line above the board has when it is set large: a longer one is set in the size of text, so that it stays on one line. */
const LARGE_AT_MOST = 17;

/**
 * The line above the board that says what is asked, or how it went: in one place, centered, in one size and
 * of one height in every drill, so that the board is where it was whatever drill came before. A square's
 * name and a short line are set large; a longer sentence is set in the size of text. `tone` is the class
 * that colors a verdict.
 */
export function AskedLine({ text, tone }: { text: string; tone?: string | undefined }) {
  return <p className={`asked square-name${tone ? ` ${tone}` : ''}`}>{text.length > LARGE_AT_MOST ? <span className="square-note">{text}</span> : text}</p>;
}

/** The two buttons that step through a line of moves: a move back and a move forward. They stand at the left of the row under the board that has Hint at its right. */
export function Navigator({ atStart, atEnd, disabled = false, onBack, onForward }: { atStart: boolean; atEnd: boolean; disabled?: boolean; onBack: () => void; onForward: () => void }) {
  return (
    <div className="navigator">
      <button type="button" className="quiet" aria-label="Back" onClick={onBack} disabled={disabled || atStart}>
        &lt;
      </button>
      <button type="button" className="quiet" aria-label="Forward" onClick={onForward} disabled={disabled || atEnd}>
        &gt;
      </button>
    </div>
  );
}

/**
 * What a hint draws on the board, the same in every drill. Its first step marks the piece that moves, and the
 * second shows the move as an arrow. The third makes the move, so it draws nothing; after it, and after any
 * other move, Hint starts over with the piece.
 */
export function hintDrawing(move: { from: number; to: number } | undefined, whole: boolean): { marks?: Map<Key, string>; shapes?: DrawShape[] } {
  if (!move) return {};
  const from = makeSquare(move.from);
  return { marks: new Map([[from, 'asked']]), ...(whole ? { shapes: [{ orig: from, dest: makeSquare(move.to), brush: 'green' }] } : {}) };
}

const PROMOTIONS: [Role, string][] = [
  ['queen', 'Queen'],
  ['knight', 'Knight'],
  ['rook', 'Rook'],
  ['bishop', 'Bishop'],
];

export interface PlayBoardProps {
  pos: Position;
  /** The side at the bottom. */
  orientation: 'white' | 'black';
  /** Whether the side to move may be moved. */
  canMove: boolean;
  shapes?: DrawShape[];
  marks?: Map<Key, string>;
  /** Called with a legal move made on the board. The board shows it only when the position given here changes. */
  onPlay: (move: NormalMove) => void;
}

/** A board on which the side to move plays by the rules; a pawn reaching the last rank asks what it becomes. */
export function PlayBoard({ pos, orientation, canMove, shapes, marks, onPlay }: PlayBoardProps) {
  const [promoting, setPromoting] = useState<{ from: number; to: number }>();
  // Drawing again puts the pieces back where the position has them, after a move that was not taken.
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const fen = makeFen(pos.toSetup());
  useEffect(() => setPromoting(undefined), [fen]);

  const moved = (from: Key, to: Key) => {
    const squares = { from: parseSquare(from)!, to: parseSquare(to)! };
    const result = moveFromSquares(pos, squares.from, squares.to);
    redraw();
    if (!result) return;
    if (result.needsPromotion) setPromoting(squares);
    else onPlay(result.move);
  };

  const promote = (role: Role) => {
    const result = promoting && moveFromSquares(pos, promoting.from, promoting.to, role);
    setPromoting(undefined);
    if (result?.move) onPlay(result.move);
  };

  return (
    <div className="play-board">
      <Board
        fen={fen}
        orientation={orientation}
        turn={pos.turn}
        dests={canMove && !promoting ? chessgroundDests(pos) : undefined}
        check={pos.isCheck()}
        shapes={shapes}
        marks={marks}
        onMove={moved}
      />
      {promoting && (
        <div className="promotion" role="dialog" aria-label="Promote to">
          {PROMOTIONS.map(([role, name]) => (
            <button type="button" key={role} onClick={() => promote(role)}>
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
