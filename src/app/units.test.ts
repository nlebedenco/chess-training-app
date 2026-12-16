import { expect, test } from 'vitest';
import { duration, measured, toTheMinute } from './units.ts';

const plain = (text: string): string => {
  expect(text).not.toContain(' ');
  return text.replaceAll(' ', ' ');
};

test('a duration is written in hours, minutes and seconds, with spaces that never break', () => {
  expect([1.5, 2, 45, 60, 127, 600, 3600, 5400, 3727].map((seconds) => plain(duration(seconds)))).toEqual(['1.5 s', '2 s', '45 s', '1 min', '2 min 7 s', '10 min', '1 h', '1 h 30 min', '1 h 2 min 7 s']);
});

test('a measured time has a decimal only under a minute', () => {
  expect([0, 6000, 6440, 59_940, 59_960, 60_400, 127_300, 3_600_000].map((ms) => plain(measured(ms)))).toEqual(['0.0 s', '6.0 s', '6.4 s', '59.9 s', '1 min', '1 min', '2 min 7 s', '1 h']);
});

test('a long duration is told to the minute', () => {
  expect([0, 0.4, 35, 59.7, 115, 690].map((minutes) => plain(toTheMinute(minutes)))).toEqual(['0 min', '0 min', '35 min', '1 h', '1 h 55 min', '11 h 30 min']);
});
