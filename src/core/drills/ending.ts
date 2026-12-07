// Endings: you play the winning side against the defense that resists
// longest, and your moves are counted against par, the shortest possible mate.

import { Board } from 'chessops/board';
import { makeFen, parseFen } from 'chessops/fen';
import type { Piece, Square } from 'chessops/types';
import { opposite, parseUci } from 'chessops/util';
import { positionFromFen } from '../chess/position.ts';
import type { Routine } from '../config/schema.ts';
import type { TableAnswer, TableMove, Tablebase } from './tablebase.ts';

/** Par for a won position with the winner to move: the shortest mate in moves, from the tablebase's count of half-moves. */
export function parOf(answer: TableAnswer): number | undefined {
  if (answer.category !== 'win' || answer.dtm === null) return undefined;
  return Math.ceil(Math.abs(answer.dtm) / 2);
}

/** What your move did, judged from the position after it with the defender to move. */
export type Verdict = 'mate' | 'winning' | 'thrown';

export function verdictOf(answer: TableAnswer): Verdict {
  if (answer.checkmate) return 'mate';
  // The defender to move is lost: the win is still there. A loss that the 50-move rule would save is still counted by your moves.
  return answer.category === 'loss' || answer.category === 'blessed-loss' || answer.category === 'maybe-loss' ? 'winning' : 'thrown';
}

/**
 * What the tablebase says of a position, seen from the winner: whether the win
 * is there, and in how many of the winner's moves the mate comes with best play.
 */
export function outlookOf(answer: TableAnswer, winnerToMove: boolean): { won: boolean; mateIn?: number } {
  const winning = winnerToMove ? ['win', 'cursed-win', 'maybe-win'] : ['loss', 'blessed-loss', 'maybe-loss'];
  const won = winning.includes(answer.category);
  if (!won || answer.dtm === null) return { won };
  return { won, mateIn: Math.ceil(Math.abs(answer.dtm) / 2) };
}

/** The defender's reply that resists longest: one that escapes the loss if there is any, else the one with the farthest mate. */
export function bestDefense(answer: TableAnswer): TableMove | undefined {
  // Each move is valued for the side that moves next, the winner: anything but a win for it is an escape.
  const escape = answer.moves.find((move) => move.category !== 'win' && move.category !== 'cursed-win' && move.category !== 'maybe-win');
  if (escape) return escape;
  let best: TableMove | undefined;
  for (const move of answer.moves) {
    if (move.dtm === null) continue;
    if (!best || Math.abs(move.dtm) > Math.abs(best.dtm!)) best = move;
  }
  // Without mate distances the tablebase's own order is the best there is.
  return best ?? answer.moves[0];
}

/** The winner's move that mates soonest: of the moves that keep the win, the one with the nearest mate. */
export function bestAttack(answer: TableAnswer): TableMove | undefined {
  let best: TableMove | undefined;
  for (const move of answer.moves) {
    if (move.checkmate) return move;
    // After the winner's move the defender is to move and is mated: that distance is counted below zero.
    if (move.dtm === null || move.dtm >= 0) continue;
    if (!best || Math.abs(move.dtm) < Math.abs(best.dtm!)) best = move;
  }
  // Without mate distances the tablebase's own order is the best there is.
  return best ?? answer.moves[0];
}

/**
 * The shortest mate from a won position, as moves in UCI notation: the winner
 * takes the nearest mate and the defender resists longest. From a position
 * with the winner to move this is the line par is counted on. It costs one question to the
 * tablebase for each half-move. The tablebase's own main line will not do: it
 * plays for the 50-move rule, and gives up a piece where that resets the count.
 */
export async function shortestMate(fen: string, tablebase: Tablebase, maxPlies = 80, winnerToMove = true): Promise<string[]> {
  const { pos } = positionFromFen(fen);
  if (!pos) return [];
  const line: string[] = [];
  let winner = winnerToMove;
  while (line.length < maxPlies) {
    const answer = await tablebase.probe(makeFen(pos.toSetup()));
    if (answer.checkmate || answer.stalemate) break;
    const chosen = winner ? bestAttack(answer) : bestDefense(answer);
    const move = chosen ? parseUci(chosen.uci) : undefined;
    if (!chosen || !move || !pos.isLegal(move)) break;
    pos.play(move);
    line.push(chosen.uci);
    if (chosen.checkmate) break;
    winner = !winner;
  }
  return line;
}

/** The longest mates with perfect play, in moves, for the elementary mates: facts of chess, not settings of the routine. */
const LONGEST_MATE: Record<string, number> = { Q: 10, R: 16, RR: 7, BB: 19, BN: 33 };

/** The pieces of a position besides the kings, as the winner's letters in a fixed order: "BN" for bishop and knight. */
export function materialOf(fen: string): { letters: string; pieces: Piece[]; winner: 'white' | 'black' } | undefined {
  const setup = parseFen(fen);
  if (setup.isErr) return undefined;
  const pieces = [...setup.value.board].map(([, piece]) => piece).filter((piece) => piece.role !== 'king');
  const winner = setup.value.turn;
  const letter = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: 'P', king: 'K' } as const;
  const letters = pieces
    .filter((piece) => piece.color === winner)
    .map((piece) => letter[piece.role])
    .sort((a, b) => 'QRBNP'.indexOf(a) - 'QRBNP'.indexOf(b))
    .join('');
  return { letters, pieces, winner };
}

const PIECE_WORDS: Record<string, string> = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' };

/**
 * The pieces an ending's name spells, as the winner's letters: "two-rooks" is
 * RR, "bishop-knight" is BN. Nothing for a name that is not made of piece
 * names, such as "lucena".
 */
export function lettersOfName(name: string): string | undefined {
  const letters: string[] = [];
  let times = 1;
  for (const word of name.toLowerCase().split('-')) {
    if (word === 'two') {
      times = 2;
      continue;
    }
    const letter = PIECE_WORDS[word.replace(/s$/, '')];
    if (letter === undefined) return undefined;
    for (let count = 0; count < times; count++) letters.push(letter);
    times = 1;
  }
  if (letters.length === 0 || letters.length > 8 || times !== 1) return undefined;
  return letters.sort((a, b) => 'QRBNP'.indexOf(a) - 'QRBNP'.indexOf(b)).join('');
}

/**
 * A position with the two kings and those pieces for the winner, who is to
 * move. It only says what the material is: `randomPlacement` and `freshExtra`
 * place the pieces themselves.
 */
export function exampleOf(letters: string, winner: 'white' | 'black'): string {
  const row = `${letters}${letters.length < 8 ? 8 - letters.length : ''}`;
  return winner === 'white' ? `4k3/8/8/8/8/8/${row}/4K3 w - - 0 1` : `4K3/8/8/8/8/8/${row.toLowerCase()}/4k3 b - - 0 1`;
}

/** A random legal placement of the same pieces as `example`, with the same side to move. Not yet known to be won. */
export function randomPlacement(example: string, random: () => number): string | undefined {
  const material = materialOf(example);
  if (!material) return undefined;
  const all: Piece[] = [{ role: 'king', color: 'white' }, { role: 'king', color: 'black' }, ...material.pieces];
  for (let attempt = 0; attempt < 200; attempt++) {
    const board = Board.empty();
    const taken = new Set<Square>();
    for (const piece of all) {
      let square: Square;
      do square = Math.floor(random() * 64);
      while (taken.has(square) || (piece.role === 'pawn' && (square < 8 || square >= 56)));
      taken.add(square);
      board.set(square, piece);
    }
    const fen = `${makeFen({ ...parseFen(example).unwrap(), board }).split(' ')[0]} ${material.winner === 'white' ? 'w' : 'b'} - - 0 1`;
    if (positionFromFen(fen).pos) return fen;
  }
  return undefined;
}

/**
 * A fresh extra position for an ending: a random placement of its pieces that
 * is won and among the hardest, by the share of the longest possible mate that
 * the config asks for. Each try costs one question to the tablebase.
 */
export async function freshExtra(
  example: string,
  rules: Routine['endings'],
  tablebase: Tablebase,
  random: () => number,
  tries = 12,
): Promise<{ fen: string; par: number } | undefined> {
  const letters = materialOf(example)?.letters ?? '';
  const longest = LONGEST_MATE[letters];
  let hardest: { fen: string; par: number } | undefined;
  for (let attempt = 0; attempt < tries; attempt++) {
    const fen = randomPlacement(example, random);
    if (fen === undefined) return undefined;
    const par = parOf(await tablebase.probe(fen));
    if (par === undefined) continue;
    if (!hardest || par > hardest.par) hardest = { fen, par };
    if (longest !== undefined && par >= rules.extras.min_share_of_longest_par * longest) return hardest;
  }
  // For other material the longest mate is not known here: the hardest of the tries is taken.
  return hardest;
}

/** The side that defends in a position where the winner is to move. */
export const defenderOf = (fen: string): 'white' | 'black' => opposite(fen.split(' ')[1] === 'w' ? 'white' : 'black');
