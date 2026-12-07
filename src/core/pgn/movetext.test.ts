import { expect, test } from 'vitest';
import { parseMovetext } from './movetext.ts';

const sans = (text: string) => parseMovetext(text).movetext.moves.map((move) => move.san);

test('reads moves, move numbers and the result', () => {
  const { movetext, problems } = parseMovetext('18. Be6+ Kd8 19. Qf8# *');
  expect(problems).toEqual([]);
  expect(movetext.moves.map((move) => move.san)).toEqual(['Be6+', 'Kd8', 'Qf8#']);
  expect(movetext.result).toBe('*');
});

test('reads every shape of move', () => {
  expect(sans('1.e4 exd5 2... Nbd7 R1e2 Qh4e1 e8=Q+ exd8=N# O-O O-O-O+ 0-0 1-0')).toEqual([
    'e4', 'exd5', 'Nbd7', 'R1e2', 'Qh4e1', 'e8=Q+', 'exd8=N#', 'O-O', 'O-O-O+', 'O-O',
  ]);
  expect(parseMovetext('1. e4! e5?? 2. Nf3!? $1 *').problems).toEqual([]);
});

test('keeps comments with the move they follow', () => {
  const { movetext, problems } = parseMovetext('{ before } 1. Rd8# { back\n rank } ; to the line end\n*');
  expect(problems).toEqual([]);
  expect(movetext.comments).toEqual(['before']);
  expect(movetext.moves[0]!.comments).toEqual(['back rank', 'to the line end']);
});

test('a variation is a line in place of the move before it', () => {
  const { movetext, problems } = parseMovetext('1. Qg7# (1. Qf8# { also }) *');
  expect(problems).toEqual([]);
  expect(movetext.moves).toHaveLength(1);
  expect(movetext.moves[0]!.variations).toHaveLength(1);
  expect(movetext.moves[0]!.variations[0]![0]!.san).toBe('Qf8#');
  expect(movetext.moves[0]!.variations[0]![0]!.comments).toEqual(['also']);
});

test('an empty solution is just a result', () => {
  const { movetext, problems } = parseMovetext('*');
  expect(problems).toEqual([]);
  expect(movetext.moves).toEqual([]);
});

test('reports what is not move text', () => {
  expect(parseMovetext('1. Qh5x *').problems).toEqual(['not a move: Qh5x']);
  expect(parseMovetext('1. Rd8#').problems).toEqual(['the move text does not end with a result (1-0, 0-1, 1/2-1/2 or *)']);
  expect(parseMovetext('').problems).toHaveLength(1);
  expect(parseMovetext('1. e4 { open *').problems).toEqual(['a comment is opened with { and never closed']);
  expect(parseMovetext('1. e4 (1. d4 *').problems).toEqual(['the result is inside a variation']);
  expect(parseMovetext('1. e4 (1. d4').problems).toEqual(['a variation is opened with ( and never closed']);
  expect(parseMovetext('1. e4 ) *').problems).toEqual(['a ) closes no variation']);
  expect(parseMovetext('(1. e4) *').problems).toEqual(['a variation opens before any move']);
  expect(parseMovetext('1. e4 * e5').problems).toEqual(['text after the result: e5']);
  expect(parseMovetext('1. e4 -- *').problems).toEqual(['not a move: --']);
});
