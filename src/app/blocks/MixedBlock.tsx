// The mixed test of a consolidation session: pattern positions already seen
// and a few positions of endings already passed, in mixed order and with no
// word about which kind comes next. Each is graded as in its own drill.

import { useRef } from 'react';
import type { ReactNode } from 'react';
import type { HeadNote } from '../drills/shared.tsx';
import { gradeTimed } from '../../core/drills/grading.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import { mixedQueue, targetSecondsOf } from '../../core/training/queues.ts';
import type { MixedItem } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { EndingDrill } from '../drills/EndingDrill.tsx';
import type { EndingAnswer } from '../drills/EndingDrill.tsx';
import { LineDrill } from '../drills/LineDrill.tsx';
import type { LineAnswer } from '../drills/LineDrill.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, countText, useRunner } from './runner.tsx';
import { Throbber } from '../Throbber.tsx';
import type { BlockProps, Next } from './runner.tsx';

export function MixedBlock({ training, tablebase, limits, total, clock, paused, controls, onEnd }: BlockProps & { training: Training; tablebase: Tablebase }) {
  const routine = training.config!.routine;
  const most = limits.positions ?? routine.consolidation.mixed_test.items;
  const run = useRef<{ queue: MixedItem[]; done: number; total: number } | undefined>(undefined);

  const next = async (): Promise<Next<MixedItem>> => {
    if (!run.current) {
      const today = training.today();
      const done = training.attempts.filter((line) => line.day === today && line.block === 'mixed').length;
      // The endings are played against the tablebase; without a connection the test is patterns only.
      const queue = await mixedQueue(training, most - done, { endings: navigator.onLine });
      run.current = { queue, done, total: done + queue.length };
    }
    const now = run.current;
    if (clock.expired()) return { end: 'time' };
    if (now.done >= most) return { end: 'count' };
    const item = now.queue.shift();
    if (item) at.current = now.done + 1;
    return item ? { item } : { end: 'empty' };
  };

  /** The number of the position on screen among the block's positions: the line above counts from 1. */
  const at = useRef<number | undefined>(undefined);
  const runner = useRunner<MixedItem>({ clock, paused, next, onEnd });

  const record = (shown: MixedItem, fields: { result: string; grade: string; ms: number; moves?: number; par?: number; note: string }) => {
    runner.answered();
    run.current!.done += 1;
    const { item } = shown;
    const position = shown.type === 'pattern' ? shown.item.position : undefined;
    void training.attempt(
      {
        block: 'mixed',
        kind: 'test',
        set: item.set,
        item: item.id,
        form: item.form,
        result: fields.result,
        grade: fields.grade,
        ms: String(fields.ms),
        moves: fields.moves === undefined ? '' : String(fields.moves),
        par: fields.par === undefined ? '' : String(fields.par),
        rating: position?.rating === undefined ? '' : String(position.rating),
        rd: position?.ratingDeviation === undefined ? '' : String(position.ratingDeviation),
        note: fields.note,
      },
      `Mixed test: item ${run.current!.done} ${fields.result === 'unknown' ? 'wrong' : fields.result}`,
    );
  };

  const head = (next?: ReactNode, note?: HeadNote) => <BlockHead title={BLOCK_NAMES.mixed!} clock={clock} note={note} count={limits.positions === undefined ? undefined : countText(at.current ?? (run.current?.done ?? 0) + 1, run.current?.total ?? total ?? most)} controls={controls} next={next} />;
  if (!runner.current) return <BlockWait head={head()}>{paused ? <p>Paused. The position on screen was set aside and comes back.</p> : <Throbber label="Getting the next position" />}</BlockWait>;

  const shown = runner.current.item;
  if (shown.type === 'ending') {
    const answer = (given: EndingAnswer) => record(shown, { result: given.result, grade: given.grade, ms: given.ms, moves: given.moves, par: given.par, note: given.note });
    // As in the Endings block, the clock stands still while the tablebase is asked.
    const waits = (waiting: boolean) => (waiting ? clock.stop() : clock.start());
    return <EndingDrill key={runner.current.key} item={shown.item} tablebase={tablebase} rules={routine.endings} head={head} onWaiting={waits} onAnswer={answer} onSkip={runner.advance} onNext={runner.advance} />;
  }
  const answer = (given: LineAnswer): string | undefined => {
    const grade = gradeTimed(given.answer, given.ms, targetSecondsOf(shown.item.set, routine), routine.grading);
    record(shown, { result: given.answer, grade, ms: given.ms, note: given.note });
    return undefined;
  };
  // The clock stands still while a solved position is on screen; the next one starts it again.
  return <LineDrill key={runner.current.key} item={shown.item} head={head} onAnswer={answer} onSolved={() => clock.stop()} onNext={runner.advance} />;
}
