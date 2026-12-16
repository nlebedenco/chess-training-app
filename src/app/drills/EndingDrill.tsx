// Endings: you play the winning side; after each of your moves the tablebase
// gives the verdict and the reply that resists longest. Your moves are counted
// against par. Once the position has its result there is nothing more to do
// with it here: no solution is shown and no move can be stepped through. An
// ending is looked into in Practice.
//
// Hint is the way on for an ending that is not found. It makes the try a
// failed one, and marks the piece of the move that mates soonest. Asked for
// again in the same position, it shows the move as an arrow, and a third time
// it makes the move. The ending can then be played on with hints, and Next
// leaves it at any time.

import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import type { NormalMove } from 'chessops/types';
import { parseUci } from 'chessops/util';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { positionFromFen } from '../../core/chess/position.ts';
import type { Routine } from '../../core/config/schema.ts';
import { bestAttack, bestDefense, parOf, verdictOf } from '../../core/drills/ending.ts';
import { ENDING_GRADES, endingLimits, gradeEnding } from '../../core/drills/grading.ts';
import type { EndingResult } from '../../core/drills/grading.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import type { Grade } from '../../core/schedule/scheduler.ts';
import type { EndingItem } from '../../core/training/queues.ts';
import { positionSolved } from '../feedback.ts';
import { ENDING_NAMES, tryText } from './endingText.ts';
import { AskedLine, PlayBoard, Stage, hintDrawing, sideName, useKeys, useLasting } from './shared.tsx';
import type { HeadNote } from './shared.tsx';

export interface EndingAnswer {
  result: EndingResult;
  grade: Grade;
  moves: number;
  par: number;
  /** Thinking time over all your moves. */
  ms: number;
  note: string;
}

export interface EndingDrillProps {
  item: EndingItem;
  tablebase: Tablebase;
  rules: Routine['endings'];
  /** What stands above the position, given the Next button for its right end. */
  head?: (next: ReactNode, note?: HeadNote) => ReactNode;
  /** Told whenever the drill starts or stops waiting for the tablebase: that time is not yours. */
  onWaiting?: (waiting: boolean) => void;
  onAnswer: (answer: EndingAnswer) => void;
  /** Sets the position aside where the tablebase could not be asked: no grade, and it stays in the queue. */
  onSkip: () => void;
  onNext: () => void;
}

const RESULT_NAMES = ENDING_NAMES;

export function EndingDrill({ item, tablebase, rules, head, onWaiting, onAnswer, onSkip, onNext }: EndingDrillProps) {
  const start = useMemo(() => positionFromFen(item.fen).pos!, [item.fen]);
  const winner = start.turn;
  const [pos, setPos] = useState<Position>(start);
  const [par, setPar] = useState<number>();
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState<string>();
  const [moves, setMoves] = useState(0);
  const [outcome, setOutcome] = useState<EndingAnswer>();
  /** A hint was asked for: the try has failed, and the ending is played on with hints. */
  const [hinted, setHinted] = useState(false);
  /** The hint for a position: its best move, and whether the whole move is shown. */
  const [hint, setHint] = useState<{ fen: string; move: NormalMove; whole: boolean }>();
  /** Played on after a hint, the ending has come to its end: nothing more can be moved. */
  const [ended, setEnded] = useState(false);
  const thinking = useRef({ since: performance.now(), ms: 0 });
  const retry = useRef<() => void>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Asks the tablebase; a failure leaves the question to be asked again. */
  const ask = <T,>(question: () => Promise<T>, then: (answer: T) => void) => {
    setBusy(true);
    setProblem(undefined);
    question().then(
      (answer) => {
        if (!alive.current) return;
        setBusy(false);
        then(answer);
      },
      (error: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        setProblem(error instanceof Error ? error.message : String(error));
        retry.current = () => ask(question, then);
      },
    );
  };

  useEffect(() => {
    ask(
      () => tablebase.probe(item.fen),
      (answer) => {
        const found = parOf(answer);
        if (found === undefined) setProblem('The tablebase does not call this position a win for the side to move, so it cannot be played.');
        else setPar(found);
        thinking.current.since = performance.now();
      },
    );
    // Once per position.
  }, []);

  // While the tablebase is asked, or could not be reached during the try, there is nothing for you to think about.
  const waiting = busy || (problem !== undefined && !outcome);
  useEffect(() => {
    onWaiting?.(waiting);
    // Only a change of the waiting itself is told.
  }, [waiting]);
  const slow = useLasting(busy);

  const finish = (result: EndingResult, count: number, note: string) => {
    // Played on after a hint, the try has its result already: the ending only comes to its end.
    if (outcome) return setEnded(true);
    const answer: EndingAnswer = { result, grade: ENDING_GRADES[result], moves: count, par: par ?? 0, ms: Math.round(thinking.current.ms), note };
    setOutcome(answer);
    if (result !== 'failed' && result !== 'unknown') positionSolved();
    onAnswer(answer);
  };

  const play = (move: NormalMove) => {
    if (par === undefined || (outcome && !hinted) || ended || busy) return;
    thinking.current.ms += performance.now() - thinking.current.since;
    const count = moves + 1;
    const after = pos.clone();
    after.play(move);
    setPos(after);
    setMoves(count);
    if (after.isCheckmate()) return finish(gradeEnding({ solved: true, moves: count, par, ms: thinking.current.ms }, rules), count, '');
    if (after.isEnd()) return finish('failed', count, after.isStalemate() ? 'stalemate' : 'draw');
    // The number of moves counts for the try only, not for what is played after a hint.
    if (!outcome && count >= endingLimits(par, rules).slower) return finish('failed', count, 'too many moves');
    ask(
      () => tablebase.probe(makeFen(after.toSetup())),
      (answer) => {
        if (verdictOf(answer) === 'thrown') return finish('failed', count, 'the win is gone');
        const reply = bestDefense(answer);
        const replyMove = reply && (parseUci(reply.uci) as NormalMove | undefined);
        if (!replyMove) return finish('failed', count, 'the tablebase gave no reply');
        const lost = after.board.occupied.has(replyMove.to);
        const next = after.clone();
        next.play(replyMove);
        setPos(next);
        if (lost) return finish('failed', count, 'lost a piece');
        thinking.current.since = performance.now();
      },
    );
  };

  /**
   * Marks the piece of the move that mates soonest in the position on the board. Asked for again in the same
   * position, it shows the move as an arrow, and after that it makes the move. The first hint makes the try a
   * failed one.
   */
  const giveHint = () => {
    if (par === undefined || busy || ended || pos.isEnd()) return;
    const fen = makeFen(pos.toSetup());
    if (hint?.fen === fen) return hint.whole ? play(hint.move) : setHint({ ...hint, whole: true });
    if (!outcome) {
      finish('unknown', moves, 'hint');
      setHinted(true);
    }
    ask(
      () => tablebase.probe(fen),
      (answer) => {
        const best = bestAttack(answer);
        const move = best && (parseUci(best.uci) as NormalMove | undefined);
        if (move) setHint({ fen, move, whole: false });
      },
    );
  };
  const shown = hint && !ended && hint.fen === makeFen(pos.toSetup()) ? hint : undefined;

  useKeys((key) => {
    if (outcome && (key === 'Enter' || key === ' ') && !busy) onNext();
  });

  return (
    <Stage
      board={<PlayBoard pos={pos} orientation={winner} canMove={(!outcome || (hinted && !ended)) && !busy && par !== undefined && !problem} {...hintDrawing(shown?.move, shown?.whole === true)} onPlay={play} />}
      head={head?.(
        // Next stands at the right end of the line above, once the ending has its result.
        outcome && (
          <button type="button" onClick={onNext} disabled={busy}>
            Next
          </button>
        ),
        // Whose move it is, beside the block's count or time.
        { text: `${sideName(winner)} to move` },
      )}
      // Nothing stands above the board: its room is kept, so that the board is where it is in the other drills.
      prompt={<AskedLine text="" />}
    >
      <section className="panel">
        {/* Under the board: how it went at the left, Hint at the right. */}
        <div className="verdict-row">
          {outcome && (
            <p className={`prompt ${outcome.result === 'easy' || outcome.result === 'good' ? 'verdict-right' : outcome.result === 'slower' ? 'verdict-found' : 'verdict-wrong'}`}>{RESULT_NAMES[outcome.result]}</p>
          )}
          {(!outcome || (hinted && !ended && !pos.isEnd())) && (
            <button type="button" className="quiet to-end" onClick={giveHint} disabled={par === undefined || busy}>
              Hint
            </button>
          )}
        </div>
        {outcome && <p className="digits">{tryText({ ...outcome, shortest: outcome.par })}</p>}
        {slow && <p className="muted">{par === undefined ? 'Asking the tablebase for the shortest mate…' : 'Asking the tablebase…'}</p>}
        {problem && (!outcome || hinted) && (
          <div className="problem" role="alert">
            <p>{problem}</p>
            <div className="actions">
              <button type="button" onClick={() => retry.current?.()}>
                Try again
              </button>
              {/* The only way on from a position that cannot be played; one that has its result has Next. */}
              {!outcome && (
                <button type="button" className="quiet" onClick={onSkip}>
                  Skip
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </Stage>
  );
}
