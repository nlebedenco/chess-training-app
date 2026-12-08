// The lines of a position being explored: a tree of moves from one starting
// position. A move made where it was made before leads to the same place; a
// different one opens another line beside the first.

import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { makeUci } from 'chessops/util';
import { positionFromFen } from '../chess/position.ts';

/** A position of the tree, and the move that led to it. */
export interface LineNode {
  id: number;
  /** None for the starting position. */
  parent?: number;
  uci?: string;
  /** The move as it is written, with its check or mate sign. */
  san?: string;
  fen: string;
  /** The moves made from here, in the order they were first made. */
  children: number[];
  /** The move from here that stepping forward takes: the one made or visited last. */
  next?: number;
}

/** A piece of the written tree: a move, which leads to a position, or a bracket around a side line. */
export interface LineToken {
  text: string;
  node?: number;
}

export class Lines {
  private readonly nodes: LineNode[];

  constructor(fen: string) {
    this.nodes = [{ id: 0, fen, children: [] }];
  }

  node(id: number): LineNode {
    return this.nodes[id]!;
  }

  position(id: number): Chess {
    return positionFromFen(this.node(id).fen).pos!;
  }

  /** Makes a move from a position and gives the position it leads to: a known one if the move was made there before. Nothing for a move the rules do not allow. */
  add(from: number, move: NormalMove): number | undefined {
    const parent = this.node(from);
    const pos = this.position(from);
    if (!pos.isLegal(move)) return undefined;
    const uci = makeUci(move);
    let id = parent.children.find((child) => this.node(child).uci === uci);
    if (id === undefined) {
      const san = makeSan(pos, move);
      pos.play(move);
      id = this.nodes.length;
      this.nodes.push({ id, parent: from, uci, san, fen: makeFen(pos.toSetup()), children: [] });
      parent.children.push(id);
    }
    parent.next = id;
    return id;
  }

  /** The positions from the start to this one. */
  path(id: number): number[] {
    const path: number[] = [];
    for (let at: number | undefined = id; at !== undefined; at = this.node(at).parent) path.unshift(at);
    return path;
  }

  /** Makes the way to a position the one that stepping forward takes. */
  follow(id: number): void {
    const path = this.path(id);
    for (let index = 0; index + 1 < path.length; index++) this.node(path[index]!).next = path[index + 1]!;
  }

  /** How many moves the side that moved first has made on the way to a position. */
  moves(id: number): number {
    return Math.ceil((this.path(id).length - 1) / 2);
  }

  /**
   * Whether the tree holds a mate from a position within so many moves of the
   * side that moved first. Only the lines whose every reply is one of
   * `replies` count: a mate against any other defense proves nothing.
   */
  matesWithin(from: number, moves: number, replies: ReadonlySet<number>): boolean {
    const first = this.node(0).fen.split(' ')[1];
    const walk = (id: number, left: number): boolean => {
      const node = this.node(id);
      const attacking = node.fen.split(' ')[1] === first;
      return node.children.some((child) => {
        if (!attacking) return replies.has(child) && walk(child, left);
        if (left === 0) return false;
        return this.node(child).san!.endsWith('#') || walk(child, left - 1);
      });
    };
    return walk(from, moves);
  }

  /**
   * The whole tree as it is written: the first line made, with every other
   * line in brackets after the move it replaces. A move carries its number
   * when White makes it, and when Black's move opens a line or follows a bracket.
   */
  text(): LineToken[] {
    const tokens: LineToken[] = [];
    const write = (id: number, numbered: boolean) => {
      const node = this.node(id);
      const [, turn, , , , fullmoves] = this.node(node.parent!).fen.split(' ');
      const number = turn === 'w' ? `${fullmoves}. ` : numbered ? `${fullmoves}... ` : '';
      tokens.push({ text: `${number}${node.san}`, node: id });
    };
    const walk = (from: number, numbered: boolean) => {
      const [main, ...others] = this.node(from).children;
      if (main === undefined) return;
      write(main, numbered);
      for (const other of others) {
        tokens.push({ text: '(' });
        write(other, true);
        walk(other, false);
        tokens.push({ text: ')' });
      }
      walk(main, others.length > 0);
    };
    walk(0, true);
    return tokens;
  }
}
