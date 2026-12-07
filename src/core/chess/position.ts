import { Chess, IllegalSetup, isImpossibleCheck } from 'chessops/chess';
import type { Position } from 'chessops/chess';
import { InvalidFen, parseFen } from 'chessops/fen';
import type { NormalMove, Role } from 'chessops/types';

export type FenResult = { pos: Chess; error?: undefined } | { pos?: undefined; error: string };

const FEN_ERRORS: Record<string, string> = {
  [InvalidFen.Fen]: 'it is not a FEN',
  [InvalidFen.Board]: 'the piece placement cannot be read',
  [InvalidFen.Turn]: 'the side to move must be w or b',
  [InvalidFen.Castling]: 'the castling rights cannot be read',
  [InvalidFen.EpSquare]: 'the en passant square cannot be read',
  [InvalidFen.Halfmoves]: 'the halfmove clock must be a number',
  [InvalidFen.Fullmoves]: 'the move number must be a number',
  [IllegalSetup.Empty]: 'the board is empty',
  [IllegalSetup.Kings]: 'each side must have exactly one king',
  [IllegalSetup.OppositeCheck]: 'the side that is not to move is in check',
  [IllegalSetup.PawnsOnBackrank]: 'a pawn stands on the first or last rank',
};

/** Reads a FEN with all six fields into a position that the rules of chess allow. */
export function positionFromFen(fen: string): FenResult {
  if (fen.split(' ').length !== 6 || fen !== fen.trim()) {
    return { error: 'a FEN has six fields separated by single spaces' };
  }
  const setup = parseFen(fen);
  if (setup.isErr) return { error: FEN_ERRORS[setup.error.message] ?? setup.error.message };
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) return { error: FEN_ERRORS[pos.error.message] ?? pos.error.message };
  if (isImpossibleCheck(pos.value)) return { error: 'the king is in a check that no move could have given' };
  return { pos: pos.value };
}

const PROMOTIONS: Role[] = ['queen', 'knight', 'rook', 'bishop'];

/** Every legal move of the side to move. Castling is the king moving onto its rook. */
export function legalMoves(pos: Position): NormalMove[] {
  const moves: NormalMove[] = [];
  for (const [from, dests] of pos.allDests()) {
    const pawn = pos.board.pawn.has(from);
    for (const to of dests) {
      if (pawn && (to < 8 || to >= 56)) {
        for (const promotion of PROMOTIONS) moves.push({ from, to, promotion });
      } else {
        moves.push({ from, to });
      }
    }
  }
  return moves;
}

/** The position with the first four FEN fields only: the same for two positions that differ in move counters alone. */
export const positionKey = (fen: string): string => fen.split(' ').slice(0, 4).join(' ');
