// How the beeps of a signal follow one another. One beep says that a position
// is solved, two that a drill is complete, three that the routine is. They can
// come at once: the last position of a drill is solved as the drill ends. Then
// the longer signal takes the place of the shorter one, so that what is heard
// is one number of beeps and not the sum of two.

/** From the start of one beep to the start of the next. */
export const BEEP_EVERY_MS = 200;

/** A signal that was asked for: when its first beep started, and how many it has. */
export interface Signal {
  start: number;
  count: number;
}

/**
 * The beeps to add for a signal asked for now, each as the wait before it, and the signal as it then stands.
 * While another one is still heard, only the beeps it lacks are added.
 */
export function addBeeps(heard: Signal | undefined, count: number, now: number): { signal: Signal; waits: number[] } {
  const going = heard !== undefined && now < heard.start + heard.count * BEEP_EVERY_MS ? heard : undefined;
  const start = going?.start ?? now;
  const waits: number[] = [];
  for (let beep = going?.count ?? 0; beep < count; beep++) waits.push(start + beep * BEEP_EVERY_MS - now);
  return { signal: { start, count: Math.max(count, going?.count ?? 0) }, waits };
}
