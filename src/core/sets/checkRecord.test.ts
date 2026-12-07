import { expect, test } from 'vitest';
import { parseSetFile } from '../pgn/setFile.ts';
import { checkRecord } from './checkRecord.ts';
import type { RecordContext, SetRules } from './checkRecord.ts';

const rules: SetRules = { themes: new Set(['fork', 'pin', 'short', 'backRankMate']), ratingRangeWidth: 100 };
const ID = '[Id "01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10"]';

/** Checks the one record in `text` and returns its findings as "level: message". */
function findings(text: string, context: Partial<RecordContext> & Pick<RecordContext, 'kind'>): string[] {
  const record = parseSetFile(text).records[0]!;
  return checkRecord(record, { rules, ...context }).findings.map((finding) => `${finding.level}: ${finding.message}`);
}
const record = (tags: string[], movetext: string) => `${tags.join('\n')}\n\n${movetext}\n`;
const MATE1 = [ID, '[SetUp "1"]', '[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]'];

test('a correct mate in 1 has nothing to report', () => {
  expect(findings(record(MATE1, '1. Rd8# *'), { kind: 'mate1' })).toEqual([]);
});

test('tags: missing Id, wrong Id, unknown and repeated tags, wrong order, missing SetUp', () => {
  expect(findings(record(MATE1.slice(1), '1. Rd8# *'), { kind: 'mate1' })).toEqual(['error: the record has no Id (run: training fix)']);
  expect(findings(record(['[Id "243"]', ...MATE1.slice(1)], '1. Rd8# *'), { kind: 'mate1' })).toEqual([
    'error: the Id is not a UUID version 7: 243 (run: training fix)',
  ]);
  expect(findings(record([ID, '[Theme "fork"]', ...MATE1.slice(1)], '1. Rd8# *'), { kind: 'mate1' })).toEqual([
    'error: unknown tag Theme: only the format\'s own tags and standard PGN tags are allowed',
  ]);
  expect(findings(record([ID, '[SourceRef "#1"]', '[SourceRef "#2"]', ...MATE1.slice(1)], '1. Rd8# *'), { kind: 'mate1' })).toEqual([
    'error: the tag SourceRef is given twice',
  ]);
  expect(findings(record([MATE1[1]!, MATE1[0]!, MATE1[2]!], '1. Rd8# *'), { kind: 'mate1' })).toEqual([
    'error: the tags are not in the agreed order (run: training fix)',
  ]);
  expect(findings(record([MATE1[0]!, MATE1[2]!], '1. Rd8# *'), { kind: 'mate1' })).toEqual([
    'error: the record has a FEN but no SetUp "1" (run: training fix)',
  ]);
});

test('a record handed to add needs no Id, order or SetUp, but everything else', () => {
  const incoming = { kind: 'mate1', incoming: true } as const;
  expect(findings(record(['[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]', '[SourceRef "#1"]'], '1. Rd8# *'), incoming)).toEqual([]);
  expect(findings(record(['[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]'], '1. Rd7 *'), incoming)).toEqual(['error: 1. Rd7 does not mate']);
});

test('position: missing, illegal, and an illegal move in the solution', () => {
  expect(findings(record([ID], '1. Rd8# *'), { kind: 'mate1' })).toEqual(['error: the record has no FEN']);
  expect(findings(record([ID, '[SetUp "1"]', '[FEN "6k1/5ppp/8/8/8/8/5PPP/3R4 w - - 0 1"]'], '1. Rd8# *'), { kind: 'mate1' })).toEqual([
    'error: the FEN is not a legal position: each side must have exactly one king',
  ]);
  expect(findings(record(MATE1, '1. Rd9# *'), { kind: 'mate1' })).toEqual(['error: move text: not a move: Rd9#']);
  expect(findings(record(MATE1, '1. Re8# *'), { kind: 'mate1' })).toEqual(['error: 1. Re8# is not a legal move']);
  expect(findings(record(MATE1, '*'), { kind: 'mate1' })).toEqual(['error: the record has no solution: its move text has no moves']);
});

test('a mate in 2 must be forced; other solutions and quicker mates are notes', () => {
  const tags = (fen: string) => [ID, '[SetUp "1"]', `[FEN "${fen}"]`];
  const corner = '7k/8/5K2/8/8/8/8/6R1 w - - 0 1';
  expect(findings(record(tags(corner), '1. Kf7 Kh7 2. Rh1# *'), { kind: 'mate2' })).toEqual([]);
  expect(findings(record(tags(corner), '1. Kf7 *'), { kind: 'mate2' })).toEqual([]); // only the first move matters
  expect(findings(record(tags(corner), '1. Rg5 *'), { kind: 'mate2' })).toEqual(['error: 1. Rg5 does not force mate in 2: no mate follows 1... Kh7']);
  expect(findings(record(tags(corner), '1. Kf7 Kh7 2. Rg7+ *'), { kind: 'mate2' })).toEqual([]); // a fuller line need only be legal
  // Two rooks against a bare king on the edge: several first moves work.
  expect(findings(record(tags('7k/8/8/8/8/8/R7/1R4K1 w - - 0 1'), '1. Rb7 Kg8 2. Ra8# *'), { kind: 'mate2' })).toEqual([
    'note: other first moves also force mate in 2: Ra7',
  ]);
  // Filed as a mate in 2, but it is a mate in 1.
  expect(findings(record(tags('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1'), '1. Rd8# *'), { kind: 'mate2' })).toEqual([
    'note: the position has a mate in fewer than 2 moves: Rd8#',
  ]);
});

test('an alternative written as a variation is not reported as another solution', () => {
  const tags = [ID, '[SetUp "1"]', '[FEN "7k/8/8/8/8/8/R7/1R4K1 w - - 0 1"]'];
  expect(findings(record(tags, '1. Rb7 (1. Ra7 Kg8 2. Rb8#) Kg8 2. Ra8# *'), { kind: 'mate2' })).toEqual([]);
});

test('rated sets need a Rating inside the range of their file', () => {
  const tags = (extra: string[]) => [ID, ...extra, '[SetUp "1"]', '[FEN "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1"]'];
  const context = { kind: 'tactics', theme: 'fork', range: { low: 1000, high: 1099 } } as const;
  expect(findings(record(tags(['[Rating "1050"]', '[Themes "fork short"]']), '1. Nc7+ Kd7 2. Nxa8 *'), context)).toEqual([]);
  expect(findings(record(tags(['[Themes "fork"]']), '1. Nc7+ *'), context)).toEqual([
    'error: the record has no Rating (give an estimate with: training add --rating)',
  ]);
  expect(findings(record(tags(['[Rating "1100"]', '[Themes "fork"]']), '1. Nc7+ *'), context)).toEqual([
    "error: the Rating 1100 is outside its file's range 1000-1099 (run: training fix)",
  ]);
  expect(findings(record(tags(['[Rating "about 1050"]', '[Themes "fork"]']), '1. Nc7+ *'), context)).toEqual([
    'error: the Rating must be a whole number above 0, not about 1050',
  ]);
  expect(findings(record(tags(['[Rating "1050"]', '[RatingDeviation "wide"]', '[Themes "fork"]']), '1. Nc7+ *'), context)).toEqual([
    'error: the RatingDeviation must be a number above 0, not wide',
  ]);
});

test('themes must be known, and include the folder the record is filed under', () => {
  const tags = (themes: string) => [ID, '[Rating "1050"]', `[Themes "${themes}"]`, '[SetUp "1"]', '[FEN "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1"]'];
  const context = { kind: 'tactics', theme: 'fork', range: { low: 1000, high: 1099 } } as const;
  expect(findings(record(tags('fork forks'), '1. Nc7+ *'), context)).toEqual(['error: unknown theme forks']);
  expect(findings(record(tags('pin short'), '1. Nc7+ *'), context)).toEqual([
    'error: the record is filed under the theme fork, which its Themes tag does not list',
  ]);
  expect(findings(record(tags('fork fork'), '1. Nc7+ *'), context)).toEqual(['error: the theme fork is listed twice']);
  // Without the config, theme names cannot be judged.
  expect(findings(record(tags('fork forks'), '1. Nc7+ *'), { ...context, rules: undefined })).toEqual([]);
});

test('the last move must fit the position', () => {
  const tags = (lastMove: string) => [ID, `[LastMove "${lastMove}"]`, '[SetUp "1"]', '[FEN "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1"]'];
  expect(findings(record(tags('d8e8'), '1. Nc7+ *'), { kind: 'own-game' })).toEqual([]);
  expect(findings(record(tags('Ke8'), '1. Nc7+ *'), { kind: 'own-game' })).toEqual(['error: the LastMove must be two squares such as e8d7, not Ke8']);
  expect(findings(record(tags('e1d1'), '1. Nc7+ *'), { kind: 'own-game' })[0]).toMatch(/does not fit the position/);
  expect(findings(record(tags('a8e8'), '1. Nc7+ *'), { kind: 'own-game' })[0]).toMatch(/does not fit the position/);
});

test('an ending needs no solution; its Result must name the side to move as the winner', () => {
  const tags = (extra: string[], fen: string) => [ID, ...extra, '[SetUp "1"]', `[FEN "${fen}"]`];
  const queen = '8/8/8/3k4/8/8/8/KQ6 w - - 0 1';
  expect(findings(record(tags([], queen), '*'), { kind: 'ending' })).toEqual([]);
  expect(findings(record(tags(['[Result "1-0"]'], queen), '*'), { kind: 'ending' })).toEqual([]);
  expect(findings(record(tags(['[Result "1/2-1/2"]'], queen), '*'), { kind: 'ending' })).toEqual([]);
  expect(findings(record(tags(['[Result "0-1"]'], queen), '*'), { kind: 'ending' })).toEqual([
    'error: the Result says black wins, but the solver is to move and the FEN has white to move',
  ]);
  expect(findings(record(tags(['[Result "win"]'], queen), '*'), { kind: 'ending' })).toEqual(['error: the Result must be 1-0, 0-1, 1/2-1/2 or *, not win']);
  expect(findings(record(tags([], 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), '*'), { kind: 'ending' })[0]).toMatch(/32 pieces/);
});

test('an opening line has no FEN and at least two moves', () => {
  const open = (movetext: string, extra: string[] = []) => findings(record([ID, '[Opening "Ruy Lopez"]', '[ECO "C60"]', ...extra], movetext), { kind: 'opening' });
  expect(open('1. e4 e5 2. Nf3 Nc6 3. Bb5 *')).toEqual([]);
  expect(open('1. e4 e5 2. Nf3 *')).toEqual(['error: an opening line is at least 2 moves long: two turns of each side']);
  expect(open('1. e4 e5 2. Nf6 *')).toEqual(['error: 2. Nf6 is not a legal move']);
  expect(open('1. e4 e5 2. Nf3 Nc6 *', ['[SetUp "1"]', '[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]'])).toEqual([
    'error: an opening line starts from the starting position and has no FEN',
  ]);
});

test('reports the valid Id and FEN it found', () => {
  const check = checkRecord(parseSetFile(record(MATE1, '1. Rd8# *')).records[0]!, { kind: 'mate1', rules });
  expect(check.id).toBe('01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10');
  expect(check.fen).toBe('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
});
