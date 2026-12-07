// Routine: the day's training. Until the session exists, each block of the
// day is started here on its own, with the limits of a standard day.

import { useState } from 'react';
import type { ReactNode } from 'react';
import type { BlockName } from '../../core/config/schema.ts';
import { dueItems } from '../../core/state/state.ts';
import type { Drill } from '../../core/state/state.ts';
import { BlockClock } from '../blocks/clock.ts';
import type { EndedBy } from '../blocks/clock.ts';
import { CalcBlock } from '../blocks/CalcBlock.tsx';
import { EndingBlock } from '../blocks/EndingBlock.tsx';
import { KnightBlock } from '../blocks/KnightBlock.tsx';
import { PatternBlock } from '../blocks/PatternBlock.tsx';
import { BLOCK_NAMES } from '../blocks/runner.tsx';
import type { BlockProps } from '../blocks/runner.tsx';
import { VisionBlock } from '../blocks/VisionBlock.tsx';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { useTraining } from '../TrainingContext.tsx';

const ENDED: Record<EndedBy, string> = {
  time: 'its time was up',
  count: 'its number of positions was reached',
  empty: 'nothing was left to do',
  skipped: 'it was skipped',
  stopped: 'you stopped it',
};

const DRILLS: Partial<Record<BlockName, Drill>> = { mates1: 'mates1', tactics: 'tactics', calc: 'calc', endings: 'endings' };

export function Routine() {
  const { state } = useStore();
  const { training, tablebase } = useTraining();
  const [running, setRunning] = useState<{ block: BlockName; clock: BlockClock; limits: BlockProps['limits'] }>();
  const [ended, setEnded] = useState<string>();

  if (!state) return null;
  if (!state.config) {
    return (
      <div className="page">
        <Head />
        <section className="panel">
          <p>
            {state.configFindings.length > 0
              ? 'The config of the data store has errors, so no training can run. They are listed on the Sets screen.'
              : 'The data store has not been read yet. A connection is needed the first time.'}
          </p>
        </section>
      </div>
    );
  }
  if (!training) {
    return (
      <div className="page">
        <Head />
        <p className="muted">Reading the record…</p>
      </div>
    );
  }

  if (running) {
    const end = (by: EndedBy) => {
      setEnded(`${BLOCK_NAMES[running.block]} ended: ${ENDED[by]}.`);
      setRunning(undefined);
    };
    const props: BlockProps = {
      limits: running.limits,
      clock: running.clock,
      paused: false,
      controls: (
        <button type="button" className="quiet" onClick={() => end('stopped')}>
          Stop
        </button>
      ),
      onEnd: end,
    };
    let block: ReactNode;
    switch (running.block) {
      case 'vision':
        block = <VisionBlock training={training} {...props} />;
        break;
      case 'knight':
        block = <KnightBlock training={training} {...props} />;
        break;
      case 'mates1':
      case 'tactics':
        block = <PatternBlock training={training} block={running.block} {...props} />;
        break;
      case 'calc':
        block = <CalcBlock training={training} {...props} />;
        break;
      case 'endings':
        block = <EndingBlock training={training} tablebase={tablebase} {...props} />;
        break;
      default:
        block = null;
    }
    return block;
  }

  const today = training.today();
  const entries = state.config.blocks.standard.filter((entry) => entry.block !== 'break' && entry.block !== 'mixed');
  return (
    <div className="page">
      <Head />
      {ended && (
        <p className="banner" role="status">
          {ended}
        </p>
      )}
      <section className="panel">
        <h2>Today&apos;s blocks</h2>
        <ul className="rows">
          {entries.map((entry) => {
            const drill = DRILLS[entry.block];
            const due = drill ? dueItems(training.state, drill, today).length : undefined;
            const limits = { seconds: entry.minutes * 60, ...(entry.positions === undefined ? {} : { positions: entry.positions }) };
            return (
              <li key={entry.block}>
                <button
                  type="button"
                  className="row"
                  onClick={() => {
                    setEnded(undefined);
                    setRunning({ block: entry.block, clock: new BlockClock(limits.seconds), limits });
                  }}
                >
                  <span className="row-name">{BLOCK_NAMES[entry.block]}</span>
                  <span className="row-count digits">
                    {entry.minutes} min{entry.positions === undefined ? '' : ` or ${entry.positions}`}
                    {due === undefined ? '' : ` · ${due} due`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="muted small">Each block runs on its own for now, with the limits of a standard day. The day&apos;s session, with its clock and its order, comes next.</p>
      </section>
    </div>
  );
}

function Head() {
  return (
    <header className="page-head">
      <h1>Routine</h1>
      <SyncStatus />
    </header>
  );
}
