import { Board } from 'chessops/board';
import { Chess } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { Color, Role, Square } from 'chessops/types';
import { parseSquare, squareFile, squareRank } from 'chessops/util';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/load.ts';
import { addDays } from '../record/files.ts';
import type { VisionLine } from '../record/files.ts';
import { readStatus, statusText } from '../state/checkpoint.ts';
import { askedStep, average, daysBack, emptyState, gateOf, hasPassed, hasSlipped, meetsGate, settled, stepOf } from '../state/state.ts';
import type { GatedDrill, TrainingState } from '../state/state.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import type { PlannedRun } from './vision.ts';
import { VISION_LEVELS, boardLines, drillMinutes, itemWeights, knightRetired, lineKey, makeReach, pickWeighted, planVision, runKey, runsOn, targetSeconds, visionLevel, visionLevelCount, visionSeconds } from './vision.ts';

const files = sampleFiles();
const { routine, blocks } = loadConfig({
  routine: files['config/routine.yaml'],
  blocks: files['config/blocks.yaml'],
  profile: files['config/profile.yaml'],
  scheduler: files['config/scheduler.yaml'],
}).config!;
const limits = drillMinutes(blocks, 'standard');
const DAY = '2026-12-07';
/** A day after every day the test states use. */
const TODAY = '2026-12-27';
const day = (offset: number): string => addDays(DAY, offset);
const three = (from: number): string[] => [day(from), day(from + 1), day(from + 2)];

/** A state in which the drills of the first `levels` levels have passed, each on these days. */
function passedState(levels: number, days: (key: string) => GatedDrill = () => ({ passed: three(0) })): TrainingState {
  const state = emptyState();
  for (const run of VISION_LEVELS.slice(0, levels).flat()) state.gated.set(runKey(run), days(runKey(run)));
  return state;
}

const keys = (plan: PlannedRun[]): string[] => plan.map((entry) => `${runKey(entry.run)} ${entry.reason}`);

describe('the Vision levels', () => {
  it('are counted from the routine, the ones not built yet included', () => {
    expect(visionLevelCount(routine)).toBe(7);
    expect(VISION_LEVELS.length).toBeLessThanOrEqual(visionLevelCount(routine));
  });

  it('work on the lowest level with a drill not yet passed', () => {
    expect(visionLevel(emptyState(), routine)).toBe(0);
    expect(visionLevel(passedState(1), routine)).toBe(1);
    const state = passedState(1);
    state.gated.set('colors', { passed: [day(0), day(1)] });
    expect(visionLevel(state, routine)).toBe(0);
    expect(visionLevel(passedState(3), routine)).toBe(3);
    // Past the last level that is built, Vision stays on it.
    expect(visionLevel(passedState(4), routine)).toBe(3);
  });

  it('retire the Knight routes block when hidden knight routes come', () => {
    expect(knightRetired(passedState(2), routine)).toBe(false);
    expect(knightRetired(passedState(3), routine)).toBe(true);
  });

  it('take each drill of the current level once from each side, for its own minutes', () => {
    const first = planVision(emptyState(), routine, limits, 'standard', TODAY);
    expect(keys(first)).toEqual(['find:white level', 'find:black level', 'name:white level', 'name:black level', 'colors level']);
    expect(first.map((entry) => entry.minutes)).toEqual([2, 2, 2, 2, 2]);
    expect(visionSeconds(first)).toBe(600);
    // The minutes are those of one run: Find square at 3 takes 3 from White's side and 3 from Black's.
    const longer = planVision(emptyState(), routine, { ...limits, find: 3, colors: 1 }, 'standard', TODAY);
    expect(longer.map((entry) => entry.minutes)).toEqual([3, 3, 2, 2, 1]);
    expect(visionSeconds(longer)).toBe(660);
    expect(keys(planVision(passedState(1), routine, limits, 'standard', TODAY))).toEqual(['diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
    // A level with one drill is one run, as long as the drill's minutes.
    expect(planVision(passedState(2), routine, limits, 'standard', TODAY).map((entry) => [runKey(entry.run), entry.minutes])).toEqual([['reach', 10]]);
    expect(planVision(passedState(3), routine, limits, 'standard', TODAY).map((entry) => [runKey(entry.run), entry.minutes])).toEqual([['hidden-knight', 15]]);
  });

  it('leave out a side that has passed, which makes the block shorter', () => {
    const state = emptyState();
    state.gated.set('find:white', { passed: three(0) });
    const plan = planVision(state, routine, limits, 'standard', TODAY);
    expect(keys(plan)).toEqual(['find:black level', 'name:white level', 'name:black level', 'colors level']);
    expect(visionSeconds(plan)).toBe(480);
    state.gated.set('find:black', { passed: three(0) });
    state.gated.set('name:black', { passed: three(0) });
    expect(keys(planVision(state, routine, limits, 'standard', TODAY))).toEqual(['name:white level', 'colors level']);
    // Past the last level that is built, its drills stay.
    expect(keys(planVision(passedState(4), routine, limits, 'standard', TODAY))).toEqual(['hidden-knight level']);
  });

  it('keep the block of a day as it was that morning, whatever passes during it', () => {
    // Find square from White's side passes with today's run: its run stays in today's block, as done.
    const state = emptyState();
    state.gated.set('find:white', { passed: [day(0), day(1), TODAY] });
    expect(keys(planVision(state, routine, limits, 'standard', TODAY, ['find:white']))).toEqual(['find:white level', 'find:black level', 'name:white level', 'name:black level', 'colors level']);
    expect(planVision(state, routine, limits, 'standard', TODAY, ['find:white']).map((entry) => entry.done)).toEqual([true, false, false, false, false]);
    // The next day it has left.
    expect(keys(planVision(state, routine, limits, 'standard', addDays(TODAY, 1)))).toEqual(['find:black level', 'name:white level', 'name:black level', 'colors level']);
    // The last drill of a level passing today does not bring the next level into today's block.
    const last = passedState(1, (key) => (key === 'colors' ? { passed: [day(0), day(1), TODAY] } : { passed: three(0) }));
    expect(keys(planVision(last, routine, limits, 'standard', TODAY, ['colors']))).toEqual(['colors level']);
    expect(keys(planVision(last, routine, limits, 'standard', addDays(TODAY, 1)))).toEqual(['diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
  });

  it('check passed drills on a consolidation day, the one seen longest ago first, for half the time of the level at most', () => {
    const state = passedState(1, (key) => {
      if (key === 'find:white') return { passed: three(0) };
      if (key === 'find:black') return { passed: three(1) };
      if (key === 'name:white') return { passed: three(0), checked: day(9) };
      return { passed: three(3) };
    });
    // The level's runs take 8 minutes: two checks of 2 minutes come before them.
    const plan = planVision(state, routine, limits, 'consolidation', TODAY);
    expect(keys(plan)).toEqual(['find:white check', 'find:black check', 'diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
    expect(visionSeconds(plan)).toBe(720);
    // A check made today is not replaced by another one.
    expect(keys(planVision(state, routine, limits, 'consolidation', TODAY, ['find:white']))).toEqual(['find:white check', 'find:black check', 'diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
    // One check at least, even where a check is longer than half the level.
    expect(keys(planVision(state, routine, { ...limits, find: 6 }, 'consolidation', TODAY))).toEqual(['find:white check', 'diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
    expect(keys(planVision(state, routine, limits, 'standard', TODAY)).filter((key) => key.endsWith('check'))).toEqual([]);
    // Nothing is checked while Vision is on its first level.
    expect(keys(planVision(emptyState(), routine, limits, 'consolidation', TODAY))).toEqual(['find:white level', 'find:black level', 'name:white level', 'name:black level', 'colors level']);
  });

  it('bring a drill that slipped at its check back every day until it has passed again', () => {
    const state = passedState(1);
    state.gated.set('colors', { passed: three(0), checked: day(8), slip: [] });
    expect(keys(planVision(state, routine, limits, 'standard', TODAY))).toEqual(['colors slipped', 'diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
    // On a consolidation day it takes the time of a check.
    expect(keys(planVision(state, routine, limits, 'consolidation', TODAY))).toEqual(['colors slipped', 'find:white check', 'diagonals:white level', 'diagonals:black level', 'ranks:white level', 'ranks:black level']);
    // Once made today it is not asked for again.
    expect(keys(planVision(state, routine, limits, 'standard', TODAY, ['colors'])).slice(0, 2)).toEqual(['colors check', 'diagonals:white level']);
  });

  it('read the runs of a day from the record, in the order they were made', () => {
    const line = (run: number, drill: string, side: string, on = TODAY) => ({ day: on, drill, side, run: String(run) }) as VisionLine;
    expect(runsOn([line(2, 'find', 'black'), line(1, 'find', 'white'), line(1, 'find', 'white'), line(3, 'colors', ''), line(1, 'knight', ''), line(1, 'name', 'white', day(0))], TODAY)).toEqual(['find:white', 'find:black', 'colors']);
  });
});

describe('a check of a passed drill', () => {
  const times = Array.from({ length: 20 }, () => 1000);
  const good = (on: string) => ({ day: on, right: 20, wrong: 0, times, complete: true });
  const poor = (on: string) => ({ day: on, right: 10, wrong: 10, times, complete: true });

  it('leaves the drill passed when the gate is met, and brings it back when not', () => {
    const met = settled({ passed: three(0), run: good(day(6)) }, 'ranks:white', routine);
    expect(met).toEqual({ passed: three(0), checked: day(6) });
    const missed = settled({ passed: three(0), run: poor(day(6)) }, 'ranks:white', routine);
    expect(missed).toEqual({ passed: three(0), checked: day(6), slip: [] });
    const state = emptyState();
    state.gated.set('ranks:white', { passed: three(0), run: poor(day(6)) });
    expect(hasSlipped(state, 'ranks:white', routine)).toBe(true);
    // Back in the daily block or not, the level it belongs to stays passed.
    expect(hasPassed(state, 'ranks:white', routine)).toBe(true);
  });

  it('is made up for by meeting the gate on the routine\'s number of days', () => {
    const once = settled({ passed: three(0), checked: day(6), slip: [], run: good(day(7)) }, 'ranks:white', routine);
    expect(once).toEqual({ passed: three(0), checked: day(7), slip: [day(7)] });
    const missedAgain = settled({ ...once, run: poor(day(8)) }, 'ranks:white', routine);
    expect(missedAgain.slip).toEqual([day(7)]);
    const twice = settled({ ...once, run: good(day(8)) }, 'ranks:white', routine);
    expect(twice).toEqual({ passed: three(0), checked: day(8) });
  });
});

describe('the time steps of a square drill', () => {
  // The sample routine: 96% right; an average under 1.5 s passes Find square, and the checks ask for 1.3, 1.15 and 1.0 s.
  const KEY = 'find:white';
  /** A whole run of 50 answers, all taking the same time. */
  const at = (on: string, ms: number, wrong = 0) => ({ day: on, right: 50 - wrong, wrong, times: Array.from({ length: 50 }, () => ms), complete: true });
  const withRun = (drill: GatedDrill): TrainingState => {
    const state = emptyState();
    state.gated.set(KEY, drill);
    return state;
  };

  it('measures a run by its average, with a long pause counted as the cap', () => {
    const gate = gateOf(KEY, routine)!;
    expect(gate).toEqual({ correct: 0.96, days: 3, averageSeconds: 1.5, capSeconds: 5 });
    // One answer of a minute among 49 quick ones: 1.08 s with the cap, 2.18 s without it.
    const paused = [...Array.from({ length: 49 }, () => 1000), 60_000];
    expect(average(paused, 5000)).toBe(1080);
    expect(meetsGate({ right: 50, wrong: 0, times: paused }, gate)).toBe(true);
    // A slow part of the board shows: 30 quick answers and 20 of 3 s have a median of 1 s and an average of 1.8 s.
    const uneven = [...Array.from({ length: 30 }, () => 1000), ...Array.from({ length: 20 }, () => 3000)];
    expect(meetsGate({ right: 50, wrong: 0, times: uneven }, gate)).toBe(false);
    // 96% of 50 answers is 48 right.
    expect(meetsGate({ right: 48, wrong: 2, times: uneven.map(() => 1000) }, gate)).toBe(true);
    expect(meetsGate({ right: 47, wrong: 3, times: uneven.map(() => 1000) }, gate)).toBe(false);
  });

  it('are asked for one after the other: the first to pass, the next at each check', () => {
    expect(askedStep(emptyState(), KEY, routine)).toBe(0);
    expect(askedStep(withRun({ passed: [day(0), day(1)] }), KEY, routine)).toBe(0);
    const passed = withRun({ passed: three(0) });
    expect(stepOf(passed, KEY, routine)).toBe(0);
    expect(askedStep(passed, KEY, routine)).toBe(1);
    expect(targetSeconds('find', routine, askedStep(passed, KEY, routine))).toBe(1.3);
    const last = withRun({ passed: three(0), step: 3 });
    expect(askedStep(last, KEY, routine)).toBe(3);
    expect(targetSeconds('find', routine, 3)).toBe(1);
    // A drill with one time has one step.
    expect(askedStep(withRun({ passed: three(0) }), 'ranks:white', routine)).toBe(0);
  });

  it('takes the next step at a check that meets it', () => {
    expect(settled({ passed: three(0), run: at(day(6), 1200) }, KEY, routine)).toEqual({ passed: three(0), checked: day(6), step: 1 });
    expect(settled({ passed: three(0), step: 1, run: at(day(12), 1100) }, KEY, routine)).toEqual({ passed: three(0), checked: day(12), step: 2 });
  });

  it('comes back into the daily block when a check finds it slower than the next step, however well it holds the one it met', () => {
    // 1.4 s is under the 1.5 s it passed at, and over the 1.3 s the check asks for.
    const back = settled({ passed: three(0), run: at(day(6), 1400) }, KEY, routine);
    expect(back).toEqual({ passed: three(0), checked: day(6), slip: [] });
    const state = withRun({ passed: three(0), run: at(day(6), 1400) });
    expect(hasSlipped(state, KEY, routine)).toBe(true);
    expect(daysBack(state, KEY, routine)).toEqual([]);
    expect(stepOf(state, KEY, routine)).toBe(0);
    expect(askedStep(state, KEY, routine)).toBe(1);
    // Fast enough but not accurate enough is a miss too.
    expect(settled({ passed: three(0), run: at(day(6), 1200, 3) }, KEY, routine).slip).toEqual([]);
  });

  it('takes the step once it has met it on the routine\'s number of days, and leaves the daily block', () => {
    const slow = settled({ passed: three(0), checked: day(6), slip: [], run: at(day(7), 1400) }, KEY, routine);
    expect(slow).toEqual({ passed: three(0), checked: day(7), slip: [] });
    const once = settled({ passed: three(0), checked: day(6), slip: [], run: at(day(8), 1250) }, KEY, routine);
    expect(once).toEqual({ passed: three(0), checked: day(8), slip: [day(8)] });
    const twice = settled({ ...once, run: at(day(9), 1250) }, KEY, routine);
    expect(twice).toEqual({ passed: three(0), checked: day(9), step: 1 });
    expect(hasSlipped(withRun(twice), KEY, routine)).toBe(false);
  });

  it('at its last step is checked at the time it holds', () => {
    expect(settled({ passed: three(0), step: 3, run: at(day(30), 900) }, KEY, routine)).toEqual({ passed: three(0), checked: day(30), step: 3 });
    const missed = settled({ passed: three(0), step: 3, run: at(day(30), 1050) }, KEY, routine);
    expect(missed).toEqual({ passed: three(0), checked: day(30), slip: [], step: 3 });
    const once = settled({ ...missed, run: at(day(31), 950) }, KEY, routine);
    expect(settled({ ...once, run: at(day(32), 950) }, KEY, routine)).toEqual({ passed: three(0), checked: day(32), step: 3 });
  });

  it('is kept in the checkpoint', () => {
    const state = withRun({ passed: three(0), checked: day(12), step: 2 });
    state.gated.set('find:black', { passed: three(0) });
    const read = readStatus(statusText(state, { written: `${day(12)}T20:00:00.000Z`, sessions: 12 }))!;
    expect(read.state.gated.get(KEY)).toEqual({ passed: three(0), checked: day(12), step: 2 });
    expect(read.state.gated.get('find:black')).toEqual({ passed: three(0) });
  });
});

describe('the lines of level 2', () => {
  it('are every rank and every diagonal long enough, each in both directions', () => {
    const ranks = boardLines('ranks', 3);
    expect(ranks).toHaveLength(16);
    expect(ranks.map(lineKey)).toContain('a1-h1');
    expect(ranks.map(lineKey)).toContain('h8-a8');
    const diagonals = boardLines('diagonals', routine.vision.lines.min_diagonal_squares);
    // Of the 15 diagonals each way, the two of one square and the two of two squares are left out.
    expect(diagonals).toHaveLength(44);
    expect(new Set(diagonals.map(lineKey)).size).toBe(44);
    for (const key of ['a1-h8', 'h8-a1', 'a8-h1', 'c1-a3', 'a3-c1', 'f8-h6']) expect(diagonals.map(lineKey)).toContain(key);
    expect(diagonals.map(lineKey)).not.toContain('a2-b1');
    expect(boardLines('diagonals', 1)).toHaveLength(60);
  });

  it('run square by square from edge to edge', () => {
    const onEdge = (square: Square) => squareFile(square) === 0 || squareFile(square) === 7 || squareRank(square) === 0 || squareRank(square) === 7;
    for (const line of boardLines('diagonals', 3)) {
      expect(onEdge(line.squares[0]!)).toBe(true);
      expect(onEdge(line.squares.at(-1)!)).toBe(true);
      for (let index = 1; index < line.squares.length; index++) {
        expect(Math.abs(squareFile(line.squares[index]!) - squareFile(line.squares[index - 1]!))).toBe(1);
        expect(Math.abs(squareRank(line.squares[index]!) - squareRank(line.squares[index - 1]!))).toBe(1);
      }
    }
  });
});

describe('the questions of Reach', () => {
  const ROLES: Record<string, Role> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

  /** The board a question's record text describes. */
  function boardOf(asked: string): { board: Board; turn: Color; pieces: number; question: string } {
    const [head, black, turn, question] = asked.split(' / ') as [string, string, string, string];
    const [step, white] = [head.slice(0, head.indexOf(':')), head.slice(head.indexOf(':') + 2)];
    const board = Board.empty();
    const place = (list: string, color: Color) => {
      for (const name of list.split(' ')) {
        const role = ROLES[name[0]!] ?? 'pawn';
        board.set(parseSquare(role === 'pawn' ? name : name.slice(1))!, { role, color });
      }
    };
    place(white, 'white');
    place(black, 'black');
    return { board, turn: turn === 'w' ? 'white' : 'black', pieces: Number.parseInt(step, 10), question };
  }

  /** Whether the piece on `from` attacks `to`, worked out by walking the board. */
  function reaches(board: Board, from: Square, to: Square): boolean {
    const piece = board.get(from)!;
    const at = (file: number, rank: number): Square | undefined => (file < 0 || file > 7 || rank < 0 || rank > 7 ? undefined : rank * 8 + file);
    const file = squareFile(from);
    const rank = squareRank(from);
    const jumps = (steps: [number, number][]) => steps.some(([df, dr]) => at(file + df, rank + dr) === to);
    const slides = (steps: [number, number][]) =>
      steps.some(([df, dr]) => {
        for (let far = 1; far < 8; far++) {
          const square = at(file + df * far, rank + dr * far);
          if (square === undefined) return false;
          if (square === to) return true;
          if (board.occupied.has(square)) return false;
        }
        return false;
      });
    const straight: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const diagonal: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    switch (piece.role) {
      case 'pawn':
        return jumps(piece.color === 'white' ? [[1, 1], [-1, 1]] : [[1, -1], [-1, -1]]);
      case 'knight':
        return jumps([[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]);
      case 'king':
        return jumps([...straight, ...diagonal]);
      case 'rook':
        return slides(straight);
      case 'bishop':
        return slides(diagonal);
      case 'queen':
        return slides([...straight, ...diagonal]);
    }
  }

  it('describe legal positions and have the answer the board gives', () => {
    const random = seeded(7);
    let yes = 0;
    const kinds = new Set<string>();
    for (let round = 0; round < 300; round++) {
      const pieces = 1 + (round % 6);
      const made = makeReach(random, pieces);
      const { board, turn, question } = boardOf(made.asked);
      expect(made.asked.startsWith(`${pieces}p: `)).toBe(true);
      expect(board.occupied.size()).toBe(pieces + 2);
      expect(made.asked).toContain(`${made.white} / ${made.black}`);
      const pos = Chess.fromSetup({ board, pockets: undefined, turn, castlingRights: SquareSet.empty(), epSquare: undefined, remainingChecks: undefined, halfmoves: 0, fullmoves: 1 });
      expect(pos.isOk, made.asked).toBe(true);
      const [kind, first, second] = question.split(' ') as [string, string?, string?];
      kinds.add(kind);
      let answer: boolean;
      if (kind === 'check') answer = pos.unwrap().isCheck();
      else if (kind === 'attack') answer = reaches(board, parseSquare(first!)!, parseSquare(second!)!);
      else {
        const square = parseSquare(first!)!;
        const { color } = board.get(square)!;
        answer = [...board[color]].some((from) => from !== square && reaches(board, from, square));
      }
      expect(made.answer, made.asked).toBe(answer);
      if (kind === 'attack') expect(made.question).toContain(`attack ${second}`);
      if (made.answer) yes += 1;
    }
    expect(kinds).toEqual(new Set(['check', 'attack', 'defended']));
    // Yes and no come about equally often.
    expect(yes).toBeGreaterThan(105);
    expect(yes).toBeLessThan(195);
  });
});

describe('which item comes next', () => {
  const line = (asked: string, ok: boolean, ms: number): VisionLine => ({ time: '', day: DAY, drill: 'diagonals', side: 'white', run: '1', gate: '', asked, answer: '', ok: ok ? '1' : '0', ms: String(ms), device: 'PC' });

  it('weighs an item by how often it was missed and how slow it was', () => {
    const weights = itemWeights([line('a1-h8', true, 2000), line('a1-h8', true, 2000), line('c1-a3', false, 2000), line('c1-a3', true, 2000), line('h1-a8', true, 12000), { ...line('a1-h8', false, 2000), side: 'black' }], { drill: 'diagonals', side: 'white' }, 4000);
    expect(weights.get('a1-h8')).toBe(1);
    expect(weights.get('c1-a3')).toBe(3);
    expect(weights.get('h1-a8')).toBe(3);
    expect(weights.has('a8-h1')).toBe(false);
  });

  it('never asks the same item twice in a row, and asks weak ones more often', () => {
    const items = ['a', 'b', 'c', 'd'];
    const random = seeded(3);
    const counts = new Map<string, number>();
    let previous: string | undefined;
    for (let round = 0; round < 2000; round++) {
      const next = pickWeighted(items, (item) => item, random, previous, new Map([['a', 1], ['b', 1], ['c', 7]]));
      expect(next).not.toBe(previous);
      counts.set(next, (counts.get(next) ?? 0) + 1);
      previous = next;
    }
    expect(counts.get('c')!).toBeGreaterThan(counts.get('a')! * 2);
    // An item never asked counts as somewhat weak.
    expect(counts.get('d')!).toBeGreaterThan(counts.get('a')!);
    const even = new Map<string, number>();
    for (let round = 0; round < 2000; round++) {
      const next = pickWeighted(items, (item) => item, random);
      even.set(next, (even.get(next) ?? 0) + 1);
    }
    for (const item of items) expect(even.get(item)!).toBeGreaterThan(400);
  });

  it('measures each drill against its own time', () => {
    expect(targetSeconds('find', routine)).toBe(1.5);
    expect(targetSeconds('ranks', routine)).toBe(4);
    expect(targetSeconds('reach', routine)).toBe(6);
    expect(targetSeconds('hidden-knight', routine)).toBe(5);
  });
});
