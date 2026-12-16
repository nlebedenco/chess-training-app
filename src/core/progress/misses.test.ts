import { describe, expect, it } from 'vitest';
import type { AttemptLine } from '../record/files.ts';
import { LATEST_FIRST, filterMisses, joinMisses, missesOf, sortMisses } from './misses.ts';

const line = (part: Partial<AttemptLine>): AttemptLine => ({
  time: `${part.day ?? '2026-12-07'}T18:00:00.000Z`,
  day: '2026-12-07',
  block: 'mates1',
  kind: 'new',
  set: 'mates-in-1/1-sample.pgn',
  item: 'a',
  form: '',
  result: 'wrong',
  grade: 'again',
  ms: '5000',
  moves: '',
  par: '',
  rating: '',
  rd: '',
  note: '',
  device: 'PC',
  ...part,
});

describe('the misses of the record', () => {
  it('are the graded attempts answered wrong, given up, failed or found only on the board, of the position drills', () => {
    const misses = missesOf([
      line({ item: 'wrong', note: 'Qh5' }),
      line({ item: 'given up', result: 'unknown' }),
      line({ item: 'right', result: 'right', grade: 'good' }),
      // The second try of a day is not graded: its position is listed by the first.
      line({ item: 'retry', kind: 'retry' }),
      line({ item: 'fork', block: 'tactics', set: 'tactics/fork/sample.pgn', form: 'mirrored' }),
      line({ item: 'own', block: 'tactics', set: 'own-games/2026.pgn' }),
      line({ item: 'missed', block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'missed', grade: '' }),
      line({ item: 'found', block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'found', grade: '', note: 'hint' }),
      line({ item: 'calculated', block: 'calc', set: 'mates-in-2/1-sample.pgn', result: 'calculated', grade: '' }),
      line({ item: 'failed', block: 'endings', set: 'endings/2-rook.pgn', result: 'failed', moves: '30', par: '14', note: 'too many moves' }),
      line({ item: 'slow', block: 'endings', set: 'endings/2-rook.pgn', result: 'slower', grade: 'hard' }),
      line({ item: '8/8/8/3k4/8/8/8/KQ6 w - - 0 1', block: 'endings', kind: 'extra', set: 'endings/1-queen.pgn', result: 'failed', moves: '4', par: '9', note: 'stalemate' }),
      line({ item: 'skipped', block: 'endings', set: 'endings/2-rook.pgn', result: 'skipped', grade: '' }),
      // In the mixed test a position is listed under its own drill.
      line({ item: 'mixed', block: 'mixed', kind: 'test' }),
      // A benchmark puzzle belongs to no drill, and has to stay unseen.
      line({ item: 'benchmark', block: 'benchmark', set: 'benchmark/sample.pgn' }),
    ]);
    expect(misses.map((miss) => [miss.item, miss.drill])).toEqual([
      ['wrong', 'mates1'],
      ['given up', 'mates1'],
      ['fork', 'tactics'],
      ['own', 'tactics'],
      ['missed', 'calc'],
      ['found', 'calc'],
      ['failed', 'endings'],
      ['8/8/8/3k4/8/8/8/KQ6 w - - 0 1', 'endings'],
      ['mixed', 'mates1'],
    ]);
    expect(misses[0]).toMatchObject({ note: 'Qh5', ms: 5000, form: '' });
    expect(misses[2]).toMatchObject({ collection: 'Fork', form: 'mirrored' });
    expect(misses[4]!.collection).toBe('Mate in 2');
    expect(misses[6]).toMatchObject({ collection: 'Rook', moves: 30, par: 14, note: 'too many moves' });
    expect(misses[0]!.moves).toBeUndefined();
  });

  it('are narrowed to a drill and to a range of days, both ends included', () => {
    const misses = missesOf([
      line({ item: 'a', day: '2026-12-05' }),
      line({ item: 'b', day: '2026-12-06', block: 'tactics', set: 'tactics/fork/sample.pgn' }),
      line({ item: 'c', day: '2026-12-07' }),
    ]);
    const items = (found: typeof misses) => found.map((miss) => miss.item);
    expect(items(filterMisses(misses, {}))).toEqual(['a', 'b', 'c']);
    expect(items(filterMisses(misses, { drill: 'mates1' }))).toEqual(['a', 'c']);
    expect(items(filterMisses(misses, { from: '2026-12-06' }))).toEqual(['b', 'c']);
    expect(items(filterMisses(misses, { from: '2026-12-06', to: '2026-12-06' }))).toEqual(['b']);
    expect(items(filterMisses(misses, { to: '2026-12-05', drill: 'tactics' }))).toEqual([]);
    // An empty day is no bound.
    expect(items(filterMisses(misses, { from: '', to: '' }))).toEqual(['a', 'b', 'c']);
  });

  it('are put in the order of a column, the latest first where the column does not tell them apart', () => {
    const misses = missesOf([
      line({ item: 'a', day: '2026-12-05', ms: '9000' }),
      line({ item: 'b', day: '2026-12-06', ms: '3000', block: 'endings', set: 'endings/2-rook.pgn', result: 'failed' }),
      line({ item: 'c', day: '2026-12-07', ms: '9000', block: 'tactics', set: 'tactics/fork/sample.pgn' }),
      line({ item: 'd', day: '2026-12-08', ms: '1000' }),
    ]);
    const items = (by: 'time' | 'drill' | 'collection' | 'ms', descending: boolean) => sortMisses(misses, { by, descending }).map((miss) => miss.item).join('');
    expect(sortMisses(misses, LATEST_FIRST).map((miss) => miss.item).join('')).toBe('dcba');
    expect(items('time', false)).toBe('abcd');
    // The drills in the order of the session.
    expect(items('drill', false)).toBe('dacb');
    expect(items('drill', true)).toBe('bcda');
    expect(items('collection', false)).toBe('cbda');
    expect(items('ms', true)).toBe('cabd');
    expect(items('ms', false)).toBe('dbca');
  });

  it('are joined with each attempt once', () => {
    const first = missesOf([line({ item: 'a' }), line({ item: 'b' })]);
    const second = missesOf([line({ item: 'b' }), line({ item: 'c' }), line({ item: 'a', device: 'iPad' })]);
    expect(joinMisses(first, second).map((miss) => miss.item)).toEqual(['a', 'b', 'c', 'a']);
  });
});
