import type { Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import { describe, expect, it } from 'vitest';
import { positionFromFen } from '../chess/position.ts';
import { seeded } from '../testSupport.ts';
import { bestAttack, bestDefense, exampleOf, parOf, randomPlacement, shortestMate, verdictOf } from './ending.ts';
import { answerFromTables, buildEndingTable, smallerTables, tableMaterial, tableTablebase, tablesFor, withTables } from './endingTables.ts';
import type { EndingTable } from './endingTables.ts';
import type { TableAnswer, Tablebase } from './tablebase.ts';

// Each table is built once for all the tests.
const built = new Map<string, EndingTable>();
const tableOf = (letters: string): EndingTable => {
  let table = built.get(letters);
  if (!table) {
    table = buildEndingTable(letters, smallerTables(letters).map(tableOf));
    built.set(letters, table);
  }
  return table;
};
const tablesOf = (letters: string): Map<string, EndingTable> => new Map(tablesFor(letters).map((name) => [name, tableOf(name)]));
const answerOf = (fen: string): TableAnswer => answerFromTables(fen, tablesOf(tableMaterial(fen)!));
const fenOf = (pos: Position): string => makeFen(pos.toSetup());

/** The longest mate of a table, in moves of the side with the pieces. */
const longestOf = (table: EndingTable): number => table.attackerToMove.reduce((most, value) => Math.max(most, value), 0) / 2;

/**
 * Checks a table against the rules of chess, on random positions: a win is one
 * half-move longer than the best move's loss, and a loss one longer than the
 * longest win among the replies. The moves come from chessops, not from the
 * code that built the table.
 */
function expectSound(letters: string, seed: number, count: number): void {
  const random = seeded(seed);
  let wins = 0;
  for (let tried = 0; tried < count; tried++) {
    const start = randomPlacement(exampleOf(letters, tried % 2 === 0 ? 'white' : 'black'), random)!;
    const answer = answerOf(start);
    if (answer.category !== 'win') {
      // Nothing the side with the pieces can play wins.
      expect(answer.moves.every((move) => move.category !== 'loss')).toBe(true);
      continue;
    }
    wins += 1;
    const best = answer.moves[0]!;
    expect(best.category).toBe('loss');
    expect(Math.abs(best.dtm!)).toBe(answer.dtm! - 1);
    if (best.checkmate) continue;
    const { pos } = positionFromFen(start);
    pos!.play(parseUci(best.uci)!);
    const reply = answerOf(fenOf(pos!));
    expect(reply.category).toBe('loss');
    expect(reply.moves.every((move) => move.category === 'win')).toBe(true);
    expect(Math.max(...reply.moves.map((move) => move.dtm!))).toBe(Math.abs(reply.dtm!) - 1);
    // The list has the reply that resists longest first.
    expect(reply.moves[0]!.dtm).toBe(Math.abs(reply.dtm!) - 1);
  }
  expect(wins).toBeGreaterThan(count / 4);
}

describe('the tables of the device', () => {
  it('know which positions they cover', () => {
    expect(tableMaterial('7k/1Q6/5K2/8/8/8/8/8 w - - 0 1')).toBe('Q');
    expect(tableMaterial('8/8/8/8/8/2K5/8/knb5 b - - 0 1')).toBe('BN');
    expect(tableMaterial('8/8/8/4k3/8/8/8/R3K2R w - - 0 1')).toBe('RR');
    expect(tableMaterial('8/8/8/4k3/8/8/8/4K3 w - - 0 1')).toBe('');
    // A pawn, a third piece, or pieces on both sides: not for the device.
    expect(tableMaterial('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1')).toBeUndefined();
    expect(tableMaterial('8/8/8/4k3/8/8/8/QRB1K3 w - - 0 1')).toBeUndefined();
    expect(tableMaterial('8/8/8/4k3/8/3r4/8/Q3K3 w - - 0 1')).toBeUndefined();
    expect(tablesFor('RR')).toEqual(['R', 'RR']);
    expect(tablesFor('BN')).toEqual(['BN']);
    expect(tablesFor('QR')).toEqual(['Q', 'R', 'QR']);
    // A bishop or a knight alone mates nobody: there is nothing to keep.
    expect(tablesFor('B')).toEqual([]);
    expect(() => buildEndingTable('B')).toThrow();
    expect(() => buildEndingTable('RR')).toThrow('built from');
  });

  it('find the longest mates with a queen and with a rook', () => {
    expect(longestOf(tableOf('Q'))).toBe(10);
    expect(longestOf(tableOf('R'))).toBe(16);
    expectSound('Q', 5, 300);
    expectSound('R', 6, 300);
  });

  it('answer as the Lichess tablebase does', async () => {
    // King and queen: 1. Kg6 Kg8 2. Qb8#.
    const start = '7k/1Q6/8/5K2/8/8/8/8 w - - 0 1';
    const answer = answerOf(start);
    expect(answer).toMatchObject({ category: 'win', dtm: 3, checkmate: false, stalemate: false });
    expect(parOf(answer)).toBe(2);
    expect(bestAttack(answer)).toMatchObject({ category: 'loss', dtm: -2 });
    // Qf7 is stalemate, and the list has it after every move that wins.
    const stalemate = answer.moves.find((move) => move.uci === 'b7f7')!;
    expect(stalemate).toMatchObject({ san: 'Qf7', category: 'draw', dtm: null, stalemate: true });
    expect(answer.moves.indexOf(stalemate)).toBeGreaterThan(answer.moves.findLastIndex((move) => move.category === 'loss'));

    const after = answerOf('7k/1Q6/6K1/8/8/8/8/8 b - - 1 1');
    expect(after).toMatchObject({ category: 'loss', dtm: -2 });
    expect(verdictOf(after)).toBe('winning');
    expect(bestDefense(after)).toMatchObject({ uci: 'h8g8', san: 'Kg8', category: 'win', dtm: 1 });
    expect(answerOf('1Q4k1/8/6K1/8/8/8/8/8 b - - 3 2')).toMatchObject({ category: 'loss', dtm: 0, checkmate: true, moves: [] });
    expect(answerOf('7k/5Q2/5K2/8/8/8/8/8 b - - 1 1')).toMatchObject({ category: 'draw', dtm: null, stalemate: true });

    const line = await shortestMate(start, tableTablebase(tableOf));
    expect(line).toHaveLength(3);
    const { pos } = positionFromFen(start);
    for (const uci of line) pos!.play(parseUci(uci)!);
    expect(pos!.isCheckmate()).toBe(true);
  });

  it('answer the same for either color', () => {
    expect(answerOf('8/8/8/4k3/8/8/8/R3K3 w - - 0 1').dtm).toBe(answerOf('8/8/8/4K3/8/8/8/r3k3 b - - 0 1').dtm);
    expect(answerOf('8/8/8/4k3/8/8/8/R3K3 b - - 0 1').dtm).toBe(answerOf('8/8/8/4K3/8/8/8/r3k3 w - - 0 1').dtm);
    // Bare kings, or a bishop alone: a draw with nothing to look up.
    expect(answerFromTables('8/8/8/4k3/8/8/8/4K3 w - - 0 1', new Map())).toMatchObject({ category: 'draw', dtm: null });
    expect(answerFromTables('8/8/8/4k3/8/8/8/2B1K3 w - - 0 1', new Map()).moves.every((move) => move.category === 'draw')).toBe(true);
  });

  it('leave the other positions to another tablebase', async () => {
    const asked: string[] = [];
    const other: Tablebase = {
      probe: async (fen) => {
        asked.push(fen);
        return { category: 'unknown', dtm: null, checkmate: false, stalemate: false, moves: [] };
      },
    };
    const both = withTables(tableTablebase(tableOf), other);
    expect((await both.probe('8/8/8/4k3/8/8/8/R3K3 w - - 0 1')).category).toBe('win');
    expect(asked).toEqual([]);
    const pawn = '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1';
    expect((await both.probe(pawn)).category).toBe('unknown');
    // A table that cannot be had sends the question on as well.
    const broken = withTables(
      tableTablebase(() => {
        throw new Error('no room');
      }),
      other,
    );
    expect((await broken.probe('8/8/8/4k3/8/8/8/R3K3 w - - 0 1')).category).toBe('unknown');
    expect(asked).toEqual([pawn, '8/8/8/4k3/8/8/8/R3K3 w - - 0 1']);
  });

  it('find the longest mates with two pieces, and count a piece taken', { timeout: 120_000 }, () => {
    expect(longestOf(tableOf('RR'))).toBe(7);
    expect(longestOf(tableOf('BB'))).toBe(19);
    expect(longestOf(tableOf('BN'))).toBe(33);
    expectSound('RR', 7, 300);
    expectSound('BB', 8, 300);
    expectSound('BN', 9, 300);

    // The lone king takes a rook that nothing guards: what is left is a rook ending, still won.
    const hanging = answerOf('K7/8/8/8/8/2k5/1R6/7R b - - 0 1');
    const taken = hanging.moves.find((move) => move.uci === 'c3b2')!;
    expect(taken.category).toBe('win');
    expect(taken.dtm).toBe(answerOf('K7/8/8/8/8/8/1k6/7R w - - 0 2').dtm);
    expect(hanging.category).toBe('loss');
    // Taking the knight leaves a bishop, which mates nobody.
    const loose = answerOf('K7/8/8/8/8/2k5/1N6/7B b - - 0 1');
    expect(loose.category).toBe('draw');
    expect(loose.moves[0]).toMatchObject({ uci: 'c3b2', category: 'draw', dtm: null });
  });
});
