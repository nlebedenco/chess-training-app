// What the ending drills say about a try, in words. The routine's "par" is
// called what it is on screen: the shortest mate.

import type { EndingResult } from '../../core/drills/grading.ts';
import { seconds } from './shared.tsx';

const movesText = (count: number): string => `${count} ${count === 1 ? 'move' : 'moves'}`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What an ending's results are called, in the routine and in Practice alike.
 * The record and the review dates keep the scheduler's own words for them
 * (easy, good, hard, again).
 */
export const ENDING_NAMES: Record<EndingResult, string> = { easy: 'Good', good: 'Fair', slower: 'Slow', failed: 'Failed', unknown: 'Failed' };

/** The line shown while a try is on: the move being made and what the results ask. */
export const askedText = (move: number, shortest: number, limits: { good: number; slower: number }): string =>
  `Move ${move} · shortest mate: ${movesText(shortest)} · ${ENDING_NAMES.good} up to ${limits.good}, solved up to ${limits.slower}`;

/** How a try went: the moves made with the average thinking time of one, and the shortest mate to compare with. */
export function tryText(tried: { result: EndingResult; moves: number; shortest: number; ms: number; note: string }): string {
  const compare = `The shortest mate takes ${tried.shortest}.`;
  if (tried.result === 'unknown') return `The shortest mate takes ${movesText(tried.shortest)}.`;
  const pace = tried.moves > 0 ? ` (avg. ${seconds(tried.ms / tried.moves)} per move)` : '';
  if (tried.result !== 'failed') return `Mate in ${movesText(tried.moves)}${pace}. ${compare}`;
  return `${capital(tried.note)}. ${tried.moves === 0 ? 'No move' : movesText(tried.moves)} played${pace}. ${compare}`;
}
