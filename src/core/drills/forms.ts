// A position that returns for review is shown as stored, with colours
// swapped, or mirrored left to right, so that the pattern is learned rather
// than the picture. The solution is transformed with the position.

import { Board } from 'chessops/board';
import type { Position } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { SquareSet } from 'chessops/squareSet';
import type { Square } from 'chessops/types';
import { makeSquare, opposite, parseSquare } from 'chessops/util';
import { positionFromFen } from '../chess/position.ts';
import type { MoveNode } from '../pgn/movetext.ts';
import type { StoredPosition } from '../sets/readSet.ts';

/** How a position is shown: as stored when empty. */
export type Form = '' | 'swapped' | 'mirrored';

export const isForm = (value: string): value is Form => value === '' || value === 'swapped' || value === 'mirrored';

const mapSquare = (square: Square, form: Form): Square => (form === 'swapped' ? square ^ 56 : form === 'mirrored' ? square ^ 7 : square);

/** The forms a position can take. Swapping colours is always possible; mirroring needs a position without castling rights. */
export function formsFor(fen: string): Form[] {
  return fen.split(' ')[2] === '-' ? ['', 'swapped', 'mirrored'] : ['', 'swapped'];
}

export function transformFen(fen: string, form: Form): string {
  if (form === '') return fen;
  const setup = parseFen(fen).unwrap();
  const board = Board.empty();
  for (const [square, piece] of setup.board) {
    board.set(mapSquare(square, form), form === 'swapped' ? { ...piece, color: opposite(piece.color) } : piece);
  }
  let castlingRights = SquareSet.empty();
  for (const square of setup.castlingRights) castlingRights = castlingRights.with(mapSquare(square, form));
  return makeFen({
    ...setup,
    board,
    castlingRights,
    turn: form === 'swapped' ? opposite(setup.turn) : setup.turn,
    epSquare: setup.epSquare === undefined ? undefined : mapSquare(setup.epSquare, form),
  });
}

function transformMoves(moves: readonly MoveNode[], from: Position, to: Position, form: Form): MoveNode[] {
  const out: MoveNode[] = [];
  for (const node of moves) {
    const move = parseSan(from, node.san);
    if (!move || !('from' in move)) break;
    const mapped = { ...move, from: mapSquare(move.from, form), to: mapSquare(move.to, form) };
    // A variation stands in place of this move, so it starts from the position before it.
    const variations = node.variations.map((variation) => transformMoves(variation, from.clone(), to.clone(), form));
    from.play(move);
    // Comments name squares and moves of the stored form; they would mislead in another one.
    out.push({ san: makeSanAndPlay(to, mapped), variations, comments: [] });
  }
  return out;
}

/** The position in another form, with its solution and last move transformed. It keeps its Id. */
export function inForm(position: StoredPosition, form: Form): StoredPosition {
  if (form === '' || position.fen === undefined) return position;
  const fen = transformFen(position.fen, form);
  const from = positionFromFen(position.fen);
  const to = positionFromFen(fen);
  if (from.error !== undefined || to.error !== undefined) return position;
  const square = (name: string): string => makeSquare(mapSquare(parseSquare(name)!, form));
  return {
    ...position,
    fen,
    moves: transformMoves(position.moves, from.pos, to.pos, form),
    comments: [],
    ...(position.lastMove === undefined ? {} : { lastMove: square(position.lastMove.slice(0, 2)) + square(position.lastMove.slice(2, 4)) }),
  };
}

/** Picks the form for a review at random among those the position allows. */
export function pickForm(fen: string | undefined, random: () => number): Form {
  if (fen === undefined) return '';
  const forms = formsFor(fen);
  return forms[Math.floor(random() * forms.length)]!;
}
