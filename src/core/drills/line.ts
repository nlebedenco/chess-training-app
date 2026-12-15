// The line of a position being explored: the moves made from one starting
// position, one after the other. A move made where the same move was made
// before leads to the same place and keeps what followed; a different one
// takes its place, and what followed is dropped.

import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { makeUci } from 'chessops/util';
import { positionFromFen } from '../chess/position.ts';

/** A position of the line, and the move that led to it. Its number is how many moves of either side lead to it. */
export interface LineNode {
  id: number;
  /** None for the starting position. */
  uci?: string;
  /** The move as it is written, with its check or mate sign. */
  san?: string;
  fen: string;
}

/** A move of the line as it is written, and the position it leads to. */
export interface LineToken {
  text: string;
  node: number;
}

export class Line {
  private readonly nodes: LineNode[];

  constructor(fen: string) {
    this.nodes = [{ id: 0, fen }];
  }

  /** The last position of the line. */
  get end(): number {
    return this.nodes.length - 1;
  }

  node(id: number): LineNode {
    return this.nodes[id]!;
  }

  position(id: number): Chess {
    return positionFromFen(this.node(id).fen).pos!;
  }

  /**
   * Makes a move from a position and gives the position it leads to. The move already made there keeps the
   * rest of the line; another one takes its place and ends the line. Nothing for a move the rules do not allow.
   */
  add(from: number, move: NormalMove): number | undefined {
    const pos = this.position(from);
    if (!pos.isLegal(move)) return undefined;
    const uci = makeUci(move);
    const id = from + 1;
    if (this.nodes[id]?.uci === uci) return id;
    const san = makeSan(pos, move);
    pos.play(move);
    this.nodes.length = id;
    this.nodes.push({ id, uci, san, fen: makeFen(pos.toSetup()) });
    return id;
  }

  /** How many moves the side that moved first has made on the way to a position. */
  moves(id: number): number {
    return Math.ceil(id / 2);
  }

  /** The line as it is written. A move carries its number when White makes it, and when Black's move is the first. */
  text(): LineToken[] {
    return this.nodes.slice(1).map((node) => {
      const [, turn, , , , fullmoves] = this.node(node.id - 1).fen.split(' ');
      const number = turn === 'w' ? `${fullmoves}. ` : node.id === 1 ? `${fullmoves}... ` : '';
      return { text: `${number}${node.san}`, node: node.id };
    });
  }
}
