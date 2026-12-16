import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { loadConfig, readConfigFile, setRules } from './load.ts';
import { CONFIG_FILES } from './schema.ts';
import type { Config } from './schema.ts';

const sample = (key: keyof Config) => readFileSync(`sample-data/${CONFIG_FILES[key]}`, 'utf8');
const sampleTexts = () => ({ routine: sample('routine'), blocks: sample('blocks'), profile: sample('profile'), scheduler: sample('scheduler') });

test('the sample config is complete and valid', () => {
  const { config, findings } = loadConfig(sampleTexts());
  expect(findings).toEqual([]);
  expect(config!.routine.mates1.new_per_day.normal).toBe(15);
  expect([...new Set(config!.blocks.standard.map((entry) => entry.block))]).toEqual(['vision', 'knight', 'mates1', 'tactics', 'calc', 'endings']);
  expect(config!.blocks.standard.flatMap((entry) => (entry.drill === undefined ? [] : [[entry.drill, entry.minutes]]))).toEqual([['find', 2], ['name', 2], ['colors', 2], ['diagonals', 2], ['ranks', 2], ['reach', 10], ['hidden-knight', 15]]);
  expect(config!.scheduler.parameters).toHaveLength(21);
  expect(setRules(config!).ratingRangeWidth).toBe(100);
  expect(setRules(config!).themes.has('discoveredAttack')).toBe(true);
});

test('a missing setting is reported with the line it belongs at', () => {
  const text = sample('routine').replace(/^  target_seconds: 10\n/m, '');
  const { value, findings } = readConfigFile('routine', text);
  expect(value).toBeUndefined();
  expect(findings).toHaveLength(1);
  expect(findings[0]!.message).toBe('mates1.target_seconds: missing');
  expect(text.split('\n')[findings[0]!.line! - 1]).toBe('mates1:');
});

test('a misspelled setting is reported on its own line, and the one it stood for as missing', () => {
  const text = sample('routine').replace('  easy_seconds_per_move: 3', '  easy_second_per_move: 3');
  const { findings } = readConfigFile('routine', text);
  expect(findings.map((finding) => finding.message).sort()).toEqual(['endings.easy_second_per_move: unknown setting', 'endings.easy_seconds_per_move: missing']);
  const unknown = findings.find((finding) => finding.message.includes('unknown'))!;
  expect(text.split('\n')[unknown.line! - 1]).toContain('easy_second_per_move');
});

test('a value of the wrong kind is reported on its line', () => {
  const text = sample('routine').replace('consolidation_every: 6 ', 'consolidation_every: six ');
  const { findings } = readConfigFile('routine', text);
  expect(findings).toHaveLength(1);
  expect(findings[0]!.message).toMatch(/^session\.consolidation_every: expected number/);
  expect(text.split('\n')[findings[0]!.line! - 1]).toContain('consolidation_every');
});

test('values that contradict each other are reported', () => {
  const messages = (text: string) => readConfigFile('routine', text).findings.map((finding) => finding.message);
  // A day has no length of its own any more: a key for one is refused like any unknown key.
  expect(messages(sample('routine').replace('  counts_after_minutes: 30', '  standard_length: 120\n  counts_after_minutes: 30')).some((message) => message.includes('standard_length'))).toBe(true);
  expect(messages(sample('routine').replace('[fork, pin, skewer, discoveredAttack]', '[fork, pin, skewer, forks]'))).toEqual([
    'tactics.waves.0.themes.3: forks is not among sets.themes',
  ]);
  expect(messages(sample('routine').replace('set: sets/mates-in-1', 'set: sets/mates-in-2'))).toEqual([
    'mates1.set: must name the set folder for this drill: sets/mates-in-1',
  ]);
});

test('the time steps of a square drill must each be shorter than the one before', () => {
  const messages = (text: string) => readConfigFile('routine', text).findings.map((finding) => finding.message);
  expect(messages(sample('routine').replace('find:   { average_seconds: [1.5, 1.3, 1.15, 1.0] }', 'find:   { average_seconds: [1.5, 1.3, 1.3, 1.0] }'))).toEqual([
    'vision.squares.find.average_seconds: each step must be shorter than the one before it',
  ]);
  expect(messages(sample('routine').replace('find:   { average_seconds: [1.5, 1.3, 1.15, 1.0] }', 'find:   { average_seconds: [] }'))).toHaveLength(1);
  // One step alone is allowed: the drill then never tightens.
  expect(messages(sample('routine').replace('find:   { average_seconds: [1.5, 1.3, 1.15, 1.0] }', 'find:   { average_seconds: [1.5] }'))).toEqual([]);
});

test('block limits are checked', () => {
  const messages = (text: string) => readConfigFile('blocks', text).findings.map((finding) => finding.message);
  expect(messages(sample('blocks').replace('drill: find,          minutes: 2 }', 'drill: find,          minutes: 2, positions: 5 }'))).toEqual([
    'standard.0.positions: the vision block runs on time alone',
  ]);
  // Vision has an entry for each of its drills, one after the other, and no other block has drills.
  expect(messages(sample('blocks').replace('  - { block: vision,  drill: colors,        minutes: 2 }\n', ''))).toEqual(['standard: the vision drill colors has no entry']);
  expect(messages(sample('blocks').replace('drill: colors,        minutes: 2 }', 'drill: find,          minutes: 2 }'))).toEqual([
    'standard: a vision drill is listed twice',
    'standard: the vision drill colors has no entry',
  ]);
  expect(messages(sample('blocks').replace('{ block: vision,  drill: find,          minutes: 2 }    # time only', '{ block: vision,  minutes: 10 }'))).toEqual([
    'standard.0.drill: the vision block has an entry for each of its drills: name the drill',
    'standard: the vision drill find has no entry',
  ]);
  expect(messages(sample('blocks').replace('{ block: knight,  minutes: 5 }', '{ block: knight,  drill: find, minutes: 5 }'))).toEqual(['standard.7.drill: only the vision block has drills']);
  const moved = sample('blocks').replace('  - { block: vision,  drill: hidden-knight, minutes: 15 }\n  - { block: knight,  minutes: 5 }\n', '  - { block: knight,  minutes: 5 }\n  - { block: vision,  drill: hidden-knight, minutes: 15 }\n');
  expect(messages(moved)).toEqual(['standard: the vision drills must follow one another']);
  expect(messages(sample('blocks').replace('block: knight,  minutes: 5 }\n  - { block: mates1,  minutes: 15', 'block: knight,  minutes: 5 }\n  - { block: knight,  minutes: 15'))).toEqual([
    'standard: a block is listed twice',
  ]);
  // A block has one limit: its minutes or its positions, and not both.
  expect(messages(sample('blocks').replace('{ block: knight,  minutes: 5 }', '{ block: knight,  minutes: 5, positions: 30 }'))).toEqual([
    'standard.7.positions: a block has one limit: give its minutes or its positions, not both',
  ]);
  expect(messages(sample('blocks').replace('{ block: knight,  minutes: 5 }', '{ block: knight }'))).toEqual(['standard.7.minutes: a block needs a limit: its minutes or its positions']);
  expect(messages(sample('blocks').replace('{ block: knight,  minutes: 5 }', '{ block: knight,  positions: 30 }'))).toEqual([]);
  expect(messages(sample('blocks').replace('drill: find,          minutes: 2 }', 'drill: find }'))).toEqual(['standard.0.minutes: a vision drill needs the minutes of one run']);
  // The app sets no break.
  expect(messages(sample('blocks').replace('{ block: knight,  minutes: 5 }', '{ block: break,   minutes: 5 }')).some((message) => message.startsWith('standard.7.block'))).toBe(true);
});

test('YAML that cannot be read is reported with its line', () => {
  const { findings } = readConfigFile('profile', 'version: 1\nformat: [1\n');
  expect(findings.length).toBeGreaterThan(0);
  expect(findings[0]!.line).toBeGreaterThanOrEqual(2);
});

test('a missing file and a data format the tools do not read are errors', () => {
  const texts = sampleTexts();
  expect(loadConfig({ ...texts, scheduler: undefined }).findings.map((finding) => `${finding.path}: ${finding.message}`)).toEqual([
    'config/scheduler.yaml: the file is missing',
  ]);
  const newer = loadConfig({ ...texts, profile: texts.profile.replace('format: 1', 'format: 2') });
  expect(newer.config).toBeUndefined();
  expect(newer.findings[0]!.message).toMatch(/format 2/);
});

test('the commit author must have an address that can belong to nobody', () => {
  const { findings } = readConfigFile('profile', sample('profile').replace('app@chess-training.invalid', 'someone@example.com'));
  expect(findings).toHaveLength(1);
  expect(findings[0]!.message).toMatch(/^commit_author\.email: .*\.invalid/);
});
