import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { parseSquare } from 'chessops/util';
import { describe, expect, it } from 'vitest';
import { positionFromFen } from '../chess/position.ts';
import { loadConfig } from '../config/load.ts';
import type { MoveNode } from '../pgn/movetext.ts';
import type { StoredPosition } from '../sets/readSet.ts';
import { acceptsMove, firstMoveChecks, mainLine, solutionText } from '../sets/solution.ts';
import { sampleFiles, seeded } from '../testSupport.ts';
import { checkPlan, findStep, lineToShow, moveNumber, numberedLine, openMoveText } from './calc.ts';
import type { Hop, PlanNode } from './calc.ts';
import { bestAttack, bestDefense, exampleOf, freshExtra, shortestMate, lettersOfName, materialOf, outlookOf, parOf, randomPlacement, verdictOf } from './ending.ts';
import { formsFor, inForm, transformFen } from './forms.ts';
import { endingLimits, gradeEnding, gradeTimed } from './grading.ts';
import { isShortestRoute, knightDistance, randomRoute, shortestRoute } from './knight.ts';
import { isLight, pickSquare, squareWeights } from './squares.ts';
import type { TableAnswer, Tablebase } from './tablebase.ts';

const files = sampleFiles();
const config = loadConfig({
  routine: files['config/routine.yaml'],
  blocks: files['config/blocks.yaml'],
  profile: files['config/profile.yaml'],
  scheduler: files['config/scheduler.yaml'],
}).config!;
const { routine } = config;

const sq = (name: string) => parseSquare(name)!;
const hop = (text: string): Hop => ({ from: sq(text.slice(0, 2)), to: sq(text.slice(2, 4)) });
const moves = (...sans: string[]): MoveNode[] => sans.map((san) => ({ san, variations: [], comments: [] }));
const stored = (fen: string, line: MoveNode[], extra: Partial<StoredPosition> = {}): StoredPosition => ({
  id: 'x',
  file: 'mates-in-2/1-sample.pgn',
  number: 1,
  kind: 'mate2',
  fen,
  moves: line,
  comments: [],
  themes: [],
  tags: {},
  ...extra,
});

describe('grades', () => {
  it('follow the answer and its time against the target', () => {
    expect(gradeTimed('wrong', 1000, 10, routine.grading)).toBe('again');
    expect(gradeTimed('unknown', 1000, 10, routine.grading)).toBe('again');
    expect(gradeTimed('right', 12_000, 10, routine.grading)).toBe('hard');
    expect(gradeTimed('right', 10_000, 10, routine.grading)).toBe('good');
    expect(gradeTimed('right', 3400, 10, routine.grading)).toBe('good');
    expect(gradeTimed('right', 3300, 10, routine.grading)).toBe('easy');
  });

  it('count an ending against par', () => {
    // Good is within par + 2 or 1.25 x par, whichever is more; solved at all within twice par and 50 moves.
    expect(endingLimits(9, routine.endings)).toEqual({ good: 11, slower: 18 });
    expect(endingLimits(16, routine.endings)).toEqual({ good: 20, slower: 32 });
    expect(endingLimits(33, routine.endings)).toEqual({ good: 41, slower: 50 });
    expect(gradeEnding({ solved: true, moves: 9, par: 9, ms: 20_000 }, routine.endings)).toBe('easy');
    expect(gradeEnding({ solved: true, moves: 9, par: 9, ms: 40_000 }, routine.endings)).toBe('good');
    expect(gradeEnding({ solved: true, moves: 11, par: 9, ms: 5000 }, routine.endings)).toBe('good');
    expect(gradeEnding({ solved: true, moves: 12, par: 9, ms: 5000 }, routine.endings)).toBe('slower');
    expect(gradeEnding({ solved: true, moves: 19, par: 9, ms: 5000 }, routine.endings)).toBe('failed');
    expect(gradeEnding({ solved: false, moves: 5, par: 9, ms: 5000 }, routine.endings)).toBe('failed');
  });
});

describe('a line', () => {
  it('accepts the solution move and any move that mates', () => {
    const position = stored('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1', moves('Qg7#'));
    const [step] = mainLine(position);
    expect(acceptsMove(step!.before, step!.move, { from: sq('f7'), to: sq('g7') })).toBe(true);
    expect(acceptsMove(step!.before, step!.move, { from: sq('f7'), to: sq('f8') })).toBe(true); // mates as well
    expect(acceptsMove(step!.before, step!.move, { from: sq('f7'), to: sq('e7') })).toBe(false);
  });

  it('knows whether its first move is a check', () => {
    expect(firstMoveChecks(stored('r5k1/5ppp/8/7Q/8/3B4/8/4R1K1 w - - 0 1', moves('Qxh7+', 'Kf8', 'Qh8#')))).toBe(true);
    expect(firstMoveChecks(stored('7k/8/5K2/8/8/8/8/6R1 w - - 0 1', moves('Kf7', 'Kh7', 'Rh1#')))).toBe(false);
  });
});

describe('forms', () => {
  const fork = stored('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', moves('Nc7+', 'Kd7', 'Nxa8'), { lastMove: 'd8e8' });

  it('swap the colors of position, solution and last move', () => {
    const swapped = inForm(fork, 'swapped');
    expect(swapped.fen).toBe('4k3/8/8/8/3n4/8/8/R3K3 b - - 0 1');
    expect(solutionText(swapped)).toBe('1... Nc2+ 2. Kd2 Nxa1');
    expect(swapped.lastMove).toBe('d1e1');
    expect(swapped.id).toBe(fork.id);
  });

  it('mirror left to right', () => {
    const mirrored = inForm(fork, 'mirrored');
    expect(mirrored.fen).toBe('3k3r/8/8/4N3/8/8/8/3K4 w - - 0 1');
    expect(solutionText(mirrored)).toBe('1. Nf7+ Ke7 2. Nxh8');
  });

  it('do not mirror a position with castling rights, and keep them when swapping', () => {
    const fen = 'r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 15';
    expect(formsFor(fen)).toEqual(['', 'swapped']);
    expect(formsFor(fork.fen!)).toEqual(['', 'swapped', 'mirrored']);
    const swapped = transformFen(fen, 'swapped');
    expect(swapped).toBe('r3k2r/ppp2ppp/8/8/3n4/8/PPP2PPP/R3K2R b KQkq - 0 15');
    expect(positionFromFen(swapped).error).toBeUndefined();
  });

  it('keep a solution a solution', () => {
    for (const path of ['sets/mates-in-1/1-sample.pgn', 'sets/mates-in-2/1-sample.pgn', 'sets/mates-in-3/1-sample.pgn']) {
      for (const record of files[path]!.split('\n\n[Id').filter(Boolean)) {
        const fen = /\[FEN "([^"]+)"\]/.exec(record)![1]!;
        const line = record
          .split('\n\n')[1]!
          .replace(/\{[^}]*\}/g, '')
          .split(/\s+/)
          .filter((token) => /^[A-Za-z]/.test(token));
        const position = stored(fen, moves(...line));
        for (const form of formsFor(fen)) {
          const shown = inForm(position, form);
          const last = mainLine(shown).at(-1)!;
          const end = last.before.clone();
          end.play(last.move);
          expect(mainLine(shown)).toHaveLength(line.length);
          expect(end.isCheckmate(), `${path} ${fen} ${form}`).toBe(true);
        }
      }
    }
  });
});

describe('a written line for a mate in 2', () => {
  // 1. Qxh7+ Kf8 2. Qh8#: the king has one reply.
  const forced = positionFromFen('r5k1/5ppp/8/7Q/8/3B4/8/4R1K1 w - - 0 1').pos!;
  // 1. Kf7 Kh7 2. Rh1#: a quiet first move.
  const quiet = positionFromFen('7k/8/5K2/8/8/8/8/6R1 w - - 0 1').pos!;

  it('is calculated when a general answer mates against every reply', () => {
    const plan: PlanNode = { move: hop('h5h7'), general: { move: hop('h7h8'), specific: [] }, specific: [] };
    expect(checkPlan(forced, plan, 2)).toEqual({ missed: false, finds: [] });
  });

  it('is calculated when a specific answer mates', () => {
    const plan: PlanNode = { move: hop('f6f7'), specific: [{ reply: hop('h8h7'), node: { move: hop('g1h1'), specific: [] } }] };
    expect(checkPlan(quiet, plan, 2)).toEqual({ missed: false, finds: [] });
  });

  it('leaves a reply to be found when nothing written answers it', () => {
    const result = checkPlan(quiet, { move: hop('f6f7'), specific: [] }, 2);
    expect(result.missed).toBe(false);
    if (!result.missed) {
      expect(result.finds.map((find) => find.path)).toEqual([['Kf7', 'Kh7']]);
      expect(result.finds[0]!.moves).toBe(1);
      expect(findStep(result.finds[0]!.pos, { from: sq('g1'), to: sq('h1') }, 1)).toMatchObject({ ok: true, mate: true });
      expect(findStep(result.finds[0]!.pos, { from: sq('g1'), to: sq('g2') }, 1).ok).toBe(false);
    }
  });

  it('leaves a reply to be found when the general answer does not fit it', () => {
    const plan: PlanNode = { move: hop('f6f7'), general: { move: hop('g1g8'), specific: [] }, specific: [] };
    const result = checkPlan(quiet, plan, 2);
    expect(result.missed === false && result.finds).toHaveLength(1);
  });

  it('is missed when the first move does not force the mate, and names the reply that refutes it', () => {
    expect(checkPlan(quiet, { move: hop('g1g7'), specific: [] }, 2)).toEqual({ missed: true, why: 'first', path: ['Rg7'], refutation: undefined });
    const result = checkPlan(forced, { move: hop('h5h6'), specific: [] }, 2);
    expect(result).toMatchObject({ missed: true, why: 'first', path: ['Qh6'] });
    expect(result.missed && result.refutation).toBeTruthy();
  });

  it('is missed when a specific answer does not mate', () => {
    const plan: PlanNode = { move: hop('f6f7'), specific: [{ reply: hop('h8h7'), node: { move: hop('g1g2'), specific: [] } }] };
    const result = checkPlan(quiet, plan, 2);
    expect(result).toMatchObject({ missed: true, why: 'line', path: ['Kf7', 'Kh7', 'Rg2'] });
    // Where it went wrong, for the right move to be found: after the reply, with you to move and one move left.
    expect(result.missed && result.repair).toMatchObject({ moves: 1, path: ['Kf7', 'Kh7'] });
    // A wrong first move has no such place: the solution answers it.
    const first = checkPlan(quiet, { move: hop('g1g7'), specific: [] }, 2);
    expect(first.missed && first.repair).toBeUndefined();
  });
});

describe('the text of a written line', () => {
  const white = positionFromFen('7k/8/5K2/8/8/8/8/R5R1 w - - 0 1').pos!;

  it('names the piece of an answer to any reply, as the known moves left the pieces', () => {
    expect(openMoveText(white, [hop('f6f7'), undefined], hop('g1g8'))).toBe('Rg8');
    // Either rook reaches b1, and the king stands where the first move took it.
    expect(openMoveText(white, [hop('f6f7'), undefined], hop('a1b1'))).toBe('Rab1');
    expect(openMoveText(white, [hop('f6f7'), undefined], hop('f7f6'))).toBe('Kf6');
  });

  it('does not say that such a move gives check', () => {
    expect(openMoveText(white, [hop('f6f7'), undefined], hop('g1h1'))).toBe('Rh1');
  });

  it('writes both squares where the move needs the reply to be possible', () => {
    expect(openMoveText(white, [hop('f6f7'), undefined], hop('f7g8'))).toBe('Kf7–g8');
    const blocked = positionFromFen('4k3/8/8/8/4n3/8/8/K3R3 w - - 0 1').pos!;
    expect(openMoveText(blocked, [hop('a1b1'), undefined], hop('e1e8'))).toBe('Re1–e8');
  });

  it('numbers moves from the position, whichever side begins', () => {
    const black = positionFromFen('6r1/8/8/8/8/5k2/8/7K b - - 0 34').pos!;
    expect([0, 1, 2].map((ply) => moveNumber(white, ply))).toEqual(['1.', '1...', '2.']);
    expect([0, 1, 2].map((ply) => moveNumber(black, ply))).toEqual(['34...', '35.', '35...']);
    expect(numberedLine(white, ['Kf7', 'Kh7', 'Rh1#'])).toBe('1. Kf7 Kh7 2. Rh1#');
    expect(numberedLine(black, ['Kf2', 'Kh2', 'Rh8#'])).toBe('34... Kf2 35. Kh2 Rh8#');
  });
});

describe('the line shown for a position calculated in full', () => {
  const quiet = positionFromFen('7k/8/5K2/8/8/8/8/6R1 w - - 0 1').pos!;
  const main = ['f6f7', 'h8h7', 'g1h1', 'h7g5'].map(hop) as NormalMove[];
  const sans = (pos: Chess, line: readonly NormalMove[]) => {
    const at = pos.clone();
    return line.map((move) => {
      const san = makeSan(at, move);
      at.play(move);
      return san;
    });
  };

  it('is the set\'s main line up to your last move when it begins with your first move', () => {
    const plan: PlanNode = { move: hop('f6f7'), general: { move: hop('g1h1'), specific: [] }, specific: [] };
    expect(sans(quiet, lineToShow(quiet, plan, main, 2))).toEqual(['Kf7', 'Kh7', 'Rh1#']);
  });

  it('is the line you wrote when you began with another move', () => {
    // The same mate with the set's line taken away: first with the reply answered by name, then with a general answer.
    const named: PlanNode = { move: hop('f6f7'), specific: [{ reply: hop('h8h7'), node: { move: hop('g1h1'), specific: [] } }] };
    expect(sans(quiet, lineToShow(quiet, named, [hop('g1g7') as NormalMove], 2))).toEqual(['Kf7', 'Kh7', 'Rh1#']);
    const general: PlanNode = { move: hop('f6f7'), general: { move: hop('g1h1'), specific: [] }, specific: [] };
    expect(sans(quiet, lineToShow(quiet, general, [], 2))).toEqual(['Kf7', 'Kh7', 'Rh1#']);
  });
});

describe('a written line for a mate in 3', () => {
  // 1. Rg6+ 2. Rh7+ 3. Rg8#: two rooks drive the king back.
  const ladder = positionFromFen('8/8/2k5/7R/6R1/8/8/2K5 w - - 0 1').pos!;

  it('needs an answer at both depths', () => {
    const first = checkPlan(ladder, { move: hop('g4g6'), specific: [] }, 3);
    expect(first.missed).toBe(false);
    if (!first.missed) {
      expect(first.finds.length).toBeGreaterThan(1);
      expect(first.finds.every((find) => find.moves === 2)).toBe(true);
      // A mate found on the board at depth 2 is played out against a reply.
      const task = first.finds.find((find) => find.path[1] === 'Kd7')!;
      const step = findStep(task.pos, { from: sq('h5'), to: sq('h7') }, 2);
      expect(step).toMatchObject({ ok: true, mate: false });
      expect(step.reply).toBeDefined();
    }
  });

  it('is calculated with a general answer at each depth where one fits every reply', () => {
    const plan: PlanNode = {
      move: hop('g4g6'),
      general: { move: hop('h5h7'), general: { move: hop('g6g8'), specific: [] }, specific: [] },
      specific: [],
    };
    const result = checkPlan(ladder, plan, 3);
    // Against 1... Kb7, Kc7 and Kd7 the ladder works as written; the king's other squares need another line.
    expect(result.missed).toBe(false);
    if (!result.missed) expect(result.finds.every((find) => ['Kb5', 'Kc5', 'Kd5'].includes(find.path[1]!))).toBe(true);
  });
});

describe('knight routes', () => {
  it('knows the fewest jumps between two squares', () => {
    expect(knightDistance(sq('a1'), sq('a1'))).toBe(0);
    expect(knightDistance(sq('b1'), sq('c3'))).toBe(1);
    expect(knightDistance(sq('a1'), sq('b2'))).toBe(4);
    expect(knightDistance(sq('a1'), sq('h8'))).toBe(6);
    expect(knightDistance(sq('b1'), sq('f7'))).toBe(4);
  });

  it('checks a route for legal jumps and for being shortest', () => {
    expect(isShortestRoute(sq('g1'), sq('e2'), [sq('f3'), sq('d4'), sq('e2')])).toBe(false); // legal, but one jump does it
    expect(isShortestRoute(sq('b1'), sq('d4'), [sq('c3'), sq('e4')])).toBe(false); // does not arrive
    expect(isShortestRoute(sq('b1'), sq('e4'), [sq('c3'), sq('e4')])).toBe(true);
    expect(isShortestRoute(sq('b1'), sq('e4'), [sq('c4'), sq('e4')])).toBe(false); // not a knight's jump
    const route = shortestRoute(sq('a1'), sq('h8'));
    expect(isShortestRoute(sq('a1'), sq('h8'), route)).toBe(true);
  });

  it('sets only long routes when asked to', () => {
    const random = seeded(3);
    for (let index = 0; index < 50; index++) expect(randomRoute(random, 4).jumps).toBeGreaterThanOrEqual(4);
    expect(randomRoute(random).jumps).toBeGreaterThanOrEqual(1);
  });
});

describe('squares', () => {
  it('have their colors', () => {
    expect(isLight(sq('a1'))).toBe(false);
    expect(isLight(sq('h1'))).toBe(true);
    expect(isLight(sq('c7'))).toBe(false);
    expect(isLight(sq('f6'))).toBe(false);
    expect(isLight(sq('e4'))).toBe(true);
  });

  it('never come twice running, and weak ones come more often', () => {
    const random = seeded(7);
    let previous: number | undefined;
    for (let index = 0; index < 200; index++) {
      const next = pickSquare(random, previous);
      expect(next).not.toBe(previous);
      previous = next;
    }
    const line = (asked: string, ok: string, ms: string) => ({ time: '', day: '', drill: 'find', side: 'white', run: '1', gate: '', asked, answer: '', ok, ms, device: '' });
    const lines = [...Array.from({ length: 64 }, (_, square) => line('abcdefgh'[square & 7]! + ((square >> 3) + 1), '1', '900')), line('f6', '0', '900'), line('f6', '0', '4000')];
    const weights = squareWeights(lines, { drill: 'find', side: 'white' }, 1500);
    expect(weights[sq('f6')]).toBeGreaterThan(3);
    expect(weights[sq('a1')]).toBe(1);
    let hits = 0;
    for (let index = 0; index < 2000; index++) if (pickSquare(random, undefined, weights) === sq('f6')) hits += 1;
    expect(hits).toBeGreaterThan(2000 / 64 * 2);
  });
});

describe('endings', () => {
  it('read the pieces from an ending\'s name', () => {
    expect(['queen', 'rook', 'two-rooks', 'two-bishops', 'bishop-knight', 'knight-bishop'].map(lettersOfName)).toEqual(['Q', 'R', 'RR', 'BB', 'BN', 'BN']);
    expect(['lucena', 'king-pawn', 'two', ''].map(lettersOfName)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('make a position that says what the material is, for either winner', () => {
    expect(materialOf(exampleOf('BN', 'white'))).toMatchObject({ letters: 'BN', winner: 'white' });
    expect(materialOf(exampleOf('RR', 'black'))).toMatchObject({ letters: 'RR', winner: 'black' });
    const placed = randomPlacement(exampleOf('RR', 'black'), seeded(3))!;
    expect(materialOf(placed)).toMatchObject({ letters: 'RR', winner: 'black' });
    expect(placed.split(' ')[1]).toBe('b');
  });

  const answer = (part: Partial<TableAnswer>): TableAnswer => ({ category: 'win', dtm: null, checkmate: false, stalemate: false, moves: [], ...part });
  const move = (uci: string, category: string, dtm: number | null) => ({ uci, san: uci, category, dtm, checkmate: false, stalemate: false });

  it('take par from the tablebase and judge each move', () => {
    expect(parOf(answer({ dtm: 17 }))).toBe(9);
    expect(parOf(answer({ dtm: 2 }))).toBe(1);
    expect(parOf(answer({ category: 'draw' }))).toBeUndefined();
    expect(verdictOf(answer({ category: 'loss', dtm: -16 }))).toBe('winning');
    expect(verdictOf(answer({ category: 'draw' }))).toBe('thrown');
    expect(verdictOf(answer({ category: 'loss', checkmate: true, dtm: 0 }))).toBe('mate');
  });

  it('attack with the move that mates soonest, and build the shortest mate from it', async () => {
    const mating = { ...move('b7b8', 'loss', 0), checkmate: true };
    expect(bestAttack(answer({ moves: [move('a', 'draw', null), move('b', 'loss', -4), move('c', 'loss', -2)] }))!.uci).toBe('c');
    expect(bestAttack(answer({ moves: [move('b', 'loss', -4), mating] }))!.uci).toBe('b7b8');
    // King and queen: 1. Kg6 Kg8 2. Qb8#. The made-up tablebase lists a slower mate and a stalemate first.
    const answers = [
      answer({ dtm: 3, moves: [move('b7f7', 'draw', null), move('b7a7', 'loss', -4), move('f6g6', 'loss', -2)] }),
      answer({ category: 'loss', dtm: -2, moves: [move('h8g8', 'win', 1)] }),
      answer({ dtm: 1, moves: [move('b7a7', 'loss', -2), mating] }),
    ];
    const asked: string[] = [];
    const tablebase: Tablebase = {
      probe: async (fen) => {
        asked.push(fen.split(' ')[0]!);
        return answers[asked.length - 1]!;
      },
    };
    expect(await shortestMate('7k/1Q6/5K2/8/8/8/8/8 w - - 0 1', tablebase)).toEqual(['f6g6', 'h8g8', 'b7b8']);
    // One question for each half-move, and none after the mate.
    expect(asked).toEqual(['7k/1Q6/5K2/8/8/8/8/8', '7k/1Q6/6K1/8/8/8/8/8', '6k1/1Q6/6K1/8/8/8/8/8']);
  });

  it('say how far the mate is from either side to move, or that the win is gone', () => {
    expect(outlookOf(answer({ category: 'win', dtm: 5 }), true)).toEqual({ won: true, mateIn: 3 });
    expect(outlookOf(answer({ category: 'loss', dtm: -4 }), false)).toEqual({ won: true, mateIn: 2 });
    expect(outlookOf(answer({ category: 'cursed-win', dtm: null }), true)).toEqual({ won: true });
    expect(outlookOf(answer({ category: 'draw', dtm: null }), true)).toEqual({ won: false });
    expect(outlookOf(answer({ category: 'draw', dtm: null }), false)).toEqual({ won: false });
  });

  it('build the shortest mate from a position with the defender to move', async () => {
    const answers = [answer({ category: 'loss', dtm: -2, moves: [move('h8g8', 'win', 1)] }), answer({ dtm: 1, moves: [{ ...move('b7b8', 'loss', 0), checkmate: true }] })];
    let asked = 0;
    const tablebase: Tablebase = { probe: async () => answers[asked++]! };
    expect(await shortestMate('7k/1Q6/6K1/8/8/8/8/8 b - - 1 1', tablebase, 80, false)).toEqual(['h8g8', 'b7b8']);
  });

  it('defend with the reply that resists longest, or one that escapes', () => {
    expect(bestDefense(answer({ category: 'loss', moves: [move('a', 'win', 5), move('b', 'win', 13), move('c', 'win', 9)] }))!.uci).toBe('b');
    expect(bestDefense(answer({ category: 'draw', moves: [move('a', 'win', 5), move('b', 'draw', null)] }))!.uci).toBe('b');
  });

  it('make fresh positions with the pieces of an example', async () => {
    const example = '8/8/8/4k3/8/8/8/R3K3 w - - 0 1';
    expect(materialOf(example)!.letters).toBe('R');
    expect(materialOf('8/8/8/8/8/2k5/8/KBN5 w - - 0 1')!.letters).toBe('BN');
    const random = seeded(11);
    const fen = randomPlacement(example, random)!;
    expect(positionFromFen(fen).error).toBeUndefined();
    expect(fen.split(' ')[0]!.replace(/[^A-Za-z]/g, '').split('').sort().join('')).toBe('KRk');

    // A made-up tablebase that calls every position a win with a par that grows from try to try.
    let asked = 0;
    const tablebase: Tablebase = { probe: async () => answer({ dtm: 2 * (10 + ++asked) - 1 }) };
    const extra = await freshExtra(example, routine.endings, tablebase, random);
    // The longest rook mate takes 16 moves; an extra needs 0.8 of that.
    expect(extra!.par).toBe(13);
    expect(asked).toBe(3);
    expect(makeFen(positionFromFen(extra!.fen).pos!.toSetup())).toBe(extra!.fen);
  });
});
