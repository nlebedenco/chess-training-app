import { describe, expect, it } from 'vitest';
import { withFigurines } from './notation.ts';

/** The symbols without the mark that follows each one. */
const plain = (text: string): string => withFigurines(text).replaceAll('︎', '');

describe('figurine notation', () => {
  it('writes each piece as its symbol', () => {
    expect(plain('Kg1 Qd4 Ra1 Bc4 Nf3')).toBe('♚g1 ♛d4 ♜a1 ♝c4 ♞f3');
  });

  it('keeps captures, checks and the square or file that tells two pieces apart', () => {
    expect(plain('Nbd2 R1e2 Qh4xe1 Bxf7+ Qxh7#')).toBe('♞bd2 ♜1e2 ♛h4xe1 ♝xf7+ ♛xh7#');
  });

  it('writes the piece a pawn becomes, and leaves pawn moves and castling alone', () => {
    expect(plain('e4 exd5 e8=Q+ bxa1=N O-O O-O-O')).toBe('e4 exd5 e8=♛+ bxa1=♞ O-O O-O-O');
  });

  it('reads a whole solution with numbers, variations and comments', () => {
    expect(plain('1. Nf3 Nf6 2. c4 (2. Bg5 { Not Be2. }) 2... e6')).toBe('1. ♞f3 ♞f6 2. c4 (2. ♝g5 { Not ♝e2. }) 2... e6');
  });

  it('leaves words alone', () => {
    const words = 'Black is lost. Be careful: no Queen, Rook or Knight helps. Round 3, Board 2.';
    expect(withFigurines(words)).toBe(words);
  });

  it('marks each symbol to be drawn as text', () => {
    expect(withFigurines('Nf3')).toBe('♞︎f3');
  });
});
