import { describe, expect, it } from 'vitest';
import { keepStorage } from './keep.ts';

describe('keeping the storage of the device', () => {
  it('asks the browser once, and not again when the storage is kept already', async () => {
    let asked = 0;
    let kept = false;
    const storage = {
      persisted: async () => kept,
      persist: async () => {
        asked += 1;
        kept = true;
        return true;
      },
    };
    expect(await keepStorage(storage)).toBe(true);
    expect(await keepStorage(storage)).toBe(true);
    expect(asked).toBe(1);
  });

  it('says so when the browser refuses, cannot be asked or fails', async () => {
    expect(await keepStorage({ persisted: async () => false, persist: async () => false })).toBe(false);
    expect(await keepStorage({})).toBeUndefined();
    expect(await keepStorage({ persist: () => Promise.reject(new Error('not allowed')) })).toBeUndefined();
  });
});
