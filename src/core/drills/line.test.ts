import { parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { describe, expect, it } from 'vitest';
import { Line } from './line.ts';

const START = '7k/1Q6/5K2/8/8/8/8/8 w - - 0 1';
const move = (uci: string): NormalMove => parseUci(uci) as NormalMove;
/** Plays moves one after the other and gives the position reached. */
const play = (line: Line, from: number, ...ucis: string[]): number => ucis.reduce((at, uci) => line.add(at, move(uci))!, from);
const written = (line: Line): string => line.text().map((token) => token.text).join(' ');

describe('the line of a position being explored', () => {
  it('is written with its move numbers and signs', () => {
    const line = new Line(START);
    const end = play(line, 0, 'f6g6', 'h8g8', 'b7b8');
    expect(written(line)).toBe('1. Kg6 Kg8 2. Qb8#');
    expect(line.position(end).isCheckmate()).toBe(true);
    expect(end).toBe(3);
    expect(line.end).toBe(3);
    expect(line.text().map((token) => token.node)).toEqual([1, 2, 3]);
    expect(line.moves(end)).toBe(2);
    expect(line.moves(1)).toBe(1);
    expect(line.moves(0)).toBe(0);
  });

  it('keeps what followed a move that is made again, and refuses one the rules do not allow', () => {
    const line = new Line(START);
    play(line, 0, 'f6g6', 'h8g8', 'b7b8');
    expect(play(line, 0, 'f6g6')).toBe(1);
    expect(play(line, 1, 'h8g8')).toBe(2);
    expect(written(line)).toBe('1. Kg6 Kg8 2. Qb8#');
    expect(line.add(0, move('f6f8'))).toBeUndefined();
    expect(line.add(1, move('h8h7'))).toBeUndefined();
    expect(written(line)).toBe('1. Kg6 Kg8 2. Qb8#');
  });

  it('puts another move in the place of the one made before, and drops what followed', () => {
    const line = new Line(START);
    play(line, 0, 'f6g6', 'h8g8', 'b7b8');
    // Another move for the defender is not possible here, so another for the winner on its second move.
    expect(play(line, 2, 'b7a7')).toBe(3);
    expect(written(line)).toBe('1. Kg6 Kg8 2. Qa7');
    // Another first move ends the line there.
    expect(play(line, 0, 'b7a7')).toBe(1);
    expect(written(line)).toBe('1. Qa7');
    expect(line.end).toBe(1);
    expect(play(line, 1, 'h8g8', 'f6g6')).toBe(3);
    expect(written(line)).toBe('1. Qa7 Kg8 2. Kg6');
  });

  it('numbers a line that Black starts', () => {
    const line = new Line('8/8/8/8/8/5k2/1q6/7K b - - 0 1');
    play(line, 0, 'f3g3', 'h1g1', 'b2b1');
    expect(written(line)).toBe('1... Kg3 2. Kg1 Qb1#');
    play(line, 2, 'b2g2');
    expect(written(line)).toBe('1... Kg3 2. Kg1 Qg2#');
  });
});
