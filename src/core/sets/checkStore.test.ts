import { expect, test } from 'vitest';
import { formatFinding } from '../finding.ts';
import { idsAndFens, SetsChecker } from './checkStore.ts';
import type { SetRules } from './checkRecord.ts';
import { classifyAddTarget, classifySetFile, compareSetPaths, themeFolder, themeOfFolder } from './layout.ts';

const rules: SetRules = { themes: new Set(['fork', 'short', 'backRankMate', 'mateIn1']), ratingRangeWidth: 100 };
const A = '01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10';
const B = '01a24d7c-6d01-7a55-9d10-c4e2b7f81a36';
const BACK_RANK = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

const mate1 = (id: string, fen = BACK_RANK, ref = '#1') => `[Id "${id}"]\n[SourceRef "${ref}"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n1. Rd8# *\n`;
const rated = (id: string, rating: number) =>
  `[Id "${id}"]\n[Rating "${rating}"]\n[Themes "backRankMate mateIn1"]\n[SetUp "1"]\n[FEN "${BACK_RANK}"]\n\n1. Rd8# *\n`;
const lines = (checker: SetsChecker) => checker.findings.map(formatFinding);

test('a clean store has no findings and is counted', () => {
  const checker = new SetsChecker(rules);
  checker.addSetFile('mates-in-1/1-a.pgn', `${mate1(A)}\n${mate1(B, BACK_RANK, '#2')}`);
  expect(lines(checker)).toEqual([]);
  expect([checker.files, checker.records]).toEqual([1, 2]);
});

test('a finding names its file, record, SourceRef and line', () => {
  const checker = new SetsChecker(rules);
  checker.addSetFile('mates-in-1/1-a.pgn', `${mate1(A)}\n${mate1(B, BACK_RANK, 'pg. 23').replace('Rd8#', 'Rd7')}`);
  expect(lines(checker)).toEqual(['sets/mates-in-1/1-a.pgn no. 2 [pg. 23] (line 8): error: 1. Rd7 does not mate']);
});

test('an Id may be used once in the whole store', () => {
  const checker = new SetsChecker(rules);
  checker.addSetFile('mates-in-1/1-a.pgn', mate1(A));
  checker.addSetFile('mates-in-1/2-b.pgn', mate1(A));
  expect(lines(checker)).toEqual([`sets/mates-in-1/2-b.pgn no. 1 [#1] (line 1): error: the Id ${A} is already used by sets/mates-in-1/1-a.pgn no. 1`]);
});

test('the same position twice is allowed, except between the benchmark and another set', () => {
  const twice = new SetsChecker(rules);
  twice.addSetFile('mates-in-1/1-a.pgn', `${mate1(A)}\n${mate1(B)}`);
  expect(lines(twice)).toEqual([]);

  const checker = new SetsChecker(rules);
  checker.addSetFile('benchmark/1100-1199.pgn', rated(A, 1100));
  checker.addSetFile('mates-in-1/1-a.pgn', mate1(B));
  expect(lines(checker)).toHaveLength(1);
  expect(lines(checker)[0]).toMatch(/^sets\/mates-in-1\/1-a\.pgn no\. 1 .*the same position is in sets\/benchmark\/1100-1199\.pgn no\. 1/);
});

test('files in the wrong place or with the wrong name are errors', () => {
  const checker = new SetsChecker(rules);
  checker.addOtherFile('mates-in-1/notes.txt');
  checker.addSetFile('puzzles/a.pgn', mate1(A));
  checker.addSetFile('tactics/fork/easy.pgn', '');
  checker.addSetFile('tactics/fork/1000-1049.pgn', '');
  checker.addSetFile('tactics/forks/1000-1099.pgn', '');
  checker.addSetFile('mates-in-1/deep/a.pgn', '');
  checker.addSetFile('endings/pawn/1-king-pawn.pgn', '');
  expect(lines(checker)).toEqual([
    'sets/mates-in-1/notes.txt: error: only .pgn files belong under sets/',
    'sets/puzzles/a.pgn: error: it is in no set: the folders under sets/ are mates-in-1, mates-in-2, mates-in-3, own-games, endings, tactics, win-material, benchmark, openings',
    'sets/tactics/fork/easy.pgn: error: the file name must be a rating range, such as 1200-1299.pgn',
    'sets/tactics/fork/1000-1049.pgn: error: the file name is not a rating range of 100 points, such as 1200-1299.pgn',
    'sets/tactics/forks/1000-1099.pgn: error: the folder forks is not a known theme',
    'sets/mates-in-1/deep/a.pgn: error: this set has no sub-folders: the file belongs directly in sets/mates-in-1',
  ]);
});

test('a record in the wrong rating range is an error', () => {
  const checker = new SetsChecker(rules);
  checker.addSetFile('benchmark/1100-1199.pgn', rated(A, 1250));
  expect(lines(checker)).toEqual(["sets/benchmark/1100-1199.pgn no. 1 (line 2): error: the Rating 1250 is outside its file's range 1100-1199 (run: training fix)"]);
});

test('a file used in order has its place in its name, and names are in lower case with dashes', () => {
  const said = (path: string) => classifySetFile(path).error;
  expect(said('mates-in-1/1-polgar.pgn')).toBeUndefined();
  expect(said('mates-in-1/polgar.pgn')).toMatch(/must begin with the number that says where the file comes in its folder/);
  expect(said('endings/queen.pgn')).toMatch(/must begin with the number/);
  expect(said('mates-in-1/1-Polgar.pgn')).toMatch(/lower case/);
  expect(said('mates-in-1/1-polgar_2.pgn')).toMatch(/lower case/);
  expect(said('tactics/discoveredAttack/1400-1499.pgn')).toMatch(/lower case: letters, digits, and a dash between words, such as discovered-attack/);

  // The files of a folder come by their numbers, not by their letters: 10 after 9.
  const paths = ['mates-in-1/10-late.pgn', 'mates-in-1/2-lichess.pgn', 'mates-in-1/1-polgar.pgn', 'mates-in-1/9-more.pgn'];
  expect([...paths].sort(compareSetPaths)).toEqual(['mates-in-1/1-polgar.pgn', 'mates-in-1/2-lichess.pgn', 'mates-in-1/9-more.pgn', 'mates-in-1/10-late.pgn']);

  // Two files of a folder cannot have one place.
  const checker = new SetsChecker(rules);
  checker.addSetFile('mates-in-1/1-a.pgn', mate1(A));
  checker.addSetFile('mates-in-1/1-b.pgn', mate1(B, BACK_RANK, '#2'));
  expect(lines(checker)).toEqual(['sets/mates-in-1/1-b.pgn: error: sets/mates-in-1/1-a.pgn begins with the number 1 too: each file of a folder needs a number of its own']);
});

test('a theme folder is the theme\'s name in lower case with dashes', () => {
  for (const [theme, folder] of [['fork', 'fork'], ['discoveredAttack', 'discovered-attack'], ['capturingDefender', 'capturing-defender'], ['attackingF2F7', 'attacking-f2-f7'], ['mateIn1', 'mate-in1']] as const) {
    expect(themeFolder(theme)).toBe(folder);
    expect(themeOfFolder(folder)).toBe(theme);
  }
  expect(classifySetFile('tactics/discovered-attack/1400-1499.pgn').info).toMatchObject({ kind: 'tactics', theme: 'discoveredAttack' });
  expect(classifyAddTarget('tactics/discovered-attack')).toMatchObject({ folder: { theme: 'discoveredAttack' } });
});

test('a record that is gone has to be noted as deleted, and a noted one may not be in a set', () => {
  const GONE = '01a24d7c-6d02-70cf-b3a4-e81d27c5f690';
  const earlier = new Map([[A, 'sets/mates-in-1/1-a.pgn'], [GONE, 'sets/mates-in-1/1-a.pgn']]);
  const checker = new SetsChecker(rules);
  checker.addSetFile('mates-in-1/1-a.pgn', mate1(A));
  checker.compareDeleted(earlier, new Set(), 'the last push', 'log/removed.csv');
  expect(lines(checker)).toEqual([`sets/mates-in-1/1-a.pgn: error: the record with the Id ${GONE} is gone since the last push and is not noted in log/removed.csv, so it would stay on the schedule (run: training fix)`]);

  const noted = new SetsChecker(rules);
  noted.addSetFile('mates-in-1/1-a.pgn', mate1(A));
  noted.compareDeleted(earlier, new Set([GONE]), 'the last push', 'log/removed.csv');
  expect(lines(noted)).toEqual([]);

  const back = new SetsChecker(rules);
  back.addSetFile('mates-in-1/1-a.pgn', mate1(A));
  back.compareDeleted(new Map(), new Set([A]), 'the last push', 'log/removed.csv');
  expect(lines(back)[0]).toMatch(/^sets\/mates-in-1\/1-a\.pgn no\. 1 \[#1\] \(line 1\): error: this Id is noted as deleted in log\/removed\.csv/);
});

test('an Id whose FEN changed since an earlier commit is an error; a deleted or untouched one is not', () => {
  const earlier = new Map<string, string>();
  idsAndFens(`${mate1(A, '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1')}\n${mate1(B)}`, earlier);
  idsAndFens(mate1('01a24d7c-6d02-70cf-b3a4-e81d27c5f690'), earlier); // deleted since

  const checker = new SetsChecker(rules);
  checker.addSetFile('mates-in-1/1-a.pgn', `${mate1(A)}\n${mate1(B, BACK_RANK, '#2')}`);
  checker.compareWithEarlier(earlier, 'the last push');
  expect(lines(checker)).toHaveLength(1);
  expect(lines(checker)[0]).toMatch(/^sets\/mates-in-1\/1-a\.pgn no\. 1 \[#1\] \(line 1\): error: the FEN of this Id changed since the last push/);
});
