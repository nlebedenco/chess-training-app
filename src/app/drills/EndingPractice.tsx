// An ending in Practice. The first try at a position goes as in the routine:
// you play the winning side, the tablebase answers with the defense that
// resists longest, and your moves are counted against par. The moves made
// are kept as one line, and any position of it can be returned to at any
// time. Looking back does not end the try, but a move taken back does:
// another move made where one was already made takes its place, what followed
// is dropped, and before the try has its result that makes it a failed one.
// Once the try is over the position is there to explore: from any position
// either side can be given another move. A move of yours is still answered:
// by the reply already on the line, or else by the best defense. Nothing is
// recorded, so there is nothing to give up or skip. A hint can be asked for
// in any position: it marks the piece of the best move, asked for again it
// shows the move as an arrow, and a third time it makes the move. Asked for
// before the try has its result, it makes the try a failed one. The next position can be asked for once the try
// is over.

import type { NormalMove } from 'chessops/types';
import { makeUci, parseUci } from 'chessops/util';
import { useEffect, useMemo, useReducer, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Routine } from '../../core/config/schema.ts';
import { bestAttack, bestDefense, outlookOf, parOf, verdictOf } from '../../core/drills/ending.ts';
import { endingLimits, gradeEnding } from '../../core/drills/grading.ts';
import type { EndingResult } from '../../core/drills/grading.ts';
import { Line } from '../../core/drills/line.ts';
import type { TableAnswer, Tablebase } from '../../core/drills/tablebase.ts';
import { positionSolved } from '../feedback.ts';
import { useMoveText } from '../moveText.ts';
import { ENDING_NAMES, tryText } from './endingText.ts';
import { AskedLine, Navigator, PlayBoard, Stage, clockText, hintDrawing, sideName, useKeys, useLasting, useTick } from './shared.tsx';
import type { HeadNote } from './shared.tsx';

export interface EndingPracticeProps {
  /** The position, with the winner to move. */
  fen: string;
  tablebase: Tablebase;
  rules: Routine['endings'];
  /** The seconds of thinking the first try may take; none when left out. */
  limitSeconds?: number | undefined;
  /**
   * The line above the drill, given the position's clock (the time of the first try, which stops when the try
   * is over) and the button for its right end, which asks for the next position once the try is over.
   */
  head?: (clock: string, controls: ReactNode, note?: HeadNote) => ReactNode;
  /** Called when the first try at the position has a result. */
  onResult: (result: EndingResult, ms: number) => void;
  /** Asks for another position. */
  onNext: () => void;
}

/** How the first try at a position went. */
interface Outcome {
  result: EndingResult;
  moves: number;
  /** Thinking time over all your moves. */
  ms: number;
  note: string;
  /** The position the try ended on, as FEN; empty where it did not end on the board. */
  end: string;
}

/** Everything that changes while a position is on the board. It is changed in place and the screen is then drawn again. */
interface Play {
  line: Line;
  /** The position on the board. */
  at: number;
  par?: number;
  /** Whether the first try is still on. */
  trying: boolean;
  /** The moves made in a try that a hint was asked for. */
  triedMoves?: number;
  outcome?: Outcome;
  /** The hint given for a position: its best move, and whether the whole move is shown. */
  hint?: { fen: string; move: NormalMove; whole: boolean };
  /** What the tablebase is being asked for; nothing when it is not being asked. */
  waiting?: string;
  problem?: string;
  retry?: () => void;
  /** What the tablebase has said, by position: no position is asked for twice. */
  answers: Map<string, TableAnswer>;
  thinking: { since: number; ms: number };
}

const RESULT_NAMES = ENDING_NAMES;
/** Each result's color, as a class: green, yellow, orange, red. */
const RESULT_TONES: Record<EndingResult, string> = { easy: 'result-good', good: 'result-fair', slower: 'result-slow', failed: 'result-failed', unknown: 'result-failed' };

export function EndingPractice({ fen, tablebase, rules, limitSeconds, head, onResult, onNext }: EndingPracticeProps) {
  const written = useMoveText();
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const play = useRef<Play>(undefined);
  play.current ??= { line: new Line(fen), at: 0, trying: true, waiting: 'par', answers: new Map(), thinking: { since: performance.now(), ms: 0 } };
  const now = play.current;
  const slow = useLasting(now.waiting !== undefined);
  const { line } = now;
  const winner = useMemo(() => line.position(0).turn, [line]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const probe = async (position: string): Promise<TableAnswer> => {
    const known = now.answers.get(position);
    if (known) return known;
    const answer = await tablebase.probe(position);
    now.answers.set(position, answer);
    return answer;
  };

  /** Asks the tablebase; a failure leaves the question to be asked again. */
  const ask = <T,>(what: string, question: () => Promise<T>, then: (answer: T) => void) => {
    now.waiting = what;
    delete now.problem;
    delete now.retry;
    redraw();
    question().then(
      (answer) => {
        if (!alive.current) return;
        delete now.waiting;
        then(answer);
        redraw();
      },
      (error: unknown) => {
        if (!alive.current) return;
        delete now.waiting;
        now.problem = error instanceof Error ? error.message : String(error);
        now.retry = () => ask(what, question, then);
        redraw();
      },
    );
  };

  useEffect(() => {
    ask(
      'par',
      () => probe(fen),
      (answer) => {
        const found = parOf(answer);
        if (found === undefined) now.problem = 'The tablebase does not call this position a win for the side to move, so it cannot be played.';
        else now.par = found;
        now.thinking.since = performance.now();
      },
    );
    // Once per position.
  }, []);

  /** The thinking time of the first try: it runs while the try is on and you are to move. The tablebase's time is not counted. */
  const spent = (): number => now.thinking.ms + (now.trying && now.waiting === undefined && now.par !== undefined ? performance.now() - now.thinking.since : 0);

  /** Ends the first try where a hint is asked for; its result follows. */
  const leaveTry = () => {
    if (!now.trying) return;
    now.thinking.ms = spent();
    now.triedMoves = line.moves(line.end);
    now.trying = false;
  };

  /** Ends the first try with its result. Later calls change nothing: the first reason stands. */
  const finish = (result: EndingResult, moves: number, note: string) => {
    if (!now.trying) return;
    now.trying = false;
    now.outcome = { result, moves, ms: Math.round(now.thinking.ms), note, end: line.node(now.at).fen };
    if (result !== 'failed' && result !== 'unknown') positionSolved();
    onResult(result, now.outcome.ms);
  };

  const move = (made: NormalMove) => {
    if (now.par === undefined || now.waiting !== undefined) return;
    const { par } = now;
    const from = line.node(now.at);
    const byWinner = line.position(from.id).turn === winner;
    if (now.trying) {
      now.thinking.ms += performance.now() - now.thinking.since;
      now.thinking.since = performance.now();
    }
    // How far the try had come, and the move already made from here, if any.
    const reached = line.moves(line.end);
    const madeBefore = from.id < line.end ? line.node(from.id + 1).uci : undefined;
    const id = line.add(from.id, made);
    if (id === undefined) return;
    now.at = id;
    delete now.hint;
    // Another move where one was already made takes its place, and what followed is gone. It is a move
    // taken back: before the try has its result, it fails the try.
    if (madeBefore !== undefined && madeBefore !== makeUci(made)) finish('failed', reached, 'move taken back');
    const after = line.position(id);
    const count = line.moves(id);
    if (after.isEnd()) {
      if (after.isCheckmate()) finish(gradeEnding({ solved: true, moves: count, par, ms: now.thinking.ms }, rules), count, '');
      else finish('failed', count, after.isStalemate() ? 'stalemate' : 'draw');
      return redraw();
    }
    // A move made for the defender is answered by you.
    if (!byWinner) return redraw();
    // Where the line goes on, the defender stays on it: the reply made before is played again.
    if (id < line.end) {
      now.at = id + 1;
      return redraw();
    }
    if (count >= endingLimits(par, rules).slower) finish('failed', count, 'too many moves');
    ask(
      'reply',
      () => probe(line.node(id).fen),
      (answer) => {
        if (verdictOf(answer) === 'thrown') finish('failed', count, 'the win is gone');
        const reply = bestDefense(answer);
        const replyMove = reply && (parseUci(reply.uci) as NormalMove | undefined);
        const next = replyMove && line.add(id, replyMove);
        if (!replyMove || next === undefined) return finish('failed', count, 'the tablebase gave no reply');
        if (now.at === id) now.at = next;
        if (after.board.occupied.has(replyMove.to)) finish('failed', count, 'lost a piece');
        now.thinking.since = performance.now();
      },
    );
  };

  /** Goes to a position of the line. Looking back does not end the try; a move taken back does. */
  const go = (id: number) => {
    if (now.waiting !== undefined || id === now.at || id < 0 || id > line.end) return;
    now.at = id;
    delete now.hint;
    redraw();
  };
  const step = (by: -1 | 1) => go(now.at + by);
  const toEnd = () => go(line.end);

  /**
   * Marks the piece of the best move in the position on the board: the move that mates soonest, or for the
   * defender the one that resists longest. Asked for again in the same position, it shows the move
   * as an arrow, and after that it makes the move. Asked for before the try has its result, it makes the try a failed one.
   */
  const giveHint = () => {
    const at = line.node(now.at);
    const pos = line.position(at.id);
    if (now.par === undefined || now.waiting !== undefined || pos.isEnd()) return;
    if (now.hint?.fen === at.fen) {
      if (now.hint.whole) return move(now.hint.move);
      now.hint.whole = true;
      return redraw();
    }
    if (!now.outcome) {
      leaveTry();
      now.outcome = { result: 'failed', moves: now.triedMoves ?? 0, ms: Math.round(now.thinking.ms), note: 'hint used', end: '' };
      onResult('failed', now.outcome.ms);
    }
    ask(
      'hint',
      () => probe(at.fen),
      (answer) => {
        const best = pos.turn === winner ? bestAttack(answer) : bestDefense(answer);
        const bestMove = best && (parseUci(best.uci) as NormalMove | undefined);
        if (bestMove) now.hint = { fen: at.fen, move: bestMove, whole: false };
      },
    );
  };

  const limited = limitSeconds !== undefined;
  useTick(250, now.trying);
  useEffect(() => {
    if (!now.trying || limitSeconds === undefined || now.par === undefined || now.waiting !== undefined) return;
    if (spent() < limitSeconds * 1000) return;
    now.thinking.ms = spent();
    finish('failed', line.moves(now.at), 'time is up');
    redraw();
  });

  const node = line.node(now.at);
  // The same number is another position once a move was put in the place of an earlier one.
  const shown = useMemo(() => line.position(node.id), [line, node.fen]);
  const ended = shown.isEnd();
  const exploring = !now.trying;
  // While exploring, each position visited is put to the tablebase once, for what it says of it.
  useEffect(() => {
    if (!exploring || ended || now.answers.has(node.fen)) return;
    probe(node.fen).then(
      () => alive.current && redraw(),
      () => undefined,
    );
  }, [exploring, ended, node.fen]);

  useKeys((key) => {
    if (key === 'ArrowLeft') step(-1);
    else if (key === 'ArrowRight') step(1);
    else if (key === 'Home') go(0);
    else if (key === 'End') toEnd();
  });

  const answer = now.answers.get(node.fen);
  const outlook = answer && !ended ? outlookOf(answer, shown.turn === winner) : undefined;
  const standing = shown.isCheckmate()
    ? 'Checkmate.'
    : shown.isStalemate()
      ? 'Stalemate: a draw.'
      : ended
        ? 'A draw: too few pieces are left to mate.'
        : `${sideName(shown.turn)} to move${!outlook ? '' : !outlook.won ? ' · forced draw' : outlook.mateIn === undefined ? ' · forced win' : ` · mate in ${outlook.mateIn}`}.`;
  const { outcome } = now;
  const busy = now.waiting !== undefined;
  const tokens = line.text();
  // A hint is for the position on the board, as long as there is a move to make in it.
  const hint = now.hint?.fen === node.fen ? now.hint : undefined;
  const offered = !ended && (now.par !== undefined || now.waiting === 'par');

  return (
    <Stage
      board={
        <PlayBoard
          pos={shown}
          orientation={winner}
          canMove={!busy && now.par !== undefined && !ended && !(now.trying && now.problem !== undefined)}
          {...hintDrawing(hint?.move, hint?.whole === true)}
          onPlay={move}
        />
      }
      head={head?.(
        limited ? clockText(limitSeconds - spent() / 1000) : clockText(Math.floor(spent() / 1000)),
        // The next position is offered once the try is over, or where the position cannot be played at all.
        (!now.trying || now.problem !== undefined) && (
          <button type="button" onClick={onNext}>
            Next
          </button>
        ),
        { text: `${sideName(winner)} to move` },
      )}
      // Nothing stands above the board: its room is kept, so that the board is where it is in the other drills.
      prompt={<AskedLine text="" />}
    >
      <section className="panel">
        {/* Right under the board: the two buttons that step through the moves at the left, then how it went, and Hint at the right. The buttons are there from the start, so that nothing moves when the first move is made. */}
        <div className="verdict-row">
          <Navigator atStart={node.id === 0} atEnd={node.id === line.end} disabled={busy} onBack={() => step(-1)} onForward={() => step(1)} />
          {outcome && <p className={`prompt ${RESULT_TONES[outcome.result]}`}>{RESULT_NAMES[outcome.result]}</p>}
          {offered && (
            <button type="button" className="quiet to-end" onClick={giveHint} disabled={busy || now.par === undefined}>
              Hint
            </button>
          )}
        </div>
        {outcome && now.par !== undefined && <p className="digits">{tryText({ ...outcome, shortest: now.par })}</p>}
        {/* Where the try itself ended in mate or a draw, its result has said so already. */}
        {exploring && now.par !== undefined && !(ended && outcome?.end === node.fen) && <p className="digits">{standing}</p>}
        {slow && <p className="muted">{now.waiting === 'par' ? 'Asking the tablebase for the shortest mate…' : now.waiting === 'hint' ? 'Asking the tablebase for a hint…' : 'The tablebase is choosing the defense…'}</p>}
        {now.problem !== undefined && (
          <div className="problem" role="alert">
            <p>{now.problem}</p>
            {now.retry && (
              <div className="actions">
                <button type="button" onClick={() => now.retry?.()}>
                  Try again
                </button>
              </div>
            )}
          </div>
        )}
        {tokens.length > 0 && (
          <p className="moves solution lines">
            {tokens.map((token) => (
              <button type="button" key={token.node} className={token.node === now.at ? 'chosen' : undefined} aria-current={token.node === now.at} onClick={() => go(token.node)}>
                {written(token.text)}
              </button>
            ))}
          </p>
        )}
      </section>
    </Stage>
  );
}
