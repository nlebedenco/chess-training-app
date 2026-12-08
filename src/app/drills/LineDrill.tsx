// Mate in 1 and Tactics: find the move, or the whole line. The clock starts
// when the position appears; one wrong move is a miss. After a miss the
// solution is shown and played once on the board.

import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Answer } from '../../core/drills/grading.ts';
import { acceptsMove, mainLine, solutionText, startOf } from '../../core/sets/solution.ts';
import type { PositionItem } from '../../core/training/queues.ts';
import type { Key } from '../Board.tsx';
import { useMoveText } from '../moveText.ts';
import { PlayBoard, Stage, keysOf, keysOfText, seconds, sideName, useKeys, useTick } from './shared.tsx';

export interface LineAnswer {
  answer: Answer;
  ms: number;
  /** What was played when it was wrong. */
  note: string;
}

export interface LineDrillProps {
  item: PositionItem;
  /** What stands above the position, such as the block's name and clock, given the Next button for its right end. */
  head?: (next: ReactNode) => ReactNode;
  /** Whether this is the ungraded second try of a position missed earlier. */
  retry?: boolean;
  /** Called once, the moment the answer is known. Returns what to show for it, such as the grade. */
  onAnswer: (answer: LineAnswer) => string | undefined;
  /** Called when the position is done with and the next one may come. */
  onNext: () => void;
  /** Whether the time of the block or run is up: then a right answer does not move on by itself, and the screen says so and waits for Next. */
  timeIsUp?: () => boolean;
}

/** How long a right answer stays on screen before the next position comes by itself. */
const RIGHT_SHOWN_MS = 900;
/** How long the opponent's reply takes to come. */
const REPLY_MS = 350;

export function LineDrill({ item, head, retry = false, onAnswer, onNext, timeIsUp }: LineDrillProps) {
  const { position } = item;
  const written = useMoveText();
  const line = useMemo(() => mainLine(position), [position]);
  const start = useMemo(() => startOf(position), [position]);
  const [phase, setPhase] = useState<'solve' | 'right' | 'missed' | 'replay' | 'replayed'>('solve');
  const [step, setStep] = useState(0);
  const [pos, setPos] = useState(start);
  const [lastMove, setLastMove] = useState<[Key, Key] | undefined>(() => keysOfText(position.lastMove));
  const [waiting, setWaiting] = useState(false);
  const [outcome, setOutcome] = useState<{ answer: Answer; ms: number; shown: string | undefined }>();
  const started = useRef(performance.now());
  const timers = useRef<number[]>([]);
  useTick(200, phase === 'solve');
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  const later = (task: () => void, ms: number) => timers.current.push(window.setTimeout(task, ms));

  // The next position is asked for once, whether by the button, a key or by itself.
  const gone = useRef(false);
  /** The time was up when the answer came: the screen waits for Next. */
  const [held, setHeld] = useState(false);
  const next = () => {
    if (gone.current) return;
    gone.current = true;
    onNext();
  };

  const answer = (result: Answer, note = '') => {
    const ms = Math.round(performance.now() - started.current);
    setOutcome({ answer: result, ms, shown: onAnswer({ answer: result, ms, note }) });
    if (timeIsUp?.()) setHeld(true);
    if (result === 'right') {
      setPhase('right');
      if (!timeIsUp?.()) later(() => (timeIsUp?.() ? setHeld(true) : next()), RIGHT_SHOWN_MS);
    } else {
      setPhase('missed');
      // The solution is played once on the board, from the start.
      later(() => {
        setPhase('replay');
        setStep(0);
        setPos(start);
        setLastMove(keysOfText(position.lastMove));
      }, result === 'wrong' ? 600 : 0);
    }
  };

  /** Plays a move of the line and, if the opponent answers it, the reply. Returns whether the line is at its end. */
  const advance = (move: NormalMove, at: number): boolean => {
    const after = pos.clone();
    after.play(move);
    setPos(after);
    setLastMove(keysOf(move));
    const reply = line[at + 1];
    // The line ends with your move: a reply written after it is not waited for.
    if (after.isEnd() || !reply || at + 2 >= line.length) return true;
    setWaiting(true);
    later(() => {
      const next = after.clone();
      next.play(reply.move);
      setPos(next);
      setLastMove(keysOf(reply.move));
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
        setLastMove(keysOf(move));
        answer('wrong', san);
      } else if (advance(move, step)) answer('right');
    } else if (phase === 'replay') {
      // Only the solution's own move is taken; anything else goes back.
      if (acceptsMove(pos, expected.move, move) && advance(expected.move, step)) setPhase('replayed');
    }
  };

  useKeys((key) => {
    if ((key === 'Enter' || key === ' ') && (phase === 'replayed' || phase === 'right')) next();
  });

  const turn = start.turn;
  const elapsed = performance.now() - started.current;
  const missed = outcome !== undefined && outcome.answer !== 'right';

  // Next stands at the right end of the line above, from the answer on; after a miss it waits for the solution to be played.
  const nextButton = outcome && (
    <button type="button" onClick={next} disabled={phase !== 'right' && phase !== 'replayed'}>
      Next
    </button>
  );

  return (
    <Stage
      board={<PlayBoard pos={pos} orientation={turn} lastMove={lastMove} canMove={(phase === 'solve' || phase === 'replay') && !waiting} onPlay={play} />}
      head={head?.(nextButton)}
      prompt={
        phase === 'solve' ? (
          <>
            <p className="prompt">
              {sideName(turn)} to move{retry ? ' · second try, not graded' : ''}
            </p>
            {item.label && <p className="muted">Theme: {item.label}</p>}
          </>
        ) : phase === 'right' && outcome ? (
          <p className="prompt verdict-right">Right · {seconds(outcome.ms)}</p>
        ) : (
          <p className="prompt verdict-wrong">A miss</p>
        )
      }
    >
      {phase === 'solve' && (
        <section className="panel">
          <p className="clock digits">{seconds(elapsed)}</p>
          <div className="actions">
            <button type="button" className="quiet" onClick={() => answer('unknown')} disabled={waiting}>
              I don&apos;t know
            </button>
          </div>
        </section>
      )}
      {phase === 'right' && outcome && (outcome.shown || held) && (
        <section className="panel">
          {outcome.shown && <p className="muted">{outcome.shown}</p>}
          {held && <p className="prompt">Time is up</p>}
        </section>
      )}
      {missed && phase !== 'right' && (outcome.shown || phase === 'replay' || phase === 'replayed') && (
        <section className="panel">
          {outcome.shown && <p className="muted">{outcome.shown}</p>}
          {(phase === 'replay' || phase === 'replayed') && (
            <>
              <p className="moves solution">{written(solutionText(position))}</p>
              <p className="muted">{phase === 'replay' ? 'Play the solution once on the board.' : 'Played through.'}</p>
            </>
          )}
          {held && phase === 'replayed' && <p className="prompt">Time is up</p>}
        </section>
      )}
    </Stage>
  );
}
