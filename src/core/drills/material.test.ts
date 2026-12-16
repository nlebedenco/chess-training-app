import type { Position } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { describe, expect, it } from 'vitest';
import { positionFromFen } from '../chess/position.ts';
import type { Hop, PlanNode } from './calc.ts';
import { answerHolds, checkMaterial, holds } from './material.ts';
import type { Engine, MaterialLine, Score } from './material.ts';

const position = (fen: string): Position => {
  const result = positionFromFen(fen);
  if (!('pos' in result) || !result.pos) throw new Error(`bad test position: ${fen}`);
  return result.pos;
};
const hop = (from: string, to: string): Hop => ({ from: parseSquare(from)!, to: parseSquare(to)! });
const move = (from: string, to: string) => ({ from: parseSquare(from)!, to: parseSquare(to)!, promotion: undefined });

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

/** Judges by counting material, from the side to move, and keeps what it was asked. */
function countingEngine(): Engine & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    evaluate: async (fen: string): Promise<Score> => {
      asked.push(fen);
      const setup = parseFen(fen).unwrap();
      let white = 0;
      for (const letter of fen.split(' ')[0]!) {
        const value = VALUES[letter.toLowerCase()];
        if (value !== undefined) white += letter === letter.toLowerCase() ? -value : value;
      }
      return { cp: (setup.turn === 'white' ? white : -white) * 100 };
    },
  };
}

const fixed = (score: Score): Engine => ({ evaluate: async () => score });
const RULES = { seconds: 0.3, minPawns: 2 };

// White skewers king and queen: 1. Rd1+ Ke6 2. Rxd8.
const SKEWER = '3q4/8/8/3k4/8/8/8/R5K1 w - - 0 1';
const LINE: MaterialLine = { first: move('a1', 'd1'), reply: move('d5', 'e6'), second: move('d1', 'd8') };

describe('whether the advantage is kept', () => {
  const quiet = position('4k3/8/8/8/8/8/8/R3K3 b - - 0 1');

  it('takes the engine\'s score from the side that is to move', async () => {
    expect(await holds(fixed({ cp: -200 }), quiet, RULES)).toBe(true);
    expect(await holds(fixed({ cp: -199 }), quiet, RULES)).toBe(false);
    expect(await holds(fixed({ cp: 350 }), quiet, RULES)).toBe(false);
    expect(await holds(fixed({ mate: -3 }), quiet, RULES)).toBe(true);
    expect(await holds(fixed({ mate: 2 }), quiet, RULES)).toBe(false);
  });

  it('needs no engine for a mate, a stalemate or bare kings', async () => {
    const never: Engine = { evaluate: () => Promise.reject(new Error('the engine was asked')) };
    expect(await holds(never, position('7k/6Q1/5K2/8/8/8/8/8 b - - 0 1'), RULES)).toBe(true);
    expect(await holds(never, position('7k/5Q2/8/8/8/8/8/K7 b - - 0 1'), RULES)).toBe(false);
    expect(await holds(never, position('7k/8/8/8/8/8/8/K7 b - - 0 1'), RULES)).toBe(false);
  });
});

describe('a written line that wins material', () => {
  const start = position(SKEWER);
  const plan = (part: Partial<PlanNode>): PlanNode => ({ move: hop('a1', 'd1'), specific: [], ...part });

  it('holds when one answer keeps the advantage against every reply', async () => {
    const engine = countingEngine();
    const progress: string[] = [];
    const check = await checkMaterial(start, plan({ general: { move: hop('d1', 'd8'), specific: [] } }), LINE, engine, RULES, (done, of) => progress.push(`${done}/${of}`));
    expect(check).toEqual({ missed: false, finds: [] });
    // The king has six squares; against the puzzle's own reply the puzzle's move is right without the engine.
    expect(engine.asked).toHaveLength(5);
    expect(progress.at(-1)).toBe('6/6');
  });

  it('is missed when the first move does not keep the advantage', async () => {
    const check = await checkMaterial(start, { move: hop('a1', 'a8'), specific: [] }, LINE, countingEngine(), RULES);
    expect(check).toEqual({ missed: true, why: 'first', path: ['Ra8'] });
    expect(await checkMaterial(start, { specific: [] }, LINE, countingEngine(), RULES)).toEqual({ missed: true, why: 'first', path: [] });
  });

  it('takes another first move than the puzzle\'s when the engine says it keeps the advantage', async () => {
    // An engine that sees the advantage kept everywhere: the other first move stands, and no reply is the puzzle's.
    const kind = fixed({ cp: -300 });
    const other = await checkMaterial(start, { move: hop('a1', 'a5'), specific: [] }, LINE, kind, RULES);
    expect(other.missed).toBe(false);
    if (other.missed) return;
    expect(other.finds.length).toBeGreaterThan(0);
    expect(other.finds.some((task) => task.puzzle)).toBe(false);
    expect(other.finds.every((task) => task.path[0] === 'Ra5+')).toBe(true);
    // The puzzle's own first move is not put to the engine; another one is, once.
    const never: Engine = { evaluate: () => Promise.reject(new Error('the engine was asked')) };
    expect((await checkMaterial(start, { move: hop('a1', 'd1'), specific: [] }, LINE, never, RULES)).missed).toBe(false);
    const asked = countingEngine();
    await checkMaterial(start, { move: hop('a1', 'a5'), specific: [] }, LINE, asked, RULES);
    expect(asked.asked).toHaveLength(1);
  });

  it('leaves the replies without a working answer to be found on the board', async () => {
    const none = await checkMaterial(start, plan({}), LINE, countingEngine(), RULES);
    expect(none.missed).toBe(false);
    if (none.missed) return;
    expect(none.finds).toHaveLength(6);
    expect(none.finds.filter((task) => task.puzzle).map((task) => task.path)).toEqual([['Rd1+', 'Ke6']]);
    expect(none.finds.every((task) => task.moves === 1)).toBe(true);

    // A general answer that gives the queen away for nothing leaves every reply open.
    const idle = await checkMaterial(start, plan({ general: { move: hop('g1', 'g2'), specific: [] } }), LINE, countingEngine(), RULES);
    expect(idle.missed === false && idle.finds.length).toBe(6);
  });

  it('is missed when an answer written for one reply does not work', async () => {
    const check = await checkMaterial(
      start,
      plan({ general: { move: hop('d1', 'd8'), specific: [] }, specific: [{ reply: hop('d5', 'c4'), node: { move: hop('g1', 'g2'), specific: [] } }] }),
      LINE,
      countingEngine(),
      RULES,
    );
    expect(check).toMatchObject({ missed: true, why: 'line', path: ['Rd1+', 'Kc4', 'Kg2'] });
    // Where it went wrong, for the right answer to be found: after the reply, with you to move.
    expect(check.missed && check.repair).toMatchObject({ moves: 1, path: ['Rd1+', 'Kc4'] });
    expect(check.missed && check.repair && makeFen(check.repair.pos.toSetup()).split(' ')[1]).toBe('w');
  });

  it('takes only the puzzle\'s move against the puzzle\'s reply, and the engine\'s word against the others', async () => {
    const after = start.clone();
    after.play(LINE.first);
    const puzzle = after.clone();
    puzzle.play(LINE.reply);
    const engine = countingEngine();
    expect(await answerHolds(puzzle, move('d1', 'd8'), true, LINE, engine, RULES)).toBe(true);
    expect(await answerHolds(puzzle, move('d1', 'd7'), true, LINE, fixed({ cp: -900 }), RULES)).toBe(false);
    expect(engine.asked).toHaveLength(0);
    const other = after.clone();
    other.play(move('d5', 'c4'));
    expect(await answerHolds(other, move('d1', 'd8'), false, LINE, engine, RULES)).toBe(true);
    expect(await answerHolds(other, move('g1', 'g2'), false, LINE, engine, RULES)).toBe(false);
    expect(engine.asked).toHaveLength(2);
  });
});
