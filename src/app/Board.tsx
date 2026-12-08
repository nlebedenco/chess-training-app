// The board: Lichess's Chessground, shown in the app's colors with the Merida
// pieces, in a frame that holds the coordinates. Every drill that shows a position uses this component.

import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Config } from '@lichess-org/chessground/config';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { useEffect, useRef } from 'react';
import { useStore } from './store/StoreContext.tsx';

/** How far a finger may slide and still count as a tap, in pixels. */
const TAP_SLACK = 12;

/** The square under a point of the board. */
function squareAt(box: DOMRect, x: number, y: number, orientation: 'white' | 'black'): Key | undefined {
  const file = Math.floor(((x - box.left) / box.width) * 8);
  const rank = 7 - Math.floor(((y - box.top) / box.height) * 8);
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return undefined;
  const [f, r] = orientation === 'white' ? [file, rank] : [7 - file, 7 - rank];
  return ('abcdefgh'[f]! + String(r + 1)) as Key;
}

export type { DrawShape, Key };

/** A position with no piece on it. */
export const EMPTY_BOARD = '8/8/8/8/8/8/8/8';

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
  /** Arrows and circles drawn over the board. */
  shapes?: DrawShape[];
  /** Squares shown in a color of their own: `asked`, `right`, `wrong` or `picked`. */
  marks?: Map<Key, string>;
  /** Called when a piece was moved on the board. */
  onMove?: (from: Key, to: Key) => void;
  /** Called when a square was tapped. */
  onSelect?: (square: Key) => void;
}

export function Board({
  fen,
  orientation = 'white',
  turn = 'white',
  dests,
  lastMove,
  check = false,
  coordinates = true,
  shapes,
  marks,
  onMove,
  onSelect,
}: BoardProps) {
  const element = useRef<HTMLDivElement>(null);
  const board = useRef<Api>(null);
  const moved = useRef(onMove);
  moved.current = onMove;
  const selected = useRef(onSelect);
  selected.current = onSelect;
  const facing = useRef(orientation);
  facing.current = orientation;
  // How pieces are moved is the device's choice, made in Settings.
  const { settings } = useStore();

  const config: Config = {
    fen,
    orientation,
    turnColor: turn,
    lastMove,
    check,
    coordinates,
    highlight: { lastMove: true, check: true, custom: marks ?? new Map() },
    movable: { free: false, color: dests ? turn : undefined, dests: dests ?? new Map(), showDests: settings.showLegalMoves },
    draggable: { enabled: settings.dragPieces },
    drawable: { enabled: false, visible: true, autoShapes: shapes ?? [] },
  };

  useEffect(() => {
    const api = Chessground(element.current!, {
      ...config,
      premovable: { enabled: false },
      animation: { duration: 180 },
      movable: { ...config.movable, events: { after: (from, to) => moved.current?.(from, to) } },
    });
    board.current = api;
    const wrap = element.current!;
    // Chessground remembers where the board is on the screen. The page around it can move the board without
    // resizing it, so the place is measured afresh at every press, before Chessground hears of it.
    const measure = () => api.state.dom.bounds.clear();
    wrap.addEventListener('mousedown', measure, { capture: true });
    wrap.addEventListener('touchstart', measure, { capture: true, passive: true });
    // Taps on squares are taken here, not from Chessground, which lets a touch on an empty square pass.
    // A mouse press counts at once; a finger counts when it is lifted where it came down, so that it can still scroll.
    let down: { id: number; x: number; y: number } | undefined;
    const tap = (x: number, y: number) => {
      // Measured on the squares themselves: the frame around them is not part of the board.
      const squares = wrap.querySelector('cg-board') ?? wrap;
      const square = squareAt(squares.getBoundingClientRect(), x, y, facing.current);
      if (square) selected.current?.(square);
    };
    const pressed = (event: PointerEvent) => {
      if (!selected.current || !event.isPrimary || event.button !== 0) return;
      if (event.pointerType === 'mouse') tap(event.clientX, event.clientY);
      else down = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const lifted = (event: PointerEvent) => {
      const from = down;
      down = undefined;
      if (!from || from.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) <= TAP_SLACK) tap(event.clientX, event.clientY);
    };
    const dropped = () => {
      down = undefined;
    };
    wrap.addEventListener('pointerdown', pressed);
    wrap.addEventListener('pointerup', lifted);
    wrap.addEventListener('pointercancel', dropped);
    // Chessground places pieces from the board's measured size, so it has to be told when that changes.
    const observer = new ResizeObserver(() => api.redrawAll());
    observer.observe(element.current!);
    return () => {
      observer.disconnect();
      wrap.removeEventListener('mousedown', measure, { capture: true });
      wrap.removeEventListener('touchstart', measure, { capture: true });
      wrap.removeEventListener('pointerdown', pressed);
      wrap.removeEventListener('pointerup', lifted);
      wrap.removeEventListener('pointercancel', dropped);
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
