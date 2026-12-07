import { makeSan, parseSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { expect, test } from 'vitest';
import { canMateWithin, isMatedWithin, matesWithin, matingMoves, refutation } from './mate.ts';
import { legalMoves, positionFromFen } from './position.ts';

const position = (fen: string) => {
  const { pos, error } = positionFromFen(fen);
  if (!pos) throw new Error(error);
  return pos;
};
const sans = (fen: string, moves: number) => {
  const pos = position(fen);
  return matingMoves(pos, moves).map((move) => makeSan(pos, move)).sort();
};

test('finds every mate in 1', () => {
  expect(sans('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 1)).toEqual(['Rd8#']);
  expect(sans('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', 1)).toEqual(['Qe8#', 'Qf8#', 'Qg7#', 'Qh7#']);
  expect(sans('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 1)).toEqual([]);
});

test('a mate by promotion is found with the piece that mates', () => {
  // Promoting to a queen or a rook mates along the last rank; a knight or bishop does not.
  expect(sans('7k/3P2pp/8/8/8/8/8/6K1 w - - 0 1', 1)).toEqual(['d8=Q#', 'd8=R#']);
});

test('finds the one first move of a mate in 2', () => {
  const fen = '7k/8/5K2/8/8/8/8/6R1 w - - 0 1';
  expect(sans(fen, 1)).toEqual([]);
  expect(sans(fen, 2)).toEqual(['Kf7']);
});

test('finds a mate in 3 that is no mate in 2', () => {
  const fen = '8/8/2k5/7R/6R1/8/8/2K5 w - - 0 1';
  expect(canMateWithin(position(fen), 2)).toBe(false);
  expect(sans(fen, 3)).toEqual(['Rg6+']);
});

test('stalemate is not mate', () => {
  // After Qc7 the king in the corner has no move and is not in check.
  const pos = position('k7/8/1K6/8/8/8/8/2Q5 w - - 0 1');
  const stalemating = parseSan(pos, 'Qc7') as NormalMove;
  expect(matesWithin(pos, stalemating, 1)).toBe(false);
  expect(matesWithin(pos, stalemating, 3)).toBe(false);
});

test('names a reply that refutes a wrong first move', () => {
  const pos = position('7k/8/5K2/8/8/8/8/6R1 w - - 0 1');
  pos.play(parseSan(pos, 'Rg5') as NormalMove);
  expect(isMatedWithin(pos, 1)).toBe(false);
  const reply = refutation(pos, 1);
  expect(reply && makeSan(pos, reply)).toBe('Kh7');
});

test('lists promotions as four moves and castling once', () => {
  expect(legalMoves(position('8/3P4/8/8/8/8/8/k5K1 w - - 0 1')).filter((move) => move.promotion)).toHaveLength(4);
  const pos = position('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1');
  const castles = legalMoves(pos).map((move) => makeSan(pos, move)).filter((san) => san.startsWith('O-O'));
  expect(castles.sort()).toEqual(['O-O', 'O-O-O']);
});

test('refuses a FEN that is no legal position', () => {
  expect(positionFromFen('8/8/8/3k4/8/8/8/KQ6 w - -').error).toMatch(/six fields/);
  expect(positionFromFen('8/8/8/8/8/8/8/KQ6 w - - 0 1').error).toMatch(/one king/);
  expect(positionFromFen('3k4/8/8/8/8/8/8/K2Q4 w - - 0 1').error).toMatch(/not to move is in check/);
  expect(positionFromFen('P2k4/8/8/8/8/8/8/K7 w - - 0 1').error).toMatch(/pawn/);
  expect(positionFromFen('8/8/9/3k4/8/8/8/KQ6 w - - 0 1').error).toMatch(/piece placement/);
});
