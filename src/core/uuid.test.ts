import { expect, test } from 'vitest';
import { isUuidV7, uuidV7Source } from './uuid.ts';

test('recognises a UUID version 7 and nothing else', () => {
  expect(isUuidV7('01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10')).toBe(true);
  expect(isUuidV7('01A24D7C-6D00-7D3A-B1F0-3A9C5E8D2F10')).toBe(false); // not the usual lower-case form
  expect(isUuidV7('f47ac10b-58cc-4372-a567-0e02b2c3d479')).toBe(false); // version 4
  expect(isUuidV7('01a24d7c-6d00-7d3a-c1f0-3a9c5e8d2f10')).toBe(false); // wrong variant
  expect(isUuidV7('polgar-243')).toBe(false);
  expect(isUuidV7('')).toBe(false);
});

test('makes valid Ids that begin with the time they were made', () => {
  const next = uuidV7Source(() => 0x01a24d7c6d00);
  const id = next();
  expect(isUuidV7(id)).toBe(true);
  expect(id.startsWith('01a24d7c-6d00-7')).toBe(true);
});

test('Ids made within one millisecond are distinct and sort in the order made', () => {
  const next = uuidV7Source(() => 1_800_000_000_000);
  const ids = Array.from({ length: 5000 }, next);
  expect(new Set(ids).size).toBe(ids.length);
  expect([...ids].sort()).toEqual(ids);
  expect(ids.every(isUuidV7)).toBe(true);
});

test('Ids stay in order when the clock steps back', () => {
  let clock = 2000;
  const next = uuidV7Source(() => clock);
  const first = next();
  clock = 1000;
  expect(next() > first).toBe(true);
});
