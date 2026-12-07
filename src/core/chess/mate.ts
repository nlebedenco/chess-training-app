// A full-width mate solver for short mates (one to three moves). It tries every
// move and every reply, so its answer is certain; it knows nothing of draws by
// repetition or the 50-move rule, which cannot arise in so few moves.

import type { Position } from 'chessops/chess';
import type { NormalMove } from 'chessops/types';
import { legalMoves } from './position.ts';

const after = (pos: Position, move: NormalMove): Position => {
  const next = pos.clone();
  next.play(move);
  return next;
};

/**
 * For a position whose side to move is the defender: whether it is mated now,
 * or will be within `moves` further moves of the attacker whatever it replies.
 */
export function isMatedWithin(pos: Position, moves: number): boolean {
  const replies = legalMoves(pos);
  if (replies.length === 0) return pos.isCheck();
  if (moves === 0) return false;
  return replies.every((reply) => canMateWithin(after(pos, reply), moves));
}

/** Whether the side to move can force mate in at most `moves` moves of its own. */
export function canMateWithin(pos: Position, moves: number): boolean {
  return legalMoves(pos).some((move) => matesWithin(pos, move, moves));
}

/** Whether this move mates, or forces mate, in at most `moves` moves counting itself. */
export function matesWithin(pos: Position, move: NormalMove, moves: number): boolean {
  const next = after(pos, move);
  if (moves === 1 && !next.isCheck()) return false; // only a check can mate at once
  return isMatedWithin(next, moves - 1);
}

/** Every first move that forces mate in at most `moves` moves. */
export function matingMoves(pos: Position, moves: number): NormalMove[] {
  return legalMoves(pos).filter((move) => matesWithin(pos, move, moves));
}

/** A reply to which the attacker has no mate within `moves` moves, if there is one. */
export function refutation(pos: Position, moves: number): NormalMove | undefined {
  if (moves === 0) return undefined;
  return legalMoves(pos).find((reply) => !canMateWithin(after(pos, reply), moves));
}
