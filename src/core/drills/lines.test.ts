import { parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { describe, expect, it } from 'vitest';
import { Lines } from './lines.ts';

const START = '7k/1Q6/5K2/8/8/8/8/8 w - - 0 1';
const move = (uci: string): NormalMove => parseUci(uci) as NormalMove;
/** Plays moves one after the other and gives the position reached. */
const play = (lines: Lines, from: number, ...ucis: string[]): number => ucis.reduce((at, uci) => lines.add(at, move(uci))!, from);
const written = (lines: Lines): string => lines.text().map((token) => token.text).join(' ');

describe('the lines of a position being explored', () => {
  it('write a line with its move numbers and signs', () => {
    const lines = new Lines(START);
    const end = play(lines, 0, 'f6g6', 'h8g8', 'b7b8');
    expect(written(lines)).toBe('1. Kg6 Kg8 2. Qb8#');
    expect(lines.position(end).isCheckmate()).toBe(true);
    expect(lines.path(end)).toEqual([0, 1, 2, 3]);
    expect(lines.moves(end)).toBe(2);
    expect(lines.moves(1)).toBe(1);
    expect(lines.moves(0)).toBe(0);
  });

  it('lead a move made before to the same place, and refuse one the rules do not allow', () => {
    const lines = new Lines(START);
    const first = play(lines, 0, 'f6g6');
    expect(play(lines, 0, 'f6g6')).toBe(first);
    expect(lines.node(0).children).toEqual([first]);
    expect(lines.add(0, move('b7b1'))).toBeDefined();
    expect(lines.add(0, move('f6f8'))).toBeUndefined();
    expect(lines.add(first, move('h8h7'))).toBeUndefined();
  });

  it('write another line in brackets after the move it replaces', () => {
    const lines = new Lines(START);
    play(lines, 0, 'f6g6', 'h8g8', 'b7b8');
    // Another move for the winner at the start, and after it another for the defender.
    const other = play(lines, 0, 'b7a7');
    play(lines, other, 'h8g8', 'f6g6');
    play(lines, other, 'h8g8', 'a7a1');
    expect(written(lines)).toBe('1. Kg6 ( 1. Qa7 Kg8 2. Kg6 ( 2. Qa1 ) ) 1... Kg8 2. Qb8#');
  });

  it('number a line that Black starts', () => {
    const lines = new Lines('8/8/8/8/8/5k2/1q6/7K b - - 0 1');
    play(lines, 0, 'f3g3', 'h1g1', 'b2b1');
    play(lines, 1, 'h1g1', 'b2g2');
    expect(written(lines)).toBe('1... Kg3 2. Kg1 Qb1# ( 2... Qg2# )');
  });

  it('tell whether a mate in so many moves is there, against the replies that count', () => {
    const lines = new Lines(START);
    // 1. Kg6 Kg8 2. Qb8#, and a slower try 1. Qa7 Kg8 2. Kg6 Kh8 3. Qh7#.
    const reply = play(lines, 0, 'f6g6', 'h8g8');
    play(lines, reply, 'b7b8');
    const slow = play(lines, 0, 'b7a7');
    play(lines, slow, 'h8g8', 'f6g6', 'g8h8', 'a7h7');
    const replies = new Set([reply]);
    expect(lines.matesWithin(0, 2, replies)).toBe(true);
    expect(lines.matesWithin(0, 1, replies)).toBe(false);
    // From the position after the first move, with the defender to move: one more move of the winner.
    expect(lines.matesWithin(1, 1, replies)).toBe(true);
    expect(lines.matesWithin(reply, 1, replies)).toBe(true);
    // The same mate does not count when its reply was not the tablebase's own.
    expect(lines.matesWithin(0, 2, new Set())).toBe(false);
    // The slower line: after its first move two more are needed, and from the start three.
    const slowReplies = new Set([5, 7]);
    expect(lines.matesWithin(slow, 1, slowReplies)).toBe(false);
    expect(lines.matesWithin(slow, 2, slowReplies)).toBe(true);
    expect(lines.matesWithin(slow, 2, new Set([5]))).toBe(false);
    expect(lines.matesWithin(0, 2, slowReplies)).toBe(false);
    expect(lines.matesWithin(0, 3, slowReplies)).toBe(true);
  });

  it('step forward along the line made or visited last', () => {
    const lines = new Lines(START);
    const main = play(lines, 0, 'f6g6', 'h8g8');
    const side = play(lines, 0, 'b7a7', 'h8g8');
    expect(lines.node(0).next).toBe(lines.path(side)[1]);
    lines.follow(main);
    expect(lines.node(0).next).toBe(lines.path(main)[1]);
    expect(lines.node(lines.path(main)[1]!).next).toBe(main);
  });
});
