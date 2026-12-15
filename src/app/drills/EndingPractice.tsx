// An ending in Practice. The first try at a position goes as in the routine:
// you play the winning side, the tablebase answers with the defense that
// resists longest, and your moves are counted against par. Every move made is
// kept as a line, and any position of it can be returned to at any time.
// Looking back does not end the try, but a move taken back does: making
// another move where one was already made opens a new line, and before the
// try has its result that makes it a failed one. Once the try is over the
// position is there to explore: from any position either side can be given
// another move. A move of yours is still answered: by the reply already on
// the line, or else by the best defense. Nothing is recorded, so there is
// nothing to give up or skip. The solution, the shortest mate from the start,
// can be asked for until the position is solved in as few moves; asked for
// before the position is solved, it makes the try a failed one. The next
// position can be asked for once the try is over.

import type { NormalMove } from 'chessops/types';
import { parseUci } from 'chessops/util';
import { useEffect, useMemo, useReducer, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Routine } from '../../core/config/schema.ts';
import { bestDefense, outlookOf, parOf, shortestMate, verdictOf } from '../../core/drills/ending.ts';
import { endingLimits, gradeEnding } from '../../core/drills/grading.ts';
import type { EndingResult } from '../../core/drills/grading.ts';
import { Lines } from '../../core/drills/lines.ts';
import type { TableAnswer, Tablebase } from '../../core/drills/tablebase.ts';
import { useMoveText } from '../moveText.ts';
import { ENDING_NAMES, tryText } from './endingText.ts';
import { Navigator, PlayBoard, Stage, clockText, keysOfText, sideName, useKeys, useLasting, useTick } from './shared.tsx';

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
  head?: (clock: string, controls: ReactNode) => ReactNode;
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
  /** The position the try ended on. */
  at: number;
}

/** Everything that changes while a position is on the board. It is changed in place and the screen is then drawn again. */
interface Play {
  lines: Lines;
  /** The position on the board. */
  at: number;
  par?: number;
  /** Whether the first try is still on. */
  trying: boolean;
  /** The moves made in a try that the solution was asked for. */
  triedMoves?: number;
  outcome?: Outcome;
  /** Whether the solution is among the lines. */
  solutionShown?: boolean;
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
  play.current ??= { lines: new Lines(fen), at: 0, trying: true, waiting: 'par', answers: new Map(), thinking: { since: performance.now(), ms: 0 } };
  const now = play.current;
  const slow = useLasting(now.waiting !== undefined);
  const { lines } = now;
  const winner = useMemo(() => lines.position(0).turn, [lines]);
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

  /** The end of the line that stepping forward follows from a position. */
  const endOf = (from: number): number => {
    let to = from;
    for (let next = lines.node(to).next; next !== undefined; next = lines.node(to).next) to = next;
    return to;
  };

  /** Ends the first try where the solution is asked for; its result follows. */
  const leaveTry = () => {
    if (!now.trying) return;
    now.thinking.ms = spent();
    now.triedMoves = lines.moves(endOf(now.at));
    now.trying = false;
  };

  /** Ends the first try with its result. Later calls change nothing: the first reason stands. */
  const finish = (result: EndingResult, moves: number, note: string) => {
    if (!now.trying) return;
    now.trying = false;
    now.outcome = { result, moves, ms: Math.round(now.thinking.ms), note, at: now.at };
    onResult(result, now.outcome.ms);
  };

  const move = (made: NormalMove) => {
    if (now.par === undefined || now.waiting !== undefined) return;
    const { par } = now;
    const from = lines.node(now.at);
    const byWinner = lines.position(from.id).turn === winner;
    if (now.trying) {
      now.thinking.ms += performance.now() - now.thinking.since;
      now.thinking.since = performance.now();
    }
    // How far the try had come, and whether a move was already made from here.
    const reached = lines.moves(endOf(from.id));
    const madeBefore = from.children.length;
    const id = lines.add(from.id, made);
    if (id === undefined) return;
    now.at = id;
    // Another move where one was already made is a move taken back: before the try has its result, it fails the try.
    if (madeBefore > 0 && from.children.length > madeBefore) finish('failed', reached, 'move taken back');
    const after = lines.position(id);
    const count = lines.moves(id);
    if (after.isEnd()) {
      if (after.isCheckmate()) finish(gradeEnding({ solved: true, moves: count, par, ms: now.thinking.ms }, rules), count, '');
      else finish('failed', count, after.isStalemate() ? 'stalemate' : 'draw');
      return redraw();
    }
    // A move made for the defender is answered by you.
    if (!byWinner) return redraw();
    // On a line already explored the defender stays on it: the reply made or visited last is played again.
    const known = lines.node(id).next;
    if (known !== undefined) {
      now.at = known;
      return redraw();
    }
    if (count >= endingLimits(par, rules).slower) finish('failed', count, 'too many moves');
    ask(
      'reply',
      () => probe(lines.node(id).fen),
      (answer) => {
        if (verdictOf(answer) === 'thrown') finish('failed', count, 'the win is gone');
        const reply = bestDefense(answer);
        const replyMove = reply && (parseUci(reply.uci) as NormalMove | undefined);
        const next = replyMove && lines.add(id, replyMove);
        if (!replyMove || next === undefined) return finish('failed', count, 'the tablebase gave no reply');
        if (now.at === id) now.at = next;
        if (after.board.occupied.has(replyMove.to)) finish('failed', count, 'lost a piece');
        now.thinking.since = performance.now();
      },
    );
  };

  /** Goes to a position of the lines. Looking back does not end the try; a move taken back does. */
  const go = (id: number) => {
    if (now.waiting !== undefined || id === now.at) return;
    now.at = id;
    lines.follow(id);
    redraw();
  };
  const step = (by: -1 | 1) => {
    const to = by < 0 ? lines.node(now.at).parent : lines.node(now.at).next;
    if (to !== undefined) go(to);
  };
  /** Goes to the end of the line that stepping forward follows. */
  const toEnd = () => go(endOf(now.at));

  /**
   * Adds the solution, the shortest mate from the start, as a line, and goes to the start, from where
   * stepping forward follows it. Asked for before the position is solved, it makes the try a failed one.
   */
  const showSolution = () => {
    if (now.par === undefined || now.solutionShown || now.waiting !== undefined) return;
    if (!now.outcome) {
      leaveTry();
      now.outcome = { result: 'failed', moves: now.triedMoves ?? 0, ms: Math.round(now.thinking.ms), note: 'solution shown', at: -1 };
      onResult('failed', now.outcome.ms);
    }
    ask(
      'line',
      () => shortestMate(fen, { probe }),
      (ucis) => {
        let at = 0;
        for (const uci of ucis) {
          const next = lines.add(at, parseUci(uci) as NormalMove);
          if (next === undefined) break;
          at = next;
        }
        now.solutionShown = true;
        now.at = 0;
        lines.follow(at);
      },
    );
  };

  const limited = limitSeconds !== undefined;
  useTick(250, now.trying);
  useEffect(() => {
    if (!now.trying || limitSeconds === undefined || now.par === undefined || now.waiting !== undefined) return;
    if (spent() < limitSeconds * 1000) return;
    now.thinking.ms = spent();
    finish('failed', lines.moves(now.at), 'time is up');
    redraw();
  });

  const node = lines.node(now.at);
  const shown = useMemo(() => lines.position(node.id), [lines, node.id]);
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
  const tokens = lines.text();
  // The solution belongs to the position as a whole, wherever the board stands: it is offered until it is
  // among the lines, unless the try found a mate in as few moves.
  const needed = !outcome || outcome.result === 'failed' || (now.par !== undefined && outcome.moves > now.par);
  const offered = !now.solutionShown && needed && (now.par !== undefined || now.waiting === 'par');

  return (
    <Stage
      board={
        <PlayBoard
          pos={shown}
          orientation={winner}
          lastMove={keysOfText(node.uci)}
          canMove={!busy && now.par !== undefined && !ended && !(now.trying && now.problem !== undefined)}
          onPlay={move}
        />
      }
      // The buttons are there from the start, so that nothing moves when the first move is made.
      under={<Navigator atStart={node.parent === undefined} atEnd={node.next === undefined} disabled={busy} onStart={() => go(0)} onBack={() => step(-1)} onForward={() => step(1)} onEnd={toEnd} />}
      head={head?.(
        limited ? clockText(limitSeconds - spent() / 1000) : clockText(Math.floor(spent() / 1000)),
        // The next position is offered once the try is over, or where the position cannot be played at all.
        (!now.trying || now.problem !== undefined) && (
          <button type="button" onClick={onNext}>
            Next
          </button>
        ),
      )}
      prompt={
        outcome ? (
          <p className={`prompt ${RESULT_TONES[outcome.result]}`}>{RESULT_NAMES[outcome.result]}</p>
        ) : (
          <p className="prompt">{sideName(winner)} to move</p>
        )
      }
    >
      <section className="panel">
        {outcome && now.par !== undefined && <p className="digits">{tryText({ ...outcome, shortest: now.par })}</p>}
        {/* Where the try itself ended in mate or a draw, its result has said so already. */}
        {exploring && now.par !== undefined && !(ended && outcome?.at === node.id) && <p className="digits">{standing}</p>}
        {slow && <p className="muted">{now.waiting === 'par' ? 'Asking the tablebase for the shortest mate…' : now.waiting === 'line' ? 'Asking the tablebase for the solution…' : 'The tablebase is choosing the defense…'}</p>}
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
            {tokens.map((token, index) =>
              token.node === undefined ? (
                <span key={index}>{token.text}</span>
              ) : (
                <button type="button" key={index} className={token.node === now.at ? 'chosen' : undefined} aria-current={token.node === now.at} onClick={() => go(token.node!)}>
                  {written(token.text)}
                </button>
              ),
            )}
          </p>
        )}
        {offered && (
          <div className="actions">
            <button type="button" className="quiet" onClick={showSolution} disabled={busy || now.par === undefined}>
              Show solution
            </button>
          </div>
        )}
      </section>
    </Stage>
  );
}
