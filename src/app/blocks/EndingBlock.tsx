// Endings: reviews due, then the current ending, then the extras: random
// positions that were failed and are due again, then fresh ones. The
// endings the device has tables for need no connection. Any other is played
// against the Lichess tablebase: without a connection the block is offered as
// skipped.
//
// The clock counts your thinking only: it stands still while the tablebase is
// asked.

import { useEffect, useReducer, useRef } from 'react';
import type { ReactNode } from 'react';
import { freshExtra } from '../../core/drills/ending.ts';
import { tableMaterial } from '../../core/drills/endingTables.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import { endingOfSet } from '../../core/state/state.ts';
import { endingQueue, fetchSets } from '../../core/training/queues.ts';
import type { EndingItem } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { EndingDrill } from '../drills/EndingDrill.tsx';
import type { EndingAnswer } from '../drills/EndingDrill.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, useRunner } from './runner.tsx';
import { Throbber } from '../Throbber.tsx';
import type { BlockProps, Next } from './runner.tsx';

export function EndingBlock({ training, tablebase, limits, reviewsOnly, clock, paused, controls, onEnd }: BlockProps & { training: Training; tablebase: Tablebase }) {
  const routine = training.config!.routine;
  const run = useRef<{ items: EndingItem[]; extras: number; example?: string; set?: string; done: number } | undefined>(undefined);
  const [, lookAgain] = useReducer((count: number) => count + 1, 0);

  const next = async (): Promise<Next<EndingItem>> => {
    if (!run.current) {
      await fetchSets(training, ['sets/endings'], 'endings');
      const plan = await endingQueue(training, reviewsOnly ? { reviewsOnly } : {});
      const today = training.today();
      const mine = training.attempts.filter((line) => line.day === today && line.block === 'endings');
      const example = plan.current?.positions[0]?.fen;
      run.current = {
        items: plan.items,
        extras: plan.extras,
        ...(example === undefined ? {} : { example }),
        ...(plan.current?.set === undefined ? {} : { set: plan.current.set }),
        done: mine.length,
      };
    }
    const now = run.current;
    if (clock.expired()) return { end: 'time' };
    if (limits.positions !== undefined && now.done >= limits.positions) return { end: 'count' };
    const item = now.items.shift();
    if (item) {
      at.current = now.done + 1;
      return { item };
    }
    if (now.extras > 0 && now.example !== undefined && now.set !== undefined) {
      now.extras -= 1;
      try {
        const extra = await freshExtra(now.example, routine.endings, tablebase, training.random);
        if (extra) {
          at.current = now.done + 1;
          return { item: { id: extra.fen, set: now.set, kind: 'extra', form: '', fen: extra.fen } };
        }
      } catch {
        // Without the tablebase no extra can be made; the block ends with what was played.
      }
    }
    return { end: 'empty' };
  };

  /** The number of the position on screen among the block's positions: the line above counts from 1. */
  const at = useRef<number | undefined>(undefined);
  const runner = useRunner<EndingItem>({ clock, paused, next, onEnd });
  // A position the device has no table for cannot be played without a connection.
  const shown = runner.current?.item;
  const offline = shown !== undefined && !navigator.onLine && tableMaterial(shown.fen) === undefined;
  useEffect(() => {
    if (offline) clock.stop();
  }, [offline, clock]);

  const answer = (item: EndingItem, given: EndingAnswer) => {
    runner.answered();
    run.current!.done += 1;
    const what = item.kind === 'extra' ? 'an extra' : item.number === undefined ? 'a returning extra' : `no. ${item.number}`;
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
  const count = limits.positions === undefined ? undefined : `${Math.min(at.current ?? done + 1, limits.positions)}/${limits.positions}`;
  const head = (next?: ReactNode) => <BlockHead title={BLOCK_NAMES.endings!} clock={clock} count={count} controls={controls} next={next} />;

  if (offline) {
    return (
      <BlockWait head={head()}>
        <p>This ending needs an internet connection.</p>
        <div className="actions">
          <button type="button" onClick={lookAgain}>
            Try again
          </button>
          <button type="button" className="quiet" onClick={() => onEnd('skipped')}>
            Skip the block
          </button>
        </div>
      </BlockWait>
    );
  }
  if (!runner.current) return <BlockWait head={head()}>{paused ? <p>Paused. An ending in play starts again, with no grade.</p> : <Throbber label="Getting the next position" />}</BlockWait>;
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
            {endingOfSet(item.set).replaceAll('-', ' ')} · {item.kind === 'extra' ? 'a fresh extra position' : item.number === undefined ? 'a returning extra position' : item.kind === 'review' ? `review of no. ${item.number}` : `no. ${item.number}`}
          </p>
        </>
      )}
      onWaiting={(waiting) => (waiting ? clock.stop() : clock.start())}
      onAnswer={(given) => answer(item, given)}
      onSkip={runner.advance}
      onNext={runner.advance}
    />
  );
}
