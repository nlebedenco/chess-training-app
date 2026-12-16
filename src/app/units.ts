// Numbers with their units, as every screen writes them. The spaces never
// break: at the end of a line the whole figure goes to the next one.

/** A number and its unit: 19 KB. */
export const withUnit = (value: number | string, unit: string): string => `${value} ${unit}`;

/** A duration of whole seconds by its hours, minutes and seconds, without those that are 0: 2 min 7 s. */
function parts(whole: number): string {
  const all: [number, string][] = [[Math.floor(whole / 3600), 'h'], [Math.floor(whole / 60) % 60, 'min'], [whole % 60, 's']];
  return all.flatMap(([value, unit]) => (value === 0 ? [] : [withUnit(value, unit)])).join(' ');
}

/** A duration that was set, such as a limit or a target: 1.5 s, 10 min, 1 h 30 min. */
export function duration(seconds: number): string {
  const tenths = Math.round(seconds * 10) / 10;
  return tenths < 60 ? withUnit(tenths, 's') : parts(Math.round(seconds));
}

/** A time that was measured, in milliseconds: with one decimal under a minute (6.0 s), in whole seconds from there (2 min 7 s). */
export function measured(ms: number): string {
  const tenths = Math.round(ms / 100) / 10;
  return tenths < 60 ? withUnit(tenths.toFixed(1), 's') : parts(Math.round(ms / 1000));
}

/** A duration told to the minute: 0 min, 35 min, 11 h 30 min. */
export function toTheMinute(minutes: number): string {
  const whole = Math.round(minutes);
  return whole === 0 ? withUnit(0, 'min') : parts(whole * 60);
}
