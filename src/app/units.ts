// A number with its unit, as every screen writes it.

/** The number and its unit with a space between them that never breaks: at the end of a line both go to the next one. */
export const withUnit = (value: number | string, unit: string): string => `${value}\u00a0${unit}`;

/** Minutes as hours with one decimal: 1.5 h. */
export const hours = (minutes: number): string => withUnit((minutes / 60).toFixed(1), 'h');
