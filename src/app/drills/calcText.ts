// What the results of Calculation are called on screen, in the routine and in
// Practice alike. The record keeps its own words for them.

import type { CalcResult } from '../../core/drills/grading.ts';

/** A hint makes the position a wrong answer like any other. */
export const CALC_RESULTS: Record<CalcResult, string> = {
  calculated: 'Calculated correctly',
  found: 'Found on the board',
  missed: 'Wrong answer',
  unknown: 'Wrong answer',
};
