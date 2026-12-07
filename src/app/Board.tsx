// The board: Lichess's Chessground, shown in the app's colours with the Merida
// pieces. Every drill that shows a position uses this component.

import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Config } from '@lichess-org/chessground/config';
import type { Key } from '@lichess-org/chessground/types';
import { useEffect, useRef } from 'react';

export interface BoardProps {
  /** The position to show. */
  fen: string;
  /** The side at the bottom. */
  orientation?: 'white' | 'black';
  /** The side to move. */
  turn?: 'white' | 'black';
  /** Where each piece of the side to move may go. Left out, nothing can be moved. */
  dests?: Map<Key, Key[]>;
  /** The two squares of the last move, shown as a highlight. */
  lastMove?: [Key, Key];
  /** Whether the side to move is in check. */
  check?: boolean;
  /** Whether file letters and rank numbers are shown. */
  coordinates?: boolean;
  /** Called when a piece was moved on the board. */
  onMove?: (from: Key, to: Key) => void;
}

export function Board({ fen, orientation = 'white', turn = 'white', dests, lastMove, check = false, coordinates = true, onMove }: BoardProps) {
  const element = useRef<HTMLDivElement>(null);
  const board = useRef<Api>(null);
  const moved = useRef(onMove);
  moved.current = onMove;

  const config: Config = {
    fen,
    orientation,
    turnColor: turn,
    lastMove,
    check,
    coordinates,
    movable: { free: false, color: dests ? turn : undefined, dests: dests ?? new Map(), showDests: true },
  };

  useEffect(() => {
    const api = Chessground(element.current!, {
      ...config,
      premovable: { enabled: false },
      drawable: { enabled: false },
      animation: { duration: 180 },
      movable: { ...config.movable, events: { after: (from, to) => moved.current?.(from, to) } },
    });
    board.current = api;
    // Chessground places pieces from the board's measured size, so it has to be told when that changes.
    const observer = new ResizeObserver(() => api.redrawAll());
    observer.observe(element.current!);
    return () => {
      observer.disconnect();
      api.destroy();
      board.current = null;
    };
    // The board is made once; the effect below keeps it up to date.
  }, []);

  useEffect(() => {
    board.current?.set(config);
  });

  return (
    <div className="board">
      <div ref={element} className="cg-wrap" />
    </div>
  );
}
