// The day's blocks with planned and used minutes: shown beside the board on a
// wide screen, where there is room for what a phone has to hide.

import { createContext, useContext } from 'react';
import type { BlockName } from '../../core/config/schema.ts';
import type { SessionView } from '../../core/session/session.ts';
import type { Training } from '../../core/training/training.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { visionRows } from './visionRows.ts';

export interface DayNow {
  view: SessionView;
  /** The training the session runs on: the device's own, or the one of a repeat. */
  training: Training;
  /** How many positions each block has today, once that is worked out. */
  totals?: ReadonlyMap<BlockName, number> | undefined;
  /** The block in progress and the seconds of its open sitting, which the record does not have yet. */
  running?: { block: string; seconds: number };
}

export const DayContext = createContext<DayNow | undefined>(undefined);

const minutes = (seconds: number): string => String(Math.floor(seconds / 60));

export function DayPanel() {
  const day = useContext(DayContext);
  if (!day) return null;
  const { view, running, training, totals } = day;
  return (
    <section className="panel day-panel" aria-label="Today's blocks">
      <h2>
        Session {view.number}
        {view.type === 'consolidation' ? ' · consolidation' : ''}
      </h2>
      <ul>
        {view.blocks.flatMap((block) => {
          const here = running?.block === block.block;
          // Vision is listed as its drills, each with the minutes it gets today.
          if (block.block === 'vision') {
            return visionRows(training, view).map((row) => (
              <li key={`vision ${row.drill}`} className={row.over ? 'over' : here && row.next ? 'here' : undefined}>
                <span>{row.name}</span>
                <span className="digits">
                  {minutes(row.usedSeconds)}/{minutes(row.seconds)}
                  {row.over ? ' ✓' : ''}
                </span>
              </li>
            ));
          }
          const used = block.usedSeconds + (here ? running.seconds : 0);
          return [
            <li key={block.block} className={here ? 'here' : block.ended ? 'over' : undefined}>
              <span>{BLOCK_NAMES[block.block]}</span>
              <span className="digits">
                {/* A block is told by its one limit: minutes used of its minutes, or positions done of its positions. */}
                {block.seconds === undefined ? `${block.items}/${totals?.get(block.block) ?? block.positions ?? '–'}` : `${minutes(used)}/${minutes(block.seconds)}`}
                {block.ended ? ' ✓' : ''}
              </span>
            </li>,
          ];
        })}
      </ul>
    </section>
  );
}
