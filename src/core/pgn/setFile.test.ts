import { expect, test } from 'vitest';
import { insertBodies, parseSetFile, removeChunk, renderBody, renderChunks } from './setFile.ts';

const TWO = `[Id "a"]
[FEN "8/8/8/3k4/8/8/8/KQ6 w - - 0 1"]

1. Qb5+ { check [%cal Gb5d5] }
Kd6 *

[Id "b"]
[SourceRef "say \\"hi\\" \\\\ bye"]

*
`;

test('splits a file into records with their tags and move text', () => {
  const file = parseSetFile(TWO);
  expect(file.records).toHaveLength(2);
  const [first, second] = file.records;
  expect(first!.number).toBe(1);
  expect(first!.line).toBe(1);
  expect(first!.tags.map((tag) => [tag.name, tag.value, tag.line])).toEqual([
    ['Id', 'a', 1],
    ['FEN', '8/8/8/3k4/8/8/8/KQ6 w - - 0 1', 2],
  ]);
  expect(first!.movetext).toBe('1. Qb5+ { check [%cal Gb5d5] }\nKd6 *');
  expect(second!.line).toBe(7);
  expect(second!.tags[1]!.value).toBe('say "hi" \\ bye');
  expect(second!.movetext).toBe('*');
});

test('a [ inside a comment that runs over lines does not start a record', () => {
  const file = parseSetFile('[Id "a"]\n\n1. e4 { a long comment\n[not a tag]\nends here } e5 *\n\n[Id "b"]\n\n*\n');
  expect(file.records).toHaveLength(2);
  expect(file.records[0]!.movetext).toContain('[not a tag]');
});

test('renders back to exactly the text it read', () => {
  for (const text of [TWO, TWO.replace(/\n/g, '\r\n'), `\n\n${TWO}\n\n`, '', '[Id "a"]\n\n*']) {
    const file = parseSetFile(text);
    expect(renderChunks(file.prelude, file.records)).toBe(text);
  }
});

test('reports a line among the tags that is not a tag', () => {
  const file = parseSetFile('[Id "a"]\n[FEN 8/8 w]\n\n*\n');
  expect(file.records[0]!.problems).toEqual([{ line: 2, message: 'this line is not a tag: [FEN 8/8 w]' }]);
});

test('tags that follow a blank line without move text start a new record', () => {
  const file = parseSetFile('[Id "a"]\n\n[Id "b"]\n\n*\n');
  expect(file.records.map((record) => record.movetext)).toEqual(['', '*']);
});

test('keeps the line endings of the file and drops a byte order mark', () => {
  const file = parseSetFile('﻿[Id "a"]\r\n\r\n1. e4\r\ne5 *\r\n');
  expect(file.eol).toBe('\r\n');
  expect(file.records[0]!.tags[0]!.name).toBe('Id');
  expect(file.records[0]!.movetext).toBe('1. e4\ne5 *');
});

test('writes a record as tags, a blank line and move text', () => {
  expect(renderBody([{ name: 'Id', value: 'a "b" \\ c' }], '1. e4\ne5 *', '\n')).toBe('[Id "a \\"b\\" \\\\ c"]\n\n1. e4\ne5 *');
  expect(renderBody([{ name: 'Id', value: 'a' }], '', '\n')).toBe('[Id "a"]');
});

test('adds records at the end, in the middle and to an empty file', () => {
  const file = parseSetFile(TWO);
  insertBodies(file.records, 2, ['[Id "c"]\n\n*'], '\n');
  insertBodies(file.records, 1, ['[Id "x"]\n\n*', '[Id "y"]\n\n*'], '\n');
  const text = renderChunks(file.prelude, file.records);
  expect(parseSetFile(text).records.map((record) => record.tags[0]!.value)).toEqual(['a', 'x', 'y', 'b', 'c']);
  expect(text.endsWith('[Id "c"]\n\n*\n')).toBe(true);
  expect(text).not.toMatch(/\n\n\n/);

  const empty = parseSetFile('');
  insertBodies(empty.records, 0, ['[Id "a"]\n\n*'], '\n');
  expect(renderChunks(empty.prelude, empty.records)).toBe('[Id "a"]\n\n*\n');
});

test('adding after a last record that has no line end still leaves a blank line between', () => {
  const file = parseSetFile('[Id "a"]\n\n*');
  insertBodies(file.records, 1, ['[Id "b"]\n\n*'], '\n');
  expect(renderChunks(file.prelude, file.records)).toBe('[Id "a"]\n\n*\n\n[Id "b"]\n\n*\n');
});

test('removing the last record leaves no blank line at the end', () => {
  const file = parseSetFile(TWO);
  removeChunk(file.records, 1, '\n');
  expect(renderChunks(file.prelude, file.records).endsWith('Kd6 *\n')).toBe(true);
});
