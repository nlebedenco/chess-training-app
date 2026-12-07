// Knight routes: the shortest way for a knight between two squares.

import { knightAttacks } from 'chessops/attacks';
import type { Square } from 'chessops/types';

const distances: number[][] = [];

/** The number of jumps a knight needs from every square to every other, found once by spreading out from each square. */
function table(): number[][] {
  if (distances.length > 0) return distances;
  for (let from = 0; from < 64; from++) {
    const row = new Array<number>(64).fill(-1);
    row[from] = 0;
    let edge: Square[] = [from];
    for (let jumps = 1; edge.length > 0; jumps++) {
      const next: Square[] = [];
      for (const square of edge) {
        for (const to of knightAttacks(square)) {
          if (row[to] === -1) {
            row[to] = jumps;
            next.push(to);
          }
        }
      }
      edge = next;
    }
    distances.push(row);
  }
  return distances;
}

export const knightDistance = (from: Square, to: Square): number => table()[from]![to]!;

export const isKnightJump = (from: Square, to: Square): boolean => knightAttacks(from).has(to);

/** One shortest route, as the squares after the start. */
export function shortestRoute(from: Square, to: Square): Square[] {
  const route: Square[] = [];
  let at = from;
  while (at !== to) {
    const left = knightDistance(at, to);
    at = [...knightAttacks(at)].find((square) => knightDistance(square, to) === left - 1)!;
    route.push(at);
  }
  return route;
}

export interface Route {
  from: Square;
  to: Square;
  jumps: number;
}

/** A start and a target at random among all pairs that need at least `minJumps` jumps. */
export function randomRoute(random: () => number, minJumps = 1): Route {
  for (;;) {
    const from = Math.floor(random() * 64);
    const to = Math.floor(random() * 64);
    const jumps = knightDistance(from, to);
    if (jumps >= Math.max(1, Math.min(minJumps, 6))) return { from, to, jumps };
  }
}

/** Whether these squares, starting from `from`, are legal jumps that reach `to` in the fewest possible. */
export function isShortestRoute(from: Square, to: Square, squares: readonly Square[]): boolean {
  let at = from;
  for (const square of squares) {
    if (!isKnightJump(at, square)) return false;
    at = square;
  }
  return at === to && squares.length === knightDistance(from, to);
}
