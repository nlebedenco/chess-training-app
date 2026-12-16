// The training command against copies of the sample data store.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseSetFile } from '../core/pgn/setFile.ts';
import { tagValue } from '../core/pgn/tags.ts';
import { isUuidV7 } from '../core/uuid.ts';
import { runAdd } from './add.ts';
import type { AddOptions } from './add.ts';
import { runCheck } from './check.ts';
import { DataRepo } from './dataRepo.ts';
import { runFix } from './fix.ts';
import { databaseLines, runImport } from './import.ts';
import { runRebuild } from './rebuild.ts';

let folder: string;
let repo: DataRepo;
let output: string[];
const out = (line: string) => output.push(line);

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'training-test-'));
  cpSync('sample-data', folder, { recursive: true });
  repo = new DataRepo(folder);
  output = [];
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const inputFile = (text: string): string => {
  const path = join(folder, 'input.pgn');
  writeFileSync(path, text);
  return path;
};
const add = (options: Omit<AddOptions, 'input'>, text: string) => runAdd(repo, { ...options, input: inputFile(text) }, out);
const records = (path: string) => parseSetFile(repo.read(`sets/${path}`)!).records;
const refs = (path: string) => records(path).map((record) => tagValue(record.tags, 'SourceRef'));

const MATE = (ref: string, extra = '') => `${extra}[SourceRef "${ref}"]\n[FEN "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"]\n\n1. Re8# *\n`;
const FORK = (ref: string, extra: string) => `[SourceRef "${ref}"]\n${extra}[FEN "r3k3/8/8/3N4/8/8/8/3K4 w - - 0 1"]\n\n1. Nc7+ Kd7 2. Nxa8 *\n`;

test('the sample data store passes the check', () => {
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output.at(-2)).toBe('35 positions in 16 set files: 0 errors, 0 notes');
});

test('finds the data repo from a folder inside it', () => {
  expect(DataRepo.find(join(folder, 'sets', 'tactics', 'fork'))?.root).toBe(folder);
  expect(DataRepo.find(tmpdir())).toBeUndefined();
});

test('check fails on a broken set file and on a broken config', () => {
  writeFileSync(join(folder, 'sets/mates-in-1/2-more.pgn'), MATE('new'));
  writeFileSync(join(folder, 'config/blocks.yaml'), 'version: 1\n');
  expect(runCheck(repo, {}, out)).toBe(1);
  expect(output).toContain('config/blocks.yaml (line 1): error: standard: missing');
  expect(output).toContain('sets/mates-in-1/2-more.pgn no. 1 [new] (line 1): error: the record has no Id (run: training fix)');
});

test('check says which lines of the game ratings cannot be read', () => {
  mkdirSync(join(folder, 'log'), { recursive: true });
  writeFileSync(join(folder, 'log/ratings.csv'), 'date,rating,note\n2026-06-01,1480,club games\n1 June,1500,\n');
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output).toContain('log/ratings.csv: note: line 3: 1 June is not a date written as 2026-12-07');
  expect(output.at(-2)).toBe('35 positions in 16 set files: 0 errors, 1 note');
});

test('add stamps Ids, orders the tags and appends in the order of the input', () => {
  const before = repo.read('sets/mates-in-1/1-sample.pgn')!;
  expect(add({ target: 'mates-in-1/1-sample.pgn' }, `${MATE('new 1')}\n${MATE('new 2', '[Event "A match"]\n')}`)).toBe(0);
  expect(output).toEqual(['sets/mates-in-1/1-sample.pgn: added 2 positions as no. 7 to 8']);

  const after = repo.read('sets/mates-in-1/1-sample.pgn')!;
  expect(after.startsWith(before)).toBe(true); // nothing that was there has changed
  const added = records('mates-in-1/1-sample.pgn').slice(6);
  expect(added.map((record) => record.tags.map((tag) => tag.name))).toEqual([
    ['Id', 'SourceRef', 'SetUp', 'FEN'],
    ['Id', 'SourceRef', 'Event', 'SetUp', 'FEN'],
  ]);
  const ids = added.map((record) => tagValue(record.tags, 'Id')!);
  expect(ids.every(isUuidV7)).toBe(true);
  expect(ids[0]! < ids[1]!).toBe(true);
  expect(runCheck(repo, {}, out)).toBe(0);
});

test('add puts records after or in front of a place named by number or Id', () => {
  expect(add({ target: 'sets/mates-in-1/1-sample.pgn', after: '2' }, `${MATE('x')}\n${MATE('y')}`)).toBe(0);
  expect(refs('mates-in-1/1-sample.pgn')).toEqual(['#1', '#2', 'x', 'y', '#3', '#4', '#5', '#6']);

  const third = tagValue(records('mates-in-1/1-sample.pgn')[4]!.tags, 'Id')!;
  expect(add({ target: 'mates-in-1\\1-sample.pgn', before: third }, MATE('z'))).toBe(0);
  expect(refs('mates-in-1/1-sample.pgn')).toEqual(['#1', '#2', 'x', 'y', 'z', '#3', '#4', '#5', '#6']);

  expect(add({ target: 'mates-in-1/1-sample.pgn', before: '1' }, MATE('first'))).toBe(0);
  expect(refs('mates-in-1/1-sample.pgn')[0]).toBe('first');
  expect(runCheck(repo, {}, out)).toBe(0);
});

test('add creates a set file that does not exist yet', () => {
  expect(add({ target: 'mates-in-1/2-second-book.pgn' }, MATE('p. 1'))).toBe(0);
  expect(output).toEqual(['sets/mates-in-1/2-second-book.pgn: added 1 position as no. 1 (new file)']);
  expect(repo.read('sets/mates-in-1/2-second-book.pgn')).toMatch(/^\[Id "[0-9a-f-]{36}"\]\n\[SourceRef "p. 1"\]\n\[SetUp "1"\]\n\[FEN "[^"]+"\]\n\n1\. Re8# \*\n$/);
});

test('add adds nothing when any record fails, and says why', () => {
  const before = repo.read('sets/mates-in-1/1-sample.pgn');
  expect(add({ target: 'mates-in-1/1-sample.pgn' }, `${MATE('good')}\n${MATE('bad').replace('Re8#', 'Re7')}`)).toBe(1);
  expect(output).toEqual([`${join(folder, 'input.pgn')} no. 2 [bad] (line 6): error: 1. Re7 does not mate`, 'Nothing was added.']);
  expect(repo.read('sets/mates-in-1/1-sample.pgn')).toBe(before);
});

test('add keeps a valid Id, replaces one that is not version 7, and refuses one already in the store', () => {
  const fresh = '01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10';
  expect(add({ target: 'mates-in-1/1-sample.pgn' }, `${MATE('kept', `[Id "${fresh}"]\n`)}\n${MATE('replaced', '[Id "polgar-243"]\n')}`)).toBe(0);
  const [kept, replaced] = records('mates-in-1/1-sample.pgn').slice(6).map((record) => tagValue(record.tags, 'Id')!);
  expect(kept).toBe(fresh);
  expect(isUuidV7(replaced!)).toBe(true);
  expect(output[0]).toBe(`no. 2: the Id polgar-243 is not a UUID version 7 and was replaced by ${replaced}`);

  output = [];
  expect(add({ target: 'mates-in-2/1-sample.pgn' }, MATE('again', `[Id "${fresh}"]\n`))).toBe(1);
  expect(output.some((line) => /error: the Id .* is already used by sets\/mates-in-1\/1-sample\.pgn no\. 7/.test(line))).toBe(true);
});

test('add files rated records by their rating, and --rating gives tactics an estimate', () => {
  const text = `${FORK('measured', '[Rating "1234"]\n[Themes "fork"]\n')}\n${FORK('estimated', '[Themes "fork short"]\n')}`;
  expect(add({ target: 'tactics/fork' }, text)).toBe(1);
  expect(output[0]).toMatch(/no\. 2 \[estimated\].*the record has no Rating/);

  output = [];
  expect(add({ target: 'tactics/fork', rating: '1090' }, text)).toBe(0);
  expect(output).toEqual([
    'sets/tactics/fork/1000-1099.pgn: added 1 position as no. 2',
    'sets/tactics/fork/1200-1299.pgn: added 1 position as no. 1 (new file)',
  ]);
  const estimated = records('tactics/fork/1000-1099.pgn')[1]!;
  expect(estimated.tags.map((tag) => `${tag.name}=${tag.value}`).slice(1, 5)).toEqual(['SourceRef=estimated', 'Rating=1090', 'RatingDeviation=350', 'Themes=fork short']);
  expect(tagValue(records('tactics/fork/1200-1299.pgn')[0]!.tags, 'RatingDeviation')).toBeUndefined();
  expect(runCheck(repo, {}, out)).toBe(0);
});

test('add refuses what the target does not allow', () => {
  const rated = FORK('a', '[Rating "1234"]\n[Themes "fork"]\n');
  const failure = (options: Omit<AddOptions, 'input'>, text: string) => {
    output = [];
    expect(add(options, text)).toBe(1);
    return output[0];
  };
  expect(failure({ target: 'tactics/fork/1000-1099.pgn', after: '1' }, rated)).toMatch(/the Rating 1234 is outside its file's range 1000-1099/);
  expect(failure({ target: 'tactics/fork', after: '1' }, rated)).toMatch(/give the file of the rating range/);
  expect(failure({ target: 'tactics/pin' }, rated)).toMatch(/filed under the theme pin/);
  expect(failure({ target: 'tactics/forks' }, rated)).toMatch(/forks is not a known theme/);
  expect(failure({ target: 'benchmark', rating: '1200' }, rated)).toMatch(/--rating is for tactics only/);
  expect(failure({ target: 'mates-in-1' }, MATE('a'))).toMatch(/not a \.pgn file in sets\/mates-in-1/);
  expect(failure({ target: 'puzzles/a.pgn' }, MATE('a'))).toMatch(/it is in no set/);
  expect(failure({ target: 'mates-in-1/1-sample.pgn', after: '99' }, MATE('a'))).toMatch(/has no record no\. 99 \(it has 6\)/);
  expect(failure({ target: 'mates-in-1/1-sample.pgn' }, MATE('a', '[Theme "fork"]\n'))).toMatch(/unknown tag Theme/);
  expect(failure({ target: 'mates-in-1/1-sample.pgn' }, '\n')).toMatch(/has no records/);
  // A benchmark position must be in no other set, and the other way round.
  const benchmarkTwin = '[Rating "1150"]\n[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]\n\n1. Rd8# *\n';
  expect(failure({ target: 'benchmark' }, benchmarkTwin)).toMatch(/the same position is in sets\/mates-in-1\/1-sample\.pgn no\. 1/);
});

test('fix stamps Ids, orders tags and adds SetUp, and leaves everything else as it is', () => {
  const path = join(folder, 'sets/mates-in-1/1-sample.pgn');
  const before = readFileSync(path, 'utf8');
  const typed = '[FEN "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"]\n[SourceRef "typed"]\n[Id "243"]\n\n1. Re8#   { as I typed it }\n*\n';
  writeFileSync(path, `${before}\n${typed}`);

  expect(runFix(repo, out)).toBe(0);
  const after = readFileSync(path, 'utf8');
  expect(after.startsWith(before)).toBe(true);
  const fixed = records('mates-in-1/1-sample.pgn')[6]!;
  expect(fixed.tags.map((tag) => tag.name)).toEqual(['Id', 'SourceRef', 'SetUp', 'FEN']);
  expect(isUuidV7(tagValue(fixed.tags, 'Id')!)).toBe(true);
  expect(fixed.movetext).toBe('1. Re8#   { as I typed it }\n*');
  expect(output).toEqual([
    `sets/mates-in-1/1-sample.pgn no. 7: the Id 243 is not a UUID version 7 and was replaced by ${tagValue(fixed.tags, 'Id')}`,
    'Fixed 1 record in 1 file.',
  ]);

  output = [];
  expect(runFix(repo, out)).toBe(0);
  expect(output).toEqual(['Nothing to fix.']);
  expect(readFileSync(path, 'utf8')).toBe(after);
  expect(runCheck(repo, {}, out)).toBe(0);
});

test('fix moves a record whose Rating left the range of its file', () => {
  const path = join(folder, 'sets/tactics/fork/1000-1099.pgn');
  const id = tagValue(records('tactics/fork/1000-1099.pgn')[0]!.tags, 'Id')!;
  writeFileSync(path, readFileSync(path, 'utf8').replace('[Rating "1050"]', '[Rating "1160"]'));
  expect(runCheck(repo, {}, out)).toBe(1);

  output = [];
  expect(runFix(repo, out)).toBe(0);
  expect(output).toEqual([
    'sets/tactics/fork/1000-1099.pgn no. 1: moved to the end of sets/tactics/fork/1100-1199.pgn, where its Rating 1160 belongs',
    'Fixed 1 record in 2 files.',
  ]);
  expect(records('tactics/fork/1000-1099.pgn')).toHaveLength(0);
  expect(records('tactics/fork/1100-1199.pgn').map((record) => tagValue(record.tags, 'Id'))[1]).toBe(id);
  expect(runCheck(repo, {}, out)).toBe(0);
});

test('fix leaves a record alone that it cannot read', () => {
  const path = join(folder, 'sets/mates-in-1/1-sample.pgn');
  const broken = `${readFileSync(path, 'utf8')}\n[FEN 6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1]\n\n1. Re8# *\n`;
  writeFileSync(path, broken);
  expect(runFix(repo, out)).toBe(0);
  expect(output).toEqual(['sets/mates-in-1/1-sample.pgn no. 7: left alone, because line 53 is not a tag', 'Nothing to fix.']);
  expect(readFileSync(path, 'utf8')).toBe(broken);
});

const ATTEMPTS = 'time,day,block,kind,set,item,form,result,grade,ms,moves,par,rating,rd,note,device\n';
const attemptLine = (time: string, item: string, result: string) =>
  `${time},${time.slice(0, 10)},mates1,new,mates-in-1/1-sample.pgn,${item},,${result},${result === 'right' ? 'good' : 'again'},5000,,,,,,PC\n`;

test('a record deleted from a set is noted by fix, and its position leaves the schedule', () => {
  const [first, second] = records('mates-in-1/1-sample.pgn').map((record) => tagValue(record.tags, 'Id')!);
  repo.write('log/attempts/2026-12/07.csv', ATTEMPTS + attemptLine('2026-12-07T18:00:00.000Z', first!, 'wrong') + attemptLine('2026-12-07T18:01:00.000Z', second!, 'wrong'));
  expect(runRebuild(repo, out)).toBe(0);
  const scheduled = () => repo.read('state/schedule/mates-in-1/1-sample.csv')!.split('\n').filter((line) => line.startsWith(first!) || line.startsWith(second!)).length;
  expect(scheduled()).toBe(2);

  // The second record is deleted by hand. Fix is told what the sets had at the last push, as git would tell it.
  const file = repo.read('sets/mates-in-1/1-sample.pgn')!;
  const from = file.indexOf(`[Id "${second}"]`);
  const next = file.indexOf('[Id "', from + 1);
  repo.write('sets/mates-in-1/1-sample.pgn', file.slice(0, from) + file.slice(next));
  const earlier = new Map([[first!, 'sets/mates-in-1/1-sample.pgn'], [second!, 'sets/mates-in-1/1-sample.pgn']]);
  output = [];
  expect(runFix(repo, out, { earlier, today: '2026-12-08' })).toBe(0);
  expect(output[0]).toBe(`sets/mates-in-1/1-sample.pgn: the record with the Id ${second} is gone, and is noted in log/removed.csv so that it leaves the schedule`);
  expect(repo.read('log/removed.csv')).toBe(`day,item,set\n2026-12-08,${second},mates-in-1/1-sample.pgn\n`);

  // The check says that the checkpoint still has it, and rebuild drops it. Its attempt stays in the record.
  output = [];
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output).toContain('state/schedule/mates-in-1/1-sample.csv: note: does not say what the record gives (run: training rebuild)');
  expect(runRebuild(repo, out)).toBe(0);
  expect(scheduled()).toBe(1);
  expect(repo.read('log/attempts/2026-12/07.csv')).toContain(second!);

  // A second run notes nothing twice.
  output = [];
  expect(runFix(repo, out, { earlier, today: '2026-12-09' })).toBe(0);
  expect(output).toEqual(['Nothing to fix.']);
  expect(repo.read('log/removed.csv')!.split('\n').filter((line) => line !== '')).toHaveLength(2);

  // A position noted as deleted that a set still has would never be scheduled: the check says so.
  repo.write('log/removed.csv', `day,item,set\n2026-12-08,${first},mates-in-1/1-sample.pgn\n`);
  output = [];
  expect(runCheck(repo, {}, out)).toBe(1);
  expect(output.some((line) => line.includes('this Id is noted as deleted in log/removed.csv'))).toBe(true);
});

test('rebuild writes the checkpoint from the record, and check says when the two disagree', () => {
  const [first, second] = records('mates-in-1/1-sample.pgn').map((record) => tagValue(record.tags, 'Id')!);
  const day = 'log/attempts/2026-12/07.csv';
  repo.write(day, ATTEMPTS + attemptLine('2026-12-07T18:00:00.000Z', first!, 'right') + attemptLine('2026-12-07T18:01:00.000Z', second!, 'wrong'));

  // Without a checkpoint there is nothing to compare.
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output.join('\n')).not.toContain('training rebuild');

  output = [];
  expect(runRebuild(repo, out)).toBe(0);
  expect(output).toContain('state/schedule/mates-in-1/1-sample.csv: written');
  expect(output).toContain('state/status.yaml: written');
  expect(output.at(-2)).toBe('1 record file replayed: 3 checkpoint files changed');
  const schedule = repo.read('state/schedule/mates-in-1/1-sample.csv')!;
  expect(schedule.split('\n').filter((line) => line.startsWith(first!) || line.startsWith(second!))).toHaveLength(2);

  // A second run finds nothing to change, and the check agrees.
  output = [];
  expect(runRebuild(repo, out)).toBe(0);
  expect(output).toEqual(['1 record file replayed: the checkpoint already says the same']);
  output = [];
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output.join('\n')).not.toContain('training rebuild');

  // A record line corrected by hand: the check says so until the checkpoint is rebuilt.
  repo.write(day, ATTEMPTS + attemptLine('2026-12-07T18:00:00.000Z', first!, 'right') + attemptLine('2026-12-07T18:01:00.000Z', second!, 'right'));
  output = [];
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output).toContain('state/schedule/mates-in-1/1-sample.csv: note: does not say what the record gives (run: training rebuild)');
  output = [];
  expect(runRebuild(repo, out)).toBe(0);
  expect(output).toContain('state/schedule/mates-in-1/1-sample.csv: rewritten');
  expect(repo.read('state/schedule/mates-in-1/1-sample.csv')).not.toBe(schedule);

  // A record line written after the checkpoint is no disagreement.
  repo.write('log/attempts/2026-12/08.csv', ATTEMPTS + attemptLine('2026-12-08T18:00:00.000Z', first!, 'right'));
  output = [];
  expect(runCheck(repo, {}, out)).toBe(0);
  expect(output.join('\n')).not.toContain('training rebuild');
});

// Lines as the Lichess puzzle database has them: the position before the opponent's move, then that move and the solution.
const PUZZLES = [
  'PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags',
  'aaaaa,1r2k3/8/8/3N4/8/8/8/3K4 b - - 0 1,b8a8 d5c7 e8d7 c7a8,1050,76,95,1200,crushing endgame fork short,https://lichess.org/x#1,',
  'bbbbb,1r2k3/8/8/3N4/8/8/8/4K3 b - - 0 1,b8a8 d5c7 e8d7 c7a8,1150,80,90,900,crushing endgame fork short,https://lichess.org/y#1,',
  'ccccc,1r2k3/8/8/3N4/8/8/8/5K2 b - - 0 1,b8a8 d5c7 e8d7 c7a8,1650,80,90,900,crushing endgame fork short,https://lichess.org/z#1,',
  'ddddd,3q4/8/8/2k5/8/8/6K1/R7 b - - 0 1,c5d5 a1d1 d5e6 d1d8,1080,75,60,400,crushing endgame skewer short,https://lichess.org/w#1,',
  'eeeee,1r2k3/8/8/3N4/8/8/8/6K1 b - - 0 1,b8a8 d5c7 e8d7 c7a8,1090,75,-20,400,crushing endgame fork short,https://lichess.org/v#1,',
];
async function* puzzleLines() {
  yield* PUZZLES;
}
const lichessRefs = (path: string) => records(path).filter((record) => tagValue(record.tags, 'SourceName') === 'Lichess puzzle database').map((record) => tagValue(record.tags, 'SourceRef'));

test('import takes matching puzzles from the Lichess table and files them by rating', async () => {
  expect(await runImport(repo, { target: 'tactics/fork', rating: '1000-1400', count: '10', minPopularity: '0' }, out, puzzleLines())).toBe(0);
  expect(output[0]).toBe('2 puzzles taken (10 were asked for)');
  expect(lichessRefs('tactics/fork/1000-1099.pgn')).toEqual(['aaaaa']);
  expect(lichessRefs('tactics/fork/1100-1199.pgn')).toEqual(['bbbbb']);
  const added = records('tactics/fork/1000-1099.pgn').find((record) => tagValue(record.tags, 'SourceRef') === 'aaaaa')!;
  expect(isUuidV7(tagValue(added.tags, 'Id')!)).toBe(true);
  expect(tagValue(added.tags, 'FEN')).toBe('r3k3/8/8/3N4/8/8/8/3K4 w - - 1 2');
  expect(tagValue(added.tags, 'LastMove')).toBe('b8a8');
  expect(tagValue(added.tags, 'Rating')).toBe('1050');
  expect(tagValue(added.tags, 'RatingDeviation')).toBe('76');
  expect(added.movetext.trim()).toBe('2. Nc7+ Kd7 3. Nxa8 *');
  expect(runCheck(repo, {}, out)).toBe(0);

  // A second run skips what is there.
  output = [];
  expect(await runImport(repo, { target: 'tactics/fork', rating: '1000-1400', count: '10', minPopularity: '0' }, out, puzzleLines())).toBe(1);
  expect(output[0]).toBe('training import: no puzzle matched among 6 lines; 2 matching ones are already in the data store');
});

test('import chooses by themes, keeps the benchmark apart, and can write a file instead', async () => {
  // Win material: short puzzles that win material, whatever their motif.
  expect(await runImport(repo, { target: 'win-material', theme: 'short', anyTheme: 'advantage,crushing', notTheme: 'mate', rating: '1000-1099', count: '1' }, out, puzzleLines())).toBe(0);
  expect(lichessRefs('win-material/1000-1099.pgn')).toEqual(['aaaaa']);

  // The benchmark never takes a puzzle that is in another set.
  output = [];
  expect(await runImport(repo, { target: 'benchmark', rating: '1000-1099', count: '5' }, out, puzzleLines())).toBe(0);
  expect(output[0]).toBe('2 puzzles taken (5 were asked for); 1 already in the data store were skipped');
  expect(lichessRefs('benchmark/1000-1099.pgn')).toEqual(['ddddd', 'eeeee']);

  // And no other set takes one that is in the benchmark.
  output = [];
  const file = join(folder, 'batch.pgn');
  expect(await runImport(repo, { target: 'tactics/skewer', rating: '1000-1099', count: '5', out: file }, out, puzzleLines())).toBe(1);
  expect(await runImport(repo, { target: 'tactics/fork', rating: '1600-1700', count: '5', out: file }, out, puzzleLines())).toBe(0);
  expect(readFileSync(file, 'utf8')).toContain('[SourceRef "ccccc"]');
  expect(repo.read('sets/tactics/fork/1600-1699.pgn')).toBeUndefined();

  output = [];
  expect(await runImport(repo, { target: 'mates-in-1/1-sample.pgn', rating: '1000-1099', count: '5' }, out, puzzleLines())).toBe(1);
  expect(await runImport(repo, { target: 'tactics/fork', count: '5' }, out, puzzleLines())).toBe(1);
  expect(output).toContain('training import: give the rating range with --rating, as in --rating 1000-1400');
});

test('the puzzle database is read as it is unpacked', async () => {
  const file = join(folder, 'puzzles.csv.zst');
  writeFileSync(file, zstdCompressSync(PUZZLES.join('\n') + '\n'));
  const lines: string[] = [];
  for await (const line of databaseLines(file)) lines.push(line);
  expect(lines).toEqual(PUZZLES);
});
