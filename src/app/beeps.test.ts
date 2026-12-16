import { describe, expect, it } from 'vitest';
import { BEEP_EVERY_MS, addBeeps } from './beeps.ts';

describe('the beeps of a signal', () => {
  it('follow one another from now on', () => {
    expect(addBeeps(undefined, 3, 1000)).toEqual({ signal: { start: 1000, count: 3 }, waits: [0, BEEP_EVERY_MS, 2 * BEEP_EVERY_MS] });
  });

  it('are only those still missing while a shorter signal is heard', () => {
    const solved = addBeeps(undefined, 1, 1000).signal;
    const complete = addBeeps(solved, 2, 1050);
    expect(complete).toEqual({ signal: { start: 1000, count: 2 }, waits: [BEEP_EVERY_MS - 50] });
    expect(addBeeps(complete.signal, 3, 1100).waits).toEqual([2 * BEEP_EVERY_MS - 100]);
  });

  it('are none when as long a signal is heard already', () => {
    const complete = addBeeps(undefined, 2, 1000).signal;
    expect(addBeeps(complete, 2, 1010)).toEqual({ signal: complete, waits: [] });
    expect(addBeeps(complete, 1, 1010)).toEqual({ signal: complete, waits: [] });
  });

  it('start afresh once the last signal is over', () => {
    const solved = addBeeps(undefined, 1, 1000).signal;
    expect(addBeeps(solved, 1, 5000)).toEqual({ signal: { start: 5000, count: 1 }, waits: [0] });
  });
});
