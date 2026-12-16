// Win material: Calculation's written-line protocol on puzzles that win
// material in two moves. The puzzle's first move is right, and so is any
// other first move after which the engine still sees the advantage the
// routine asks for: a position may have more than one good start. Against the
// puzzle's own reply to its own move the puzzle's second move is right;
// against every other reply an engine judges the answer: it holds if you keep
// at least that advantage.

import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { legalMoves } from '../chess/position.ts';
import { resolveHop, sameSquares } from './calc.ts';
import type { FindTask, PlanCheck, PlanNode } from './calc.ts';

/** An engine's verdict on a position, from the side to move: centipawns, or moves to mate (negative when it is mated). */
export type Score = { cp: number } | { mate: number };

export interface Engine {
  evaluate(fen: string, seconds: number): Promise<Score>;
}

export interface MaterialRules {
  /** The engine's time for each reply. */
  seconds: number;
  /** The advantage that has to remain, in pawns. */
  minPawns: number;
}

/** The puzzle's line: your move, the reply, your second move. */
export interface MaterialLine {
  first: NormalMove;
  reply: NormalMove;
  second: NormalMove;
}

const same = (a: NormalMove, b: NormalMove): boolean => a.from === b.from && a.to === b.to && a.promotion === b.promotion;

/** Whether the side that has just moved keeps the winning advantage in this position. */
export async function holds(engine: Engine, after: Position, rules: MaterialRules): Promise<boolean> {
  if (after.isCheckmate()) return true;
  if (legalMoves(after).length === 0 || after.isInsufficientMaterial()) return false;
  const score = await engine.evaluate(makeFen(after.toSetup()), rules.seconds);
  if ('mate' in score) return score.mate < 0;
  return -score.cp >= rules.minPawns * 100;
}

/** Whether an answer to a reply is right: the puzzle's move against the puzzle's reply, the engine's verdict against any other. */
export async function answerHolds(pos: Position, answer: NormalMove, isPuzzleReply: boolean, line: MaterialLine, engine: Engine, rules: MaterialRules): Promise<boolean> {
  const after = pos.clone();
  after.play(answer);
  if (isPuzzleReply) return same(answer, line.second) || after.isCheckmate();
  return holds(engine, after, rules);
}

/** Checks a written line for a win of material against every legal reply. */
export async function checkMaterial(
  start: Position,
  plan: PlanNode,
  line: MaterialLine,
  engine: Engine,
  rules: MaterialRules,
  onProgress?: (done: number, of: number) => void,
): Promise<PlanCheck> {
  const first = plan.move && resolveHop(start, plan.move);
  if (!first) return { missed: true, why: 'first', path: [] };
  const firstSan = makeSan(start, first);
  const after = start.clone();
  after.play(first);
  // Another first move than the puzzle's is right when it keeps the advantage too.
  const puzzleFirst = same(first, line.first);
  if (!puzzleFirst && !(await holds(engine, after, rules))) return { missed: true, why: 'first', path: [firstSan] };
  const replies = legalMoves(after);
  const finds: FindTask[] = [];
  let done = 0;
  for (const reply of replies) {
    onProgress?.(done++, replies.length);
    const next = after.clone();
    next.play(reply);
    const path = [firstSan, makeSan(after, reply)];
    const isPuzzleReply = puzzleFirst && same(reply, line.reply);
    const own = plan.specific.find((item) => sameSquares(after, item.reply, reply));
    const written = own ? own.node.move : plan.general?.move;
    const answer = written && resolveHop(next, written);
    const ok = answer !== undefined && (await answerHolds(next, answer, isPuzzleReply, line, engine, rules));
    if (ok) continue;
    // An answer written for this reply has to work; a general answer that does not fit leaves the reply unanswered.
    const task: FindTask = { pos: next, moves: 1, path, ...(isPuzzleReply ? { puzzle: true } : {}) };
    if (own) return { missed: true, why: 'line', path: answer ? [...path, makeSan(next, answer)] : path, repair: task };
    finds.push(task);
  }
  onProgress?.(replies.length, replies.length);
  return { missed: false, finds };
}
