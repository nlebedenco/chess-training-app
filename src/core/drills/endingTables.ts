// Tablebases built on the device, for the endings small enough for it: a lone
// king against a king and one or two pieces, with no pawn. A table holds, for
// every such position, how far the mate is with best play from both sides. It
// is worked out backward from the mates, so that no position has to be asked
// of a server. Other endings stay with the Lichess tablebase.
//
// A table is kept for one quarter of the board only: a position is turned so
// that the lone king stands on a1-d4. Turning the board left to right or top
// to bottom changes nothing in an ending without pawns.

import { makeSan } from 'chessops/san';
import type { Position } from 'chessops/chess';
import type { NormalMove, Role } from 'chessops/types';
import { makeUci, opposite } from 'chessops/util';
import { legalMoves, positionFromFen } from '../chess/position.ts';
import { TablebaseError } from './tablebase.ts';
import type { TableAnswer, TableMove, Tablebase } from './tablebase.ts';

/** One ending's table. A byte is 0 where the side with the pieces does not win, else the half-moves to mate plus one. */
export interface EndingTable {
  /** The pieces besides the kings, as in `materialOf`: "BN" for bishop and knight. */
  letters: string;
  /** For positions with the side with the pieces to move. */
  attackerToMove: Uint8Array;
  /** For positions with the lone king to move. */
  defenderToMove: Uint8Array;
}

const ORDER = 'QRBN';
const LETTER_OF: Partial<Record<Role, string>> = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' };

/** A piece that mates with its king alone: taking the other piece away still leaves a table to look in. */
const matesAlone = (letter: string): boolean => letter === 'Q' || letter === 'R';

/**
 * The pieces of a position as letters when the device's tables answer for it:
 * one side has its king only, the other up to two pieces and no pawn. Nothing
 * for any other position.
 */
export function tableMaterial(fen: string): string | undefined {
  const placement = fen.split(' ')[0] ?? '';
  const pieces = placement.replace(/[^A-Za-z]/g, '').replace(/k/i, '').replace(/k/i, '');
  if (placement.replace(/[^Kk]/g, '').split('').sort().join('') !== 'Kk') return undefined;
  if (pieces.length > 2 || /[^QRBNqrbn]/.test(pieces)) return undefined;
  if (pieces !== pieces.toUpperCase() && pieces !== pieces.toLowerCase()) return undefined;
  return pieces
    .toUpperCase()
    .split('')
    .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
    .join('');
}

/** Whether these pieces have a table: a bishop or a knight alone mates nobody, so there is nothing to keep. */
const hasTable = (letters: string): boolean => letters.length === 2 || matesAlone(letters);

/** The tables a table of these pieces is built from: those of what is left when the lone king takes a piece. */
export function smallerTables(letters: string): string[] {
  return letters.length === 2 ? [...new Set(letters.split(''))].filter(matesAlone) : [];
}

/** Every table that a position with these pieces is answered from, the smaller ones first. */
export function tablesFor(letters: string): string[] {
  return hasTable(letters) ? [...smallerTables(letters), letters] : [];
}

// Squares are numbered as in chessops: a1 is 0, h1 is 7, a8 is 56.

const KINDS = { Q: 0, R: 1, B: 2, N: 3 } as const;

/**
 * For each square a list of squares, in one row of numbers: the list of square
 * s is squares[starts[s]] to squares[starts[s + 1] - 1]. The squares of one
 * line of movement follow each other outward, and the last of a line has 64
 * added to it.
 */
interface Lists {
  starts: Int32Array;
  squares: Int8Array;
}

interface Geometry {
  /** The squares next to each square. */
  king: Lists;
  /** By kind of piece, the squares it reaches from each square on an empty board. */
  reach: Lists[];
  /** By kind of piece, 1 at from*64+to when it reaches one from the other on an empty board. */
  reaches: Uint8Array[];
  /** 1 at a*64+b when the two squares touch. */
  touch: Uint8Array;
  /** 1 at (from*64+to)*64+square when the square lies on the line between the two. */
  between: Uint8Array;
}

let geometry: Geometry | undefined;

function geometryOf(): Geometry {
  if (geometry) return geometry;
  /** The squares reached from a square, line by line; with `ends`, the last square of each line is marked. */
  const steps = (from: number, jumps: [number, number][], far: boolean, ends = false): number[] => {
    const squares: number[] = [];
    for (const [files, ranks] of jumps) {
      let file = (from & 7) + files;
      let rank = (from >> 3) + ranks;
      const start = squares.length;
      while (file >= 0 && file < 8 && rank >= 0 && rank < 8) {
        squares.push(rank * 8 + file);
        if (!far) break;
        file += files;
        rank += ranks;
      }
      if (ends && squares.length > start) squares[squares.length - 1]! += 64;
    }
    return squares;
  };
  const straight: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const slanted: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const jumps: [number, number][] = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const all = Array.from({ length: 64 }, (_, square) => square);
  const flagsOf = (bySquare: number[][]): Uint8Array => {
    const flags = new Uint8Array(64 * 64);
    bySquare.forEach((squares, from) => squares.forEach((to) => (flags[from * 64 + to] = 1)));
    return flags;
  };
  const listsOf = (jumps: [number, number][], far: boolean): Lists => {
    const bySquare = all.map((from) => steps(from, jumps, far, true));
    const starts = new Int32Array(65);
    bySquare.forEach((squares, from) => (starts[from + 1] = starts[from]! + squares.length));
    return { starts, squares: Int8Array.from(bySquare.flat()) };
  };
  const kingSteps = all.map((from) => steps(from, [...straight, ...slanted], false));
  const kinds: [[number, number][], boolean][] = [
    [[...straight, ...slanted], true],
    [straight, true],
    [slanted, true],
    [jumps, false],
  ];
  const king = listsOf([...straight, ...slanted], false);
  const reach = kinds.map(([lines, far]) => listsOf(lines, far));
  const reaches = kinds.map(([lines, far]) => flagsOf(all.map((from) => steps(from, lines, far))));
  const touch = flagsOf(kingSteps);
  const between = new Uint8Array(64 * 64 * 64);
  for (const from of all) {
    for (const [files, ranks] of [...straight, ...slanted]) {
      const line = steps(from, [[files, ranks]], true);
      line.forEach((to, index) => {
        for (const square of line.slice(0, index)) between[(from * 64 + to) * 64 + square] = 1;
      });
    }
  }
  geometry = { king, reach, reaches, touch, between };
  return geometry;
}

/** Where a position stands in a table, turned so that the lone king is on a1-d4. A second piece that is not there is given as -1. */
function placeOf(lone: number, king: number, first: number, second: number): number {
  let turn = 0;
  if ((lone & 7) > 3) turn ^= 7;
  if (lone >> 3 > 3) turn ^= 56;
  const quarter = (((lone ^ turn) >> 3) << 2) | ((lone ^ turn) & 7);
  const place = (quarter * 64 + (king ^ turn)) * 64 + (first ^ turn);
  return second < 0 ? place : place * 64 + (second ^ turn);
}

const UNSET = 0;
const BARRED = 255;

/**
 * Builds the table of an ending backward from its mates. `smaller` holds the
 * tables named by `smallerTables`: where the lone king can take a piece, the
 * position is worth what is left.
 *
 * The side with the pieces is called the attacker whatever its color.
 */
export function buildEndingTable(letters: string, smaller: EndingTable[] = []): EndingTable {
  if (!hasTable(letters) || letters.length > 2 || /[^QRBN]/.test(letters)) throw new Error(`there is no table for ${letters || 'bare kings'}`);
  const { king, reach, reaches, touch, between } = geometryOf();
  const { starts: kingStarts, squares: kingSquares } = king;
  const two = letters.length === 2;
  const firstKind = KINDS[letters[0] as keyof typeof KINDS];
  const secondKind = two ? KINDS[letters[1] as keyof typeof KINDS] : -1;
  const firstReaches = reaches[firstKind]!;
  const secondReaches = two ? reaches[secondKind]! : firstReaches;
  // What is left when the lone king takes the first piece is the second, and the other way around.
  const afterFirst = two ? smaller.find((table) => table.letters === letters[1]) : undefined;
  const afterSecond = two ? smaller.find((table) => table.letters === letters[0]) : undefined;
  for (const letter of smallerTables(letters)) {
    if (!smaller.some((table) => table.letters === letter)) throw new Error(`the table for ${letters} is built from the one for ${letter}`);
  }

  const size = 16 * 64 * 64 * (two ? 64 : 1);
  const attacker = new Uint8Array(size);
  const defender = new Uint8Array(size);
  /** For a position with the lone king to move: its moves not yet known to lose. BARRED where it has a move that never loses, or the position cannot be. */
  const open = new Uint8Array(size);
  /** Positions where the lone king can take a piece and what is left still mates, by the half-moves to that mate. */
  const takes: number[][] = [];

  // Whether a piece of the attacker's attacks a square, past the squares that may stand in the way.
  const firstHits = (from: number, to: number, blockA: number, blockB: number): boolean => {
    const line = from * 64 + to;
    return firstReaches[line] === 1 && between[line * 64 + blockA] === 0 && (blockB < 0 || between[line * 64 + blockB] === 0);
  };
  const secondHits = (from: number, to: number, blockA: number, blockB: number): boolean => {
    const line = from * 64 + to;
    return secondReaches[line] === 1 && between[line * 64 + blockA] === 0 && (blockB < 0 || between[line * 64 + blockB] === 0);
  };

  /** Goes over every placement of the pieces, the lone king on its quarter of the board. */
  const everyPlace = (visit: (place: number, lone: number, king: number, first: number, second: number) => void) => {
    let place = 0;
    for (let quarter = 0; quarter < 16; quarter++) {
      const lone = (quarter >> 2) * 8 + (quarter & 3);
      for (let king = 0; king < 64; king++) {
        for (let first = 0; first < 64; first++) {
          if (!two) visit(place++, lone, king, first, -1);
          else for (let second = 0; second < 64; second++) visit(place++, lone, king, first, second);
        }
      }
    }
  };

  // The start: which positions can be at all, and for the lone king to move, its moves and the mates.
  everyPlace((place, lone, king, first, second) => {
    if (king === lone || first === lone || first === king || second === lone || second === king || second === first || touch[king * 64 + lone] === 1) {
      attacker[place] = BARRED;
      open[place] = BARRED;
      return;
    }
    const checked = firstHits(first, lone, king, second) || (two && secondHits(second, lone, king, first));
    // With the attacker to move the lone king cannot stand in check.
    if (checked) attacker[place] = BARRED;

    let moves = 0;
    let safe = false;
    for (let step = kingStarts[lone]!; step < kingStarts[lone + 1]!; step++) {
      const to = kingSquares[step]! & 63;
      if (touch[to * 64 + king] === 1) continue;
      if (to === first) {
        if (two && secondHits(second, to, king, -1)) continue;
        // Taking the piece: what is left mates, or it does not.
        const left = afterFirst ? afterFirst.attackerToMove[placeOf(to, king, second, -1)]! : 0;
        if (left === 0) safe = true;
        else {
          (takes[left - 1] ??= []).push(place);
          moves += 1;
        }
      } else if (to === second) {
        if (firstHits(first, to, king, -1)) continue;
        const left = afterSecond ? afterSecond.attackerToMove[placeOf(to, king, first, -1)]! : 0;
        if (left === 0) safe = true;
        else {
          (takes[left - 1] ??= []).push(place);
          moves += 1;
        }
      } else if (!firstHits(first, to, king, second) && !(two && secondHits(second, to, king, first))) {
        moves += 1;
      }
    }
    if (safe) open[place] = BARRED;
    else {
      open[place] = moves;
      // No move and in check is mate; no move and no check is stalemate, which stays unset.
      if (moves === 0 && checked) defender[place] = 1;
    }
  });

  // Backward, two half-moves at a time: the positions from which the attacker
  // reaches one just found lost, then those where every move of the lone king
  // leads to one of these. Each list holds the positions in the order found,
  // so that only those of the step before are gone over.
  const lostList = new Int32Array(size);
  const wonList = new Int32Array(size);
  let lostCount = 0;
  let wonCount = 0;
  for (let place = 0; place < size; place++) if (defender[place] === 1) lostList[lostCount++] = place;
  let lostDone = 0;
  let wonDone = 0;
  const firstReach = reach[firstKind]!;
  const secondReach = reach[two ? secondKind : firstKind]!;
  for (let plies = 0; ; plies += 2) {
    const won = plies + 2;
    const wonEnd = takeBack(lostList, lostDone, lostCount, wonList, wonCount, attacker, won, two, king, firstReach, secondReach, touch);
    lostDone = lostCount;
    lostCount = closeMoves(wonList, wonDone, wonEnd, lostList, lostCount, open, defender, won + 1, two, king, touch);
    wonDone = wonCount = wonEnd;
    // Taking a piece into a mate of this length is one more move known to lose.
    for (const place of takes[plies + 1] ?? []) {
      if (open[place] === BARRED) continue;
      open[place]! -= 1;
      if (open[place] === 0) {
        defender[place] = won + 1;
        lostList[lostCount++] = place;
      }
    }
    if (lostDone === lostCount && takes.length <= plies + 2) break;
    if (won + 1 >= BARRED - 2) throw new Error(`the table for ${letters} does not end`);
  }

  for (let place = 0; place < size; place++) if (attacker[place] === BARRED) attacker[place] = 0;
  return { letters, attackerToMove: attacker, defenderToMove: defender };
}

/**
 * For the positions just found lost, takes back the attacker's move that led
 * to each: the positions before are won, in `won` half-moves less one, unless
 * a shorter win was found already. They are added to `wonList`; the new count
 * of that list is given back. A position that cannot be is BARRED already.
 */
function takeBack(lostList: Int32Array, lostFrom: number, lostTo: number, wonList: Int32Array, wonCount: number, attacker: Uint8Array, won: number, two: boolean, kingSteps: Lists, firstReach: Lists, secondReach: Lists, touch: Uint8Array): number {
  const kingStarts = kingSteps.starts;
  const kingSquares = kingSteps.squares;
  const firstStarts = firstReach.starts;
  const firstSquares = firstReach.squares;
  const secondStarts = secondReach.starts;
  const secondSquares = secondReach.squares;
  const kingStride = two ? 64 * 64 : 64;
  const firstStride = two ? 64 : 1;
  for (let index = lostFrom; index < lostTo; index++) {
    const place = lostList[index]!;
    const second = two ? place & 63 : -1;
    const first = (two ? place >> 6 : place) & 63;
    const king = (two ? place >> 12 : place >> 6) & 63;
    const quarter = two ? place >> 18 : place >> 12;
    const lone = (quarter >> 2) * 8 + (quarter & 3);
    for (let step = kingStarts[king]!, end = kingStarts[king + 1]!; step < end; step++) {
      const from = kingSquares[step]! & 63;
      if (from === first || from === second || touch[from * 64 + lone] === 1) continue;
      const before = place + (from - king) * kingStride;
      if (attacker[before] === UNSET) {
        attacker[before] = won;
        wonList[wonCount++] = before;
      }
    }
    for (let step = firstStarts[first]!, end = firstStarts[first + 1]!; step < end; step++) {
      const from = firstSquares[step]! & 63;
      if (from === king || from === lone || from === second) {
        // Another piece stands on the line: the squares behind it are out of reach.
        while (firstSquares[step]! < 64) step++;
        continue;
      }
      const before = place + (from - first) * firstStride;
      if (attacker[before] === UNSET) {
        attacker[before] = won;
        wonList[wonCount++] = before;
      }
    }
    if (!two) continue;
    for (let step = secondStarts[second]!, end = secondStarts[second + 1]!; step < end; step++) {
      const from = secondSquares[step]! & 63;
      if (from === king || from === lone || from === first) {
        while (secondSquares[step]! < 64) step++;
        continue;
      }
      const before = place + (from - second);
      if (attacker[before] === UNSET) {
        attacker[before] = won;
        wonList[wonCount++] = before;
      }
    }
  }
  return wonCount;
}

/**
 * For the positions just found won, takes back the lone king's move that led
 * to each: in the position before, one more of its moves is known to lose,
 * and with the last of them the position is lost, in `lost` half-moves less
 * one. Those are added to `lostList`; the new count of that list is given back.
 */
function closeMoves(wonList: Int32Array, wonFrom: number, wonTo: number, lostList: Int32Array, lostCount: number, open: Uint8Array, defender: Uint8Array, lost: number, two: boolean, kingSteps: Lists, touch: Uint8Array): number {
  const kingStarts = kingSteps.starts;
  const kingSquares = kingSteps.squares;
  for (let index = wonFrom; index < wonTo; index++) {
    const place = wonList[index]!;
    const second = two ? place & 63 : -1;
    const first = (two ? place >> 6 : place) & 63;
    const king = (two ? place >> 12 : place >> 6) & 63;
    const quarter = two ? place >> 18 : place >> 12;
    const lone = (quarter >> 2) * 8 + (quarter & 3);
    for (let step = kingStarts[lone]!, end = kingStarts[lone + 1]!; step < end; step++) {
      const from = kingSquares[step]! & 63;
      if (from === king || from === first || from === second || touch[from * 64 + king] === 1) continue;
      const before = placeOf(from, king, first, second);
      if (open[before] === BARRED) continue;
      open[before]! -= 1;
      if (open[before] === 0) {
        defender[before] = lost;
        lostList[lostCount++] = before;
      }
    }
  }
  return lostCount;
}

/** What a position is worth to the side to move, from the tables. */
function worthOf(pos: Position, tables: Map<string, EndingTable>): { category: string; dtm: number | null } {
  const draw = { category: 'draw', dtm: null };
  const pieces: { letter: string; square: number }[] = [];
  let attacker: 'white' | 'black' | undefined;
  for (const [square, piece] of pos.board) {
    if (piece.role === 'king') continue;
    pieces.push({ letter: LETTER_OF[piece.role]!, square });
    attacker = piece.color;
  }
  if (!attacker) return draw;
  pieces.sort((a, b) => ORDER.indexOf(a.letter) - ORDER.indexOf(b.letter));
  const table = tables.get(pieces.map((piece) => piece.letter).join(''));
  if (!table) return draw;
  const place = placeOf(pos.board.kingOf(opposite(attacker))!, pos.board.kingOf(attacker)!, pieces[0]!.square, pieces[1]?.square ?? -1);
  const moving = pos.turn === attacker;
  const value = (moving ? table.attackerToMove : table.defenderToMove)[place]!;
  if (value === 0) return draw;
  return moving ? { category: 'win', dtm: value - 1 } : { category: 'loss', dtm: value === 1 ? 0 : 1 - value };
}

/** The best move for the side that makes it first: the nearest mate, then the draws, then the mate that is farthest off. */
const rank = (move: TableMove): number => (move.category === 'loss' ? -1000 - (move.dtm ?? 0) : move.category === 'draw' ? 0 : 1000 - (move.dtm ?? 0));

/**
 * What the tables say of a position, in the words of the Lichess tablebase.
 * `tables` holds those named by `tablesFor` for the position's pieces.
 */
export function answerFromTables(fen: string, tables: Map<string, EndingTable>): TableAnswer {
  const letters = tableMaterial(fen);
  const { pos } = positionFromFen(fen);
  if (letters === undefined || !pos) throw new TablebaseError('The tables on this device do not cover this position.');
  for (const name of tablesFor(letters)) if (!tables.has(name)) throw new TablebaseError(`The table for ${name} is missing.`);
  const moves: TableMove[] = legalMoves(pos).map((move: NormalMove) => {
    const after = pos.clone();
    after.play(move);
    const checkmate = after.isCheckmate();
    const stalemate = after.isStalemate();
    const worth = checkmate ? { category: 'loss', dtm: 0 } : stalemate ? { category: 'draw', dtm: null } : worthOf(after, tables);
    return { uci: makeUci(move), san: makeSan(pos, move), ...worth, checkmate, stalemate };
  });
  moves.sort((a, b) => rank(a) - rank(b));
  const checkmate = pos.isCheckmate();
  const stalemate = pos.isStalemate();
  const worth = checkmate ? { category: 'loss', dtm: 0 } : stalemate ? { category: 'draw', dtm: null } : worthOf(pos, tables);
  return { ...worth, checkmate, stalemate, moves };
}

/**
 * A tablebase that answers from tables. `tableOf` gives the table of an
 * ending, building it when it is not there yet.
 */
export function tableTablebase(tableOf: (letters: string) => EndingTable | Promise<EndingTable>): Tablebase {
  return {
    async probe(fen) {
      const letters = tableMaterial(fen);
      if (letters === undefined) throw new TablebaseError('The tables on this device do not cover this position.');
      const tables = new Map<string, EndingTable>();
      for (const name of tablesFor(letters)) tables.set(name, await tableOf(name));
      return answerFromTables(fen, tables);
    },
  };
}

/** The tables of the device for the positions they cover, and another tablebase for the rest, or when a table cannot be had. */
export function withTables(tables: Tablebase, other: Tablebase): Tablebase {
  return {
    async probe(fen) {
      if (tableMaterial(fen) === undefined) return other.probe(fen);
      try {
        return await tables.probe(fen);
      } catch {
        return other.probe(fen);
      }
    },
  };
}
