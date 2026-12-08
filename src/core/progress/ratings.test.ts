import { describe, expect, it } from 'vitest';
import { readRatings } from './progress.ts';
import { addRating, changeRating, mergeRatings, ratingProblem, removeRating } from './ratings.ts';

const FILE = 'date,rating\n2026-06-01,1480\n2026-09-02,1512\n';

describe('changing the game ratings file', () => {
  it('starts the file with its column names', () => {
    expect(addRating(undefined, { date: '2026-12-07', rating: 1500 })).toBe('date,rating\n2026-12-07,1500\n');
    expect(addRating('', { date: '2026-12-07', rating: 1500 })).toBe('date,rating\n2026-12-07,1500\n');
  });

  it('adds an entry at the end', () => {
    const text = addRating(FILE, { date: '2026-12-07', rating: 1530 });
    expect(text).toBe(`${FILE}2026-12-07,1530\n`);
    expect(readRatings(text).ratings.map((entry) => entry.rating)).toEqual([1480, 1512, 1530]);
  });

  it('changes one entry and leaves the others', () => {
    expect(changeRating(FILE, { date: '2026-06-01', rating: 1480 }, { date: '2026-06-03', rating: 1485 })).toBe('date,rating\n2026-06-03,1485\n2026-09-02,1512\n');
  });

  it('removes one entry, and nothing when the entry is not there', () => {
    expect(removeRating(FILE, { date: '2026-09-02', rating: 1512 })).toBe('date,rating\n2026-06-01,1480\n');
    expect(removeRating(FILE, { date: '2026-09-02', rating: 1500 })).toBe(FILE);
    expect(removeRating('date,rating\n2026-06-01,1480\n', { date: '2026-06-01', rating: 1480 })).toBe('date,rating\n');
  });

  it('removes one of two equal entries', () => {
    expect(removeRating('date,rating\n2026-06-01,1480\n2026-06-01,1480\n', { date: '2026-06-01', rating: 1480 })).toBe('date,rating\n2026-06-01,1480\n');
  });

  it('keeps the other columns of a file written by hand, in their order', () => {
    const byHand = 'rating,date,note\n1480,2026-06-01,"club games, rapid"\n1512,2026-09-02,\n';
    expect(addRating(byHand, { date: '2026-12-07', rating: 1530 })).toBe(`${byHand}1530,2026-12-07,\n`);
    expect(changeRating(byHand, { date: '2026-06-01', rating: 1480 }, { date: '2026-06-01', rating: 1490 })).toBe('rating,date,note\n1490,2026-06-01,"club games, rapid"\n1512,2026-09-02,\n');
    expect(removeRating(byHand, { date: '2026-09-02', rating: 1512 })).toBe('rating,date,note\n1480,2026-06-01,"club games, rapid"\n');
  });

  it('keeps a line it cannot read', () => {
    const odd = 'date,rating\nlast spring,about 1450\n2026-09-02,1512\n';
    expect(removeRating(odd, { date: '2026-09-02', rating: 1512 })).toBe('date,rating\nlast spring,about 1450\n');
    expect(addRating(odd, { date: '2026-12-07', rating: 1530 })).toBe(`${odd}2026-12-07,1530\n`);
  });

  it('gives a file without column names its column names', () => {
    expect(addRating('2026-06-01,1480\n', { date: '2026-12-07', rating: 1530 })).toBe('date,rating\n2026-06-01,1480\n2026-12-07,1530\n');
  });

  it('adds an entry that was to be changed and is no longer there', () => {
    expect(changeRating('date,rating\n', { date: '2026-06-01', rating: 1480 }, { date: '2026-06-01', rating: 1490 })).toBe('date,rating\n2026-06-01,1490\n');
  });
});

describe('a date and a rating as typed', () => {
  it('are accepted when the date is a day and the rating a whole number above zero', () => {
    expect(ratingProblem('2026-12-07', '1500')).toBeUndefined();
    expect(ratingProblem('2026-12-07', ' 1500 ')).toBeUndefined();
  });

  it('are refused otherwise', () => {
    expect(ratingProblem('', '1500')).toBe('Choose a date.');
    expect(ratingProblem('2026-13-40', '1500')).toBe('Choose a date.');
    expect(ratingProblem('2026-12-07', '')).toBe('The rating is a whole number above zero.');
    expect(ratingProblem('2026-12-07', '1500.5')).toBe('The rating is a whole number above zero.');
    expect(ratingProblem('2026-12-07', '0')).toBe('The rating is a whole number above zero.');
    expect(ratingProblem('2026-12-07', 'strong')).toBe('The rating is a whole number above zero.');
  });
});

describe('game ratings changed in two places', () => {
  it('keep the entries added in both', () => {
    const theirs = addRating(FILE, { date: '2026-11-30', rating: 1520 });
    const mine = addRating(FILE, { date: '2026-12-07', rating: 1530 });
    expect(mergeRatings(FILE, theirs, mine)).toBe(`${FILE}2026-11-30,1520\n2026-12-07,1530\n`);
  });

  it('take out what this device removed and put in what it changed', () => {
    const theirs = addRating(FILE, { date: '2026-11-30', rating: 1520 });
    const mine = changeRating(removeRating(FILE, { date: '2026-06-01', rating: 1480 }), { date: '2026-09-02', rating: 1512 }, { date: '2026-09-02', rating: 1515 });
    expect(mergeRatings(FILE, theirs, mine)).toBe('date,rating\n2026-11-30,1520\n2026-09-02,1515\n');
  });

  it('do not bring back an entry removed elsewhere', () => {
    const theirs = removeRating(FILE, { date: '2026-06-01', rating: 1480 });
    const mine = addRating(FILE, { date: '2026-12-07', rating: 1530 });
    expect(mergeRatings(FILE, theirs, mine)).toBe('date,rating\n2026-09-02,1512\n2026-12-07,1530\n');
  });

  it('keep an entry once when both added the same one', () => {
    const same = addRating(FILE, { date: '2026-12-07', rating: 1530 });
    expect(mergeRatings(FILE, same, same)).toBe(same);
  });
});
