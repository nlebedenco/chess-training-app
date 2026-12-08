// Endings: reviews due, then the current ending, then its fresh extras. The
// block needs the tablebase, so without a connection it is offered as skipped.

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { freshExtra } from '../../core/drills/ending.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import { endingOfSet } from '../../core/state/state.ts';
import { endingQueue, fetchSets } from '../../core/training/queues.ts';
import type { EndingItem } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { EndingDrill } from '../drills/EndingDrill.tsx';
import type { EndingAnswer } from '../drills/EndingDrill.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, useRunner } from './runner.tsx';
import type { BlockProps, Next } from './runner.tsx';

export function EndingBlock({ training, tablebase, limits, reviewsOnly, clock, paused, controls, onEnd }: BlockProps & { training: Training; tablebase: Tablebase }) {
  const routine = training.config!.routine;
  const run = useRef<{ items: EndingItem[]; extras: number; example?: string; set?: string; done: number } | undefined>(undefined);
  const [offline, setOffline] = useState(() => !navigator.onLine);

  const next = async (): Promise<Next<EndingItem>> => {
    if (!run.current) {
      await fetchSets(training, ['sets/endings'], 'endings');
      const plan = await endingQueue(training, reviewsOnly ? { reviewsOnly } : {});
      const today = training.today();
      const mine = training.attempts.filter((line) => line.day === today && line.block === 'endings');
      const example = plan.current?.positions[0]?.fen;
      run.current = {
        items: plan.items,
        // Extras already played today are not made again.
        extras: Math.max(0, plan.extras - mine.filter((line) => line.kind === 'extra').length),
        ...(example === undefined ? {} : { example }),
        ...(plan.current?.set === undefined ? {} : { set: plan.current.set }),
        done: mine.length,
      };
    }
    const now = run.current;
    if (clock.expired()) return { end: 'time' };
    if (limits.positions !== undefined && now.done >= limits.positions) return { end: 'count' };
    const item = now.items.shift();
    if (item) return { item };
    if (now.extras > 0 && now.example !== undefined && now.set !== undefined) {
      now.extras -= 1;
      try {
        const extra = await freshExtra(now.example, routine.endings, tablebase, training.random);
        if (extra) return { item: { id: extra.fen, set: now.set, kind: 'extra', form: '', fen: extra.fen } };
      } catch {
        // Without the tablebase no extra can be made; the block ends with what was played.
      }
    }
    return { end: 'empty' };
  };

  const runner = useRunner<EndingItem>({ clock, paused: paused || offline, next, onEnd });

  const answer = (item: EndingItem, given: EndingAnswer) => {
    runner.answered();
    run.current!.done += 1;
    const what = item.kind === 'extra' ? 'an extra' : `no. ${item.number}`;
    void training.attempt(
      {
        block: 'endings',
        kind: item.kind,
        set: item.set,
        item: item.id,
        form: item.form,
        result: given.result,
        grade: given.grade,
        ms: String(given.ms),
        moves: String(given.moves),
        par: String(given.par),
        rating: '',
        rd: '',
        note: given.note,
      },
      `Endings: ${endingOfSet(item.set)} ${what} ${given.result === 'unknown' ? 'failed' : given.result}`,
    );
  };

  const done = run.current?.done ?? 0;
  const count = limits.positions === undefined ? `${done} done` : `${Math.min(done, limits.positions)}/${limits.positions}`;
  const head = (next?: ReactNode) => <BlockHead title={BLOCK_NAMES.endings!} clock={clock} count={count} controls={controls} next={next} />;

  if (offline) {
    return (
      <BlockWait head={head()}>
        <p>Endings need an internet connection.</p>
        <div className="actions">
          <button type="button" onClick={() => setOffline(!navigator.onLine)}>
            Try again
          </button>
          <button type="button" className="quiet" onClick={() => onEnd('skipped')}>
            Skip the block
          </button>
        </div>
      </BlockWait>
    );
  }
  if (!runner.current) return <BlockWait head={head()}>{paused ? <p>Paused. An ending in play starts again, with no grade.</p> : <p className="muted">Getting the positions…</p>}</BlockWait>;
  const item = runner.current.item;
  return (
    <EndingDrill
      key={runner.current.key}
      item={item}
      tablebase={tablebase}
      rules={routine.endings}
      head={(next) => (
        <>
          {head(next)}
          <p className="muted small drill-note">
            {endingOfSet(item.set).replaceAll('-', ' ')} · {item.kind === 'extra' ? 'a fresh extra position' : item.kind === 'review' ? `review of no. ${item.number}` : `no. ${item.number}`}
          </p>
        </>
      )}
      onAnswer={(given) => answer(item, given)}
      onSkip={runner.advance}
      onNext={runner.advance}
    />
  );
}
