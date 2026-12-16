// Calculation: checking a written line against every reply. The written line
// is a tree: your move, one general answer to the replies, and specific
// answers to single replies. The mate solver decides what holds.

import type { Position } from 'chessops/chess';
import { normalizeMove } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role, Square } from 'chessops/types';
import { makeSquare, opposite } from 'chessops/util';
import { matesWithin, refutation } from '../chess/mate.ts';
import { legalMoves } from '../chess/position.ts';

/** A move as it is entered on a locked board: two squares, and the piece a pawn becomes. */
export interface Hop {
  from: Square;
  to: Square;
  promotion?: Role;
}

/** Your move at some point of the line, with your answers to the replies that follow it. */
export interface PlanNode {
  move?: Hop;
  /** The answer to every reply that has no answer of its own: the threat, or the mate that follows most replies. */
  general?: PlanNode;
  /** How many specific answers were written before the general one: the editor shows them in the order they were written. */
  generalAt?: number;
  specific: { reply: Hop; node: PlanNode }[];
}

export const emptyPlan = (): PlanNode => ({ specific: [] });

/** A reply that was left without a working answer: the mate has to be found now, on the board. */
export interface FindTask {
  /** The position after the reply, with you to move. */
  pos: Position;
  /** The moves you have left to mate. */
  moves: number;
  /** The moves that lead here. */
  path: string[];
  /** Win material: this is the reply the puzzle itself gives. */
  puzzle?: boolean;
}

export type PlanCheck =
  | {
      missed: true;
      /** `first`: the first move does not force the mate. `line`: a written line does not work. */
      why: 'first' | 'line';
      /** The moves up to and including the one that fails. */
      path: string[];
      /** The reply that refutes it. */
      refutation?: string;
      /** A written line that fails: the position where your move went wrong, with you to move, for the right one to be found. */
      repair?: FindTask;
    }
  | { missed: false; finds: FindTask[] };

/** The legal move these two squares mean in this position, if there is one. A promotion left open becomes a queen. */
export function resolveHop(pos: Position, hop: Hop): NormalMove | undefined {
  const promotes = pos.board.pawn.has(hop.from) && (hop.to < 8 || hop.to >= 56);
  const move = normalizeMove(pos, { from: hop.from, to: hop.to, ...(promotes ? { promotion: hop.promotion ?? 'queen' } : {}) }) as NormalMove;
  return pos.isLegal(move) ? move : undefined;
}

const PIECE_LETTERS: Record<Role, string> = { pawn: '', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' };

/**
 * A move written below an open reply, in normal notation: the position is not known there, so the pieces stand as the
 * moves that are known left them. `before` has the moves that lead to it, the two sides in turn, with nothing in the
 * place of an open reply. Whether it gives check is not known either and is not said. A move that could not be
 * played on that board is written with both its squares.
 */
export function openMoveText(start: Position, before: readonly (Hop | undefined)[], hop: Hop): string {
  const pos = start.clone();
  for (const known of before) {
    const move = known && resolveHop(pos, known);
    if (move) {
      pos.play(move);
      continue;
    }
    const piece = known && pos.board.take(known.from);
    if (known && piece) pos.board.set(known.to, piece);
    pos.epSquare = undefined;
    pos.turn = opposite(pos.turn);
  }
  const move = resolveHop(pos, hop);
  if (move) return makeSan(pos, move).replace(/[+#]$/, '');
  const role = pos.board.getRole(hop.from);
  return `${role ? PIECE_LETTERS[role] : ''}${makeSquare(hop.from)}–${makeSquare(hop.to)}`;
}

/** The number in front of a move, `ply` moves of either side after `start`: "1." for White's, "1..." for Black's. */
export function moveNumber(start: Position, ply: number): string {
  const white = (ply % 2 === 0) === (start.turn === 'white');
  const number = start.fullmoves + Math.floor((ply + (start.turn === 'white' ? 0 : 1)) / 2);
  return `${number}${white ? '.' : '...'}`;
}

/** Moves played from `start` as one line with their numbers: "1. Kf7 Kh7 2. Rh1#". */
export const numberedLine = (start: Position, sans: readonly string[]): string =>
  sans.map((san, ply) => (ply === 0 || (ply % 2 === 0) === (start.turn === 'white') ? `${moveNumber(start, ply)} ${san}` : san)).join(' ');

export const sameSquares = (pos: Position, hop: Hop, move: NormalMove): boolean => {
  const meant = normalizeMove(pos, { from: hop.from, to: hop.to }) as NormalMove;
  return meant.from === move.from && meant.to === move.to && (hop.promotion === undefined || move.promotion === undefined || hop.promotion === move.promotion);
};

type Walk = { ok: true; finds: FindTask[] } | { ok: false; atMove: boolean; path: string[]; refutation?: string; at: FindTask };

function walk(pos: Position, node: PlanNode, moves: number, path: string[]): Walk {
  // Where this move is played, should it be the one that fails.
  const at: FindTask = { pos, moves, path };
  const move = node.move && resolveHop(pos, node.move);
  if (!move) return { ok: false, atMove: true, path, at };
  const here = [...path, makeSan(pos, move)];
  const after = pos.clone();
  after.play(move);
  if (!matesWithin(pos, move, moves)) {
    const reply = refutation(after, moves - 1);
    return { ok: false, atMove: true, path: here, at, ...(reply ? { refutation: makeSan(after, reply) } : {}) };
  }
  const finds: FindTask[] = [];
  for (const reply of legalMoves(after)) {
    const next = after.clone();
    next.play(reply);
    const line = [...here, makeSan(after, reply)];
    const own = node.specific.find((item) => sameSquares(after, item.reply, reply));
    if (own) {
      // An answer written for this reply has to work.
      const result = walk(next, own.node, moves - 1, line);
      if (!result.ok) return { ...result, atMove: false };
      finds.push(...result.finds);
      continue;
    }
    const general = node.general ? walk(next, node.general, moves - 1, line) : undefined;
    if (general?.ok) finds.push(...general.finds);
    // A general answer that does not fit this reply leaves it unanswered; a line written beneath it that fails is a miss.
    else if (general && !general.atMove) return general;
    else finds.push({ pos: next, moves: moves - 1, path: line });
  }
  return { ok: true, finds };
}

/** Checks a written line for a mate in `moves` against every legal reply. */
export function checkPlan(pos: Position, plan: PlanNode, moves: number): PlanCheck {
  const result = walk(pos, plan, moves, []);
  if (result.ok) return { missed: false, finds: result.finds };
  // The first move itself failing is told apart from a line that fails further down.
  const first = result.atMove && result.path.length <= 1;
  return {
    missed: true,
    why: first ? 'first' : 'line',
    path: result.path,
    ...(result.refutation === undefined ? {} : { refutation: result.refutation }),
    // A wrong first move is answered by the solution; a line that fails further down is put right where it failed.
    ...(first ? {} : { repair: result.at }),
  };
}

/** For a mate found on the board: whether this move still mates in time, and the reply that resists if the mate is not there yet. */
export function findStep(pos: Position, move: NormalMove, moves: number): { ok: boolean; mate: boolean; reply?: NormalMove } {
  if (!matesWithin(pos, move, moves)) return { ok: false, mate: false };
  const after = pos.clone();
  after.play(move);
  if (after.isCheckmate()) return { ok: true, mate: true };
  const reply = legalMoves(after)[0];
  return { ok: true, mate: false, ...(reply ? { reply } : {}) };
}

/**
 * The line to show for a position that was calculated in full, ending with your move: the set's main line when
 * it begins with your first move, and otherwise the line you wrote, with a reply you answered by name first and
 * any other reply where there is none.
 */
export function lineToShow(pos: Position, plan: PlanNode, main: readonly NormalMove[], moves: number): NormalMove[] {
  const first = plan.move && resolveHop(pos, plan.move);
  if (!first) return [];
  const set = main[0];
  if (set && set.from === first.from && set.to === first.to && set.promotion === first.promotion) {
    const plies = Math.min(main.length, moves * 2 - 1);
    return main.slice(0, plies % 2 === 0 ? plies - 1 : plies);
  }
  const line: NormalMove[] = [];
  const at = pos.clone();
  let node: PlanNode | undefined = plan;
  for (let move: NormalMove | undefined = first; move; ) {
    line.push(move);
    at.play(move);
    const answered: PlanNode | undefined = node;
    const replies = legalMoves(at);
    move = undefined;
    for (const reply of [...(answered?.specific.map((item) => resolveHop(at, item.reply)) ?? []), ...replies]) {
      if (!reply || !answered) continue;
      const next: PlanNode | undefined = answered.specific.find((item) => sameSquares(at, item.reply, reply))?.node ?? answered.general;
      const after = at.clone();
      after.play(reply);
      const answer = next?.move && resolveHop(after, next.move);
      if (!answer) continue;
      line.push(reply);
      at.play(reply);
      node = next;
      move = answer;
      break;
    }
  }
  return line;
}
