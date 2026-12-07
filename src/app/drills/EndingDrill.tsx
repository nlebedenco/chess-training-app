// Endings: you play the winning side; after each of your moves the tablebase
// gives the verdict and the reply that resists longest. Your moves are counted
// against par.

import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { parseUci } from 'chessops/util';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { positionFromFen } from '../../core/chess/position.ts';
import type { Routine } from '../../core/config/schema.ts';
import { bestDefense, parOf, shortestMate, verdictOf } from '../../core/drills/ending.ts';
import { ENDING_GRADES, endingLimits, gradeEnding } from '../../core/drills/grading.ts';
import type { EndingResult } from '../../core/drills/grading.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import type { Grade } from '../../core/schedule/scheduler.ts';
import type { EndingItem } from '../../core/training/queues.ts';
import type { Key } from '../Board.tsx';
import { useMoveText } from '../moveText.ts';
import { PlayBoard, Stage, keysOf, seconds, sideName, useKeys } from './shared.tsx';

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
  head?: ReactNode;
  onAnswer: (answer: EndingAnswer) => void;
  /** Sets the position aside untried: no grade, and it stays in the queue. */
  onSkip: () => void;
  onNext: () => void;
}

const RESULT_NAMES: Record<EndingResult, string> = { easy: 'Easy', good: 'Good', slower: 'Slower', failed: 'Failed', unknown: 'Not known: failed' };

export function EndingDrill({ item, tablebase, rules, head, onAnswer, onSkip, onNext }: EndingDrillProps) {
  const start = useMemo(() => positionFromFen(item.fen).pos!, [item.fen]);
  const winner = start.turn;
  const written = useMoveText();
  const [pos, setPos] = useState<Position>(start);
  const [lastMove, setLastMove] = useState<[Key, Key]>();
  const [par, setPar] = useState<number>();
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState<string>();
  const [moves, setMoves] = useState(0);
  const [outcome, setOutcome] = useState<EndingAnswer>();
  const [line, setLine] = useState<{ positions: Position[]; text: string; at: number }>();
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

  const finish = (result: EndingResult, count: number, note: string) => {
    const answer: EndingAnswer = { result, grade: ENDING_GRADES[result], moves: count, par: par ?? 0, ms: Math.round(thinking.current.ms), note };
    setOutcome(answer);
    onAnswer(answer);
  };

  const play = (move: NormalMove) => {
    if (par === undefined || outcome || busy) return;
    thinking.current.ms += performance.now() - thinking.current.since;
    const count = moves + 1;
    const after = pos.clone();
    after.play(move);
    setPos(after);
    setLastMove(keysOf(move));
    setMoves(count);
    if (after.isCheckmate()) return finish(gradeEnding({ solved: true, moves: count, par, ms: thinking.current.ms }, rules), count, '');
    if (after.isEnd()) return finish('failed', count, after.isStalemate() ? 'stalemate' : 'draw');
    if (count >= endingLimits(par, rules).slower) return finish('failed', count, 'too many moves');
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
        setLastMove(keysOf(replyMove));
        if (lost) return finish('failed', count, 'lost a piece');
        thinking.current.since = performance.now();
      },
    );
  };

  const showLine = () => {
    ask(
      () => shortestMate(item.fen, tablebase),
      (ucis) => {
        const at = start.clone();
        const positions: Position[] = [start];
        const sans: string[] = [];
        for (const uci of ucis) {
          const move = parseUci(uci);
          if (!move || !at.isLegal(move)) break;
          sans.push(at.turn === 'white' ? `${at.fullmoves}. ${makeSanAndPlay(at, move)}` : `${sans.length === 0 ? `${at.fullmoves}... ` : ''}${makeSanAndPlay(at, move)}`);
          positions.push(at.clone());
        }
        setLine({ positions, text: sans.join(' '), at: 0 });
      },
    );
  };

  const giveUp = () => {
    finish('unknown', moves, '');
    showLine();
  };

  const step = (by: number) => line && setLine({ ...line, at: Math.min(line.positions.length - 1, Math.max(0, line.at + by)) });
  useKeys((key) => {
    if (!outcome) return;
    if (key === 'ArrowRight') step(1);
    else if (key === 'ArrowLeft') step(-1);
    else if ((key === 'Enter' || key === ' ') && !busy) onNext();
  });

  const shown = line ? line.positions[line.at]! : pos;
  const limits = par === undefined ? undefined : endingLimits(par, rules);

  return (
    <Stage
      board={<PlayBoard pos={shown} orientation={winner} lastMove={line ? undefined : lastMove} canMove={!outcome && !busy && par !== undefined && !problem} onPlay={play} />}
      head={head}
      prompt={
        outcome ? (
          <p className={`prompt ${outcome.result === 'easy' || outcome.result === 'good' ? 'verdict-right' : outcome.result === 'slower' ? 'verdict-found' : 'verdict-wrong'}`}>{RESULT_NAMES[outcome.result]}</p>
        ) : (
          <p className="prompt">{sideName(winner)} to move and mate</p>
        )
      }
    >
      <section className="panel">
        {!outcome && (
          <>
            {par !== undefined && limits && (
              <p className="digits">
                Move {moves + 1} · par {par} · Good up to {limits.good}, solved up to {limits.slower}
              </p>
            )}
            {busy && <p className="muted">{par === undefined ? 'Asking the tablebase for par…' : 'The tablebase is choosing the defense…'}</p>}
            {problem && (
              <div className="problem" role="alert">
                <p>{problem}</p>
                <div className="actions">
                  <button type="button" onClick={() => retry.current?.()}>
                    Try again
                  </button>
                </div>
              </div>
            )}
            <div className="actions">
              <button type="button" className="quiet" onClick={giveUp} disabled={par === undefined || busy}>
                I don&apos;t know
              </button>
              <button type="button" className="quiet" onClick={onSkip}>
                Skip
              </button>
            </div>
          </>
        )}
        {outcome && (
          <>
            <p className="digits">
              {outcome.result === 'unknown'
                ? `Par is ${outcome.par} moves.`
                : `${outcome.moves} ${outcome.moves === 1 ? 'move' : 'moves'} against a par of ${outcome.par}${outcome.moves > 0 ? `, ${seconds(outcome.ms / outcome.moves)} a move` : ''}${outcome.note ? `: ${outcome.note}` : ''}.`}
            </p>
            {line && (
              <>
                <p className="moves solution">{written(line.text)}</p>
                <div className="actions">
                  <button type="button" className="quiet" onClick={() => step(-1)} disabled={line.at === 0}>
                    Back
                  </button>
                  <button type="button" className="quiet" onClick={() => step(1)} disabled={line.at === line.positions.length - 1}>
                    Forward
                  </button>
                </div>
              </>
            )}
            {problem && <p className="problem">{problem}</p>}
            <div className="actions">
              <button type="button" onClick={onNext} disabled={busy}>
                Next
              </button>
              {!line && (outcome.result === 'failed' || outcome.result === 'slower') && (
                <button type="button" className="quiet" onClick={showLine} disabled={busy}>
                  Show the tablebase&apos;s line
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </Stage>
  );
}
