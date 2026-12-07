// A position's solution, as text and as moves to play.

import { Chess } from 'chessops/chess';
import type { Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { isNormal } from 'chessops/types';
import type { NormalMove } from 'chessops/types';
import { positionFromFen } from '../chess/position.ts';
import type { MoveNode } from '../pgn/movetext.ts';
import type { StoredPosition } from './readSet.ts';

/** The position a record starts from: its FEN, or the starting position for an opening line. */
export function startOf(position: Pick<StoredPosition, 'fen'>): Chess {
  if (position.fen === undefined) return Chess.default();
  const parsed = positionFromFen(position.fen);
  if (parsed.error !== undefined) throw new Error(`a stored position has an unreadable FEN: ${parsed.error}`);
  return parsed.pos;
}

/** The legal move that this notation means in this position, if there is one. */
export function moveOf(pos: Position, san: string): NormalMove | undefined {
  const move = parseSan(pos, san);
  return move && isNormal(move) ? move : undefined;
}

/** The moves of the main line, each with the position it is played in. */
export function mainLine(position: Pick<StoredPosition, 'fen' | 'moves'>): { before: Chess; move: NormalMove; san: string }[] {
  const pos = startOf(position);
  const line: { before: Chess; move: NormalMove; san: string }[] = [];
  for (const node of position.moves) {
    const move = moveOf(pos, node.san);
    if (!move) break;
    line.push({ before: pos.clone(), move, san: node.san });
    pos.play(move);
  }
  return line;
}

/** The solution in normal notation with move numbers, variations in parentheses and comments in braces. */
export function solutionText(position: Pick<StoredPosition, 'fen' | 'moves' | 'comments'>): string {
  const start = startOf(position);
  const write = (moves: readonly MoveNode[], fullmove: number, white: boolean): string[] => {
    const parts: string[] = [];
    // A black move gets its number when it opens a line or follows a comment or a variation.
    let needsNumber = true;
    for (const node of moves) {
      if (white) parts.push(`${fullmove}.`);
      else if (needsNumber) parts.push(`${fullmove}...`);
      needsNumber = false;
      parts.push(node.san);
      for (const comment of node.comments) parts.push(`{ ${comment.trim()} }`);
      // A variation stands in place of the move it is written after, so it starts at that move's number.
      for (const variation of node.variations) parts.push(`(${write(variation, fullmove, white).join(' ')})`);
      if (node.comments.length > 0 || node.variations.length > 0) needsNumber = true;
      if (!white) fullmove += 1;
      white = !white;
    }
    return parts;
  };
  const lead = position.comments.map((comment) => `{ ${comment.trim()} }`);
  return [...lead, ...write(position.moves, start.fullmoves, start.turn === 'white')].join(' ');
}

/**
 * Whether a move played in a drill is the right one: the solution's move, or
 * any move that mates at once, since a mate is never a wrong answer.
 */
export function acceptsMove(before: Position, expected: NormalMove, played: NormalMove): boolean {
  if (played.from === expected.from && played.to === expected.to && played.promotion === expected.promotion) return true;
  if (!before.isLegal(played)) return false;
  const after = before.clone();
  after.play(played);
  return after.isCheckmate();
}

/** Whether the first move of the solution gives check. */
export function firstMoveChecks(position: Pick<StoredPosition, 'fen' | 'moves'>): boolean {
  const first = mainLine(position)[0];
  if (!first) return false;
  const after = first.before.clone();
  after.play(first.move);
  return after.isCheck();
}
