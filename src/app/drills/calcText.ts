// What the results of Calculation are called on screen, in the routine and in
// Practice alike. The record keeps its own words for them.

import type { CalcResult } from '../../core/drills/grading.ts';

/** Only older records have a position given up: it is wrong like any other. */
export const CALC_RESULTS: Record<CalcResult, string> = {
  calculated: 'Correct',
  found: 'Found on the board',
  missed: 'Wrong',
  unknown: 'Wrong',
};
