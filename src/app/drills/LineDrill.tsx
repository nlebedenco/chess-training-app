// Mate in 1 and Tactics: find the move, or the whole line. The time is taken
// from when the position appears, and not shown; one wrong move is a miss.
// After a miss the solution is shown and played once on the board.
//
// Hint is the way on for a position that is not found: it is a miss too, and
// marks the piece that moves; asked for again, the square it goes to as well.
// The move is then played on the board, and the solution is not written out
// until it was.

import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { makeSquare } from 'chessops/util';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Answer } from '../../core/drills/grading.ts';
import { acceptsMove, mainLine, solutionText, startOf } from '../../core/sets/solution.ts';
import type { PositionItem } from '../../core/training/queues.ts';
import type { Key } from '../Board.tsx';
import { useMoveText } from '../moveText.ts';
import { AskedLine, PlayBoard, Stage, seconds, sideName, useKeys } from './shared.tsx';
import type { HeadNote } from './shared.tsx';

export interface LineAnswer {
  answer: Answer;
  ms: number;
  /** What was played when it was wrong. */
  note: string;
}

export interface LineDrillProps {
  item: PositionItem;
  /** What stands above the position, such as the block's name and clock. The drill has no Next button to give it: the next position comes by itself. */
  head?: (next: ReactNode, note?: HeadNote) => ReactNode;
  /** Whether this is the ungraded second try of a position missed earlier. The screen does not say so. */
  retry?: boolean;
  /** Called once, the moment the answer is known. Returns what to show for it, such as the grade. */
  onAnswer: (answer: LineAnswer) => string | undefined;
  /** Called when the position is done with and the next one may come: a moment after a right answer, or after the solution was played through. */
  onNext: () => void;
  /** The same when the drill goes on by itself, after showing the answer; left out, that is `onNext`. */
  onAuto?: () => void;
}

/** How long a right answer stays on screen before the next position comes by itself. */
const RIGHT_SHOWN_MS = 900;
/** The same for a solution that was played through after a miss. */
const PLAYED_SHOWN_MS = 1200;
/** How long the opponent's reply takes to come. */
const REPLY_MS = 350;

export function LineDrill({ item, head, onAnswer, onNext, onAuto }: LineDrillProps) {
  const { position } = item;
  const written = useMoveText();
  const line = useMemo(() => mainLine(position), [position]);
  const start = useMemo(() => startOf(position), [position]);
  const [phase, setPhase] = useState<'solve' | 'right' | 'missed' | 'replay' | 'replayed'>('solve');
  const [step, setStep] = useState(0);
  const [pos, setPos] = useState(start);
  const [waiting, setWaiting] = useState(false);
  const [outcome, setOutcome] = useState<{ answer: Answer; ms: number; shown: string | undefined }>();
  /** The hint asked for: at which move of the line it was asked for last, and whether the square the piece goes to is shown too. */
  const [hint, setHint] = useState<{ step: number; whole: boolean }>();
  const started = useRef(performance.now());
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  const later = (task: () => void, ms: number) => timers.current.push(window.setTimeout(task, ms));

  // The next position is asked for once, whether by a key or by itself.
  const gone = useRef(false);
  const next = (unasked = false) => {
    if (gone.current) return;
    gone.current = true;
    if (unasked && onAuto) onAuto();
    else onNext();
  };

  const answer = (result: Answer, note = '') => {
    const ms = Math.round(performance.now() - started.current);
    setOutcome({ answer: result, ms, shown: onAnswer({ answer: result, ms, note }) });
    if (result === 'right') {
      setPhase('right');
      later(() => next(true), RIGHT_SHOWN_MS);
    } else {
      setPhase('missed');
      // The solution is played once on the board, from the start.
      later(() => {
        setPhase('replay');
        setStep(0);
        setPos(start);
      }, result === 'wrong' ? 600 : 0);
    }
  };

  /** Plays a move of the line and, if the opponent answers it, the reply. Returns whether the line is at its end. */
  const advance = (move: NormalMove, at: number): boolean => {
    const after = pos.clone();
    after.play(move);
    setPos(after);
    const reply = line[at + 1];
    // The line ends with your move: a reply written after it is not waited for.
    if (after.isEnd() || !reply || at + 2 >= line.length) return true;
    setWaiting(true);
    later(() => {
      const next = after.clone();
      next.play(reply.move);
      setPos(next);
      setStep(at + 2);
      setWaiting(false);
    }, REPLY_MS);
    return false;
  };

  const play = (move: NormalMove) => {
    const expected = line[step];
    if (!expected || waiting) return;
    if (phase === 'solve') {
      if (!acceptsMove(pos, expected.move, move)) {
        const san = makeSan(pos, move);
        const after = pos.clone();
        after.play(move);
        setPos(after);
            answer('wrong', san);
      } else if (advance(move, step)) answer('right');
    } else if (phase === 'replay') {
      // Only the solution's own move is taken; anything else goes back.
      if (acceptsMove(pos, expected.move, move) && advance(expected.move, step)) {
        setPhase('replayed');
        later(() => next(true), PLAYED_SHOWN_MS);
      }
    }
  };

  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && (phase === 'replayed' || phase === 'right')) next();
  });

  /** Hint: the first one makes the position a miss and marks the piece that moves; asked for again at the same move, it marks where the piece goes. */
  const giveHint = () => {
    if (waiting) return;
    if (phase === 'solve') {
      setHint({ step: 0, whole: false });
      answer('unknown', 'hint');
    } else if (phase === 'replay' && hint) {
      setHint({ step, whole: true });
    }
  };

  const turn = start.turn;
  const missed = outcome !== undefined && outcome.answer !== 'right';
  const hinted = hint !== undefined && (phase === 'missed' || phase === 'replay');
  const expected = line[step]?.move;
  /** Whether the hint for the move to play shows the whole move. */
  const whole = hint !== undefined && hint.whole && hint.step === step;
  const marks =
    hinted && phase === 'replay' && expected && !waiting
      ? new Map<Key, string>(whole ? [[makeSquare(expected.from), 'asked'], [makeSquare(expected.to), 'asked']] : [[makeSquare(expected.from), 'asked']])
      : undefined;

  return (
    <Stage
      board={<PlayBoard pos={pos} orientation={turn} canMove={(phase === 'solve' || phase === 'replay') && !waiting} marks={marks} onPlay={play} />}
      // Whose move it is stands in the line above the drill, beside its count or time. Neither the theme nor a
      // second try is named.
      head={head?.(undefined, { text: `${sideName(turn)} to move` })}
      // Nothing stands above the board: its room is kept, so that the board is where it is in the other drills.
      prompt={<AskedLine text="" />}
    >
      {/* Under the board: how the answer went at the left, Hint at the right. The row is there from the start, so that nothing moves when the verdict comes. */}
      <section className="panel">
        <div className="verdict-row">
          {phase === 'right' && outcome ? <p className="prompt verdict-right">Right · {seconds(outcome.ms)}</p> : phase !== 'solve' ? <p className="prompt verdict-wrong">A miss</p> : null}
          {(phase === 'solve' || hinted) && (
            <button type="button" className="quiet" onClick={giveHint} disabled={waiting || whole}>
              Hint
            </button>
          )}
        </div>
      </section>
      {phase === 'right' && outcome?.shown && (
        <section className="panel">
          <p className="muted">{outcome.shown}</p>
        </section>
      )}
      {missed && phase !== 'right' && (outcome.shown || phase === 'replayed' || (phase === 'replay' && !hint)) && (
        <section className="panel">
          {outcome.shown && <p className="muted">{outcome.shown}</p>}
          {/* After a hint the move is still to be found, so the solution is written out only once it was played. */}
          {(phase === 'replayed' || (phase === 'replay' && !hint)) && (
            <>
              <p className="moves solution">{written(solutionText(position))}</p>
              <p className="muted">{phase === 'replay' ? 'Play the solution once on the board.' : 'Played through.'}</p>
            </>
          )}
        </section>
      )}
    </Stage>
  );
}
