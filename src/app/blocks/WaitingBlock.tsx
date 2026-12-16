// A block that waits to be started, off the clock: drawn as its drill will be,
// with the line above it, an empty board and a dash where the drill says what
// is asked, so that nothing moves when Start is tapped. No position is shown
// before the clock runs. Start stands under everything else, as it does under
// a Vision run that waits.

import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { BlockProgress } from '../../core/session/session.ts';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import { Stage } from '../drills/shared.tsx';
import { BlockClock } from './clock.ts';
import { BLOCK_NAMES, BlockHead } from './runner.tsx';

export function WaitingBlock({ block, controls, onStart }: { block: BlockProgress; controls?: ReactNode; onStart: () => void }) {
  // A clock that stands still: the line above shows what the block has left.
  const clock = useMemo(() => new BlockClock(block.seconds, block.usedSeconds), [block.seconds, block.usedSeconds]);
  // Before Start the count says how many positions are done, 0 of all at first, as a block limited by time shows
  // the time it has. Once a position is on screen the count is its number.
  const count = block.positions === undefined ? undefined : `${Math.min(block.items, block.positions)}/${block.positions}`;
  return (
    <Stage
      board={<Board fen={EMPTY_BOARD} orientation="white" coordinates={block.block !== 'knight'} />}
      head={<BlockHead title={BLOCK_NAMES[block.block]!} clock={clock} count={count} controls={controls} />}
      // The room above the board is the same in every drill. Knight routes names its route there; the other
      // drills leave it empty.
      prompt={<p className="asked square-name">{block.block === 'knight' ? '–' : ''}</p>}
    >
      <div className="actions drill-start">
        <button type="button" onClick={onStart} autoFocus>
          Start
        </button>
      </div>
    </Stage>
  );
}
