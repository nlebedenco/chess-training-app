// Mate in 1 and Tactics: reviews due first, then new positions, then one
// ungraded second try of each position missed today.

import { useRef } from 'react';
import type { ReactNode } from 'react';
import type { HeadNote } from '../drills/shared.tsx';
import { gradeTimed } from '../../core/drills/grading.ts';
import { fetchSets, matesQueue, tacticsPlan, targetSecondsOf, themeName } from '../../core/training/queues.ts';
import type { PositionItem } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { LineDrill } from '../drills/LineDrill.tsx';
import type { LineAnswer } from '../drills/LineDrill.tsx';
import { BLOCK_NAMES, BlockHead, BlockWait, countText, useRunner } from './runner.tsx';
import { Throbber } from '../Throbber.tsx';
import type { BlockProps, Next } from './runner.tsx';

interface Shown {
  item: PositionItem;
  retry: boolean;
}

export interface PatternBlockProps extends BlockProps {
  training: Training;
  block: 'mates1' | 'tactics';
  /** Today's limit for new mates in 1, or for new theme puzzles, after the guards. */
  newLimit?: number | undefined;
}

/** Without a limit on positions, no more than this many are read ahead for one block. */
const READ_AHEAD = 200;

const GRADE_NAMES = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' } as const;

export function PatternBlock({ training, block, limits, total, reviewsOnly, newLimit, clock, paused, controls, onEnd }: PatternBlockProps) {
  const routine = training.config!.routine;
  const title = BLOCK_NAMES[block]!;
  const run = useRef<{ queue: PositionItem[]; retries: PositionItem[]; done: number; /** The positions the block has today, those done included. */ total: number; short: string[] } | undefined>(undefined);

  const next = async (): Promise<Next<Shown>> => {
    if (!run.current) {
      const today = training.today();
      const folders = block === 'mates1' ? [routine.mates1.set] : [routine.tactics.own_games.set];
      await fetchSets(training, folders, block);
      const mine = training.attempts.filter((line) => line.day === today && line.block === block);
      const done = training.itemsOn(block, today);
      const max = (limits.positions ?? READ_AHEAD) - done;
      const options = { max, ...(reviewsOnly ? { reviewsOnly } : {}), ...(newLimit === undefined ? {} : { newLimit }) };
      const plan = max <= 0 ? { queue: [], short: [] } : block === 'mates1' ? { queue: await matesQueue(training, options), short: [] } : await tacticsPlan(training, options);
      const { queue, short } = plan;
      // Positions missed earlier today that have not had their second try yet.
      const retried = new Set(mine.filter((line) => line.kind === 'retry').map((line) => line.item));
      const retries: PositionItem[] = [];
      for (const line of mine) {
        if (line.kind === 'retry' || line.result === 'right' || retried.has(line.item)) continue;
        const position = await training.store.position(line.item);
        if (position) retries.push({ id: line.item, set: line.set, kind: 'review', form: '', position });
      }
      run.current = { queue, retries, done, total: done + queue.length, short };
    }
    const now = run.current;
    if (clock.expired()) return { end: 'time' };
    const full = limits.positions !== undefined && now.done >= limits.positions;
    const item = full ? undefined : now.queue.shift();
    if (item) {
      at.current = now.done + 1;
      return { item: { item, retry: false } };
    }
    // The second tries come after the maximum is reached and do not count toward it.
    const retry = now.retries.shift();
    if (retry) return { item: { item: retry, retry: true } };
    return { end: full ? 'count' : 'empty' };
  };

  /** The number of the position on screen among the block's positions: the line above counts from 1. */
  const at = useRef<number | undefined>(undefined);
  const runner = useRunner<Shown>({ clock, paused, next, onEnd });

  const answer = (shown: Shown, given: LineAnswer): string | undefined => {
    const { item, retry } = shown;
    const { position } = item;
    const grade = retry ? '' : gradeTimed(given.answer, given.ms, targetSecondsOf(item.set, routine), routine.grading);
    runner.answered();
    const now = run.current!;
    if (!retry) {
      now.done += 1;
      if (given.answer !== 'right') now.retries.push({ ...item, kind: 'review' });
    }
    void training.attempt(
      {
        block,
        kind: retry ? 'retry' : item.kind,
        set: item.set,
        item: item.id,
        form: item.form,
        result: given.answer,
        grade,
        ms: String(given.ms),
        moves: '',
        par: '',
        rating: position.rating === undefined ? '' : String(position.rating),
        rd: position.ratingDeviation === undefined ? '' : String(position.ratingDeviation),
        note: given.note,
      },
      `${title}: no. ${position.number}${retry ? ' second try' : ''} ${given.answer === 'unknown' ? 'wrong' : given.answer}`,
    );
    if (retry) return undefined;
    // In Mix, in reviews and in probes the theme is named only now.
    const theme = item.theme !== undefined && item.label === undefined ? ` Theme: ${themeName(item.theme)}.` : '';
    // The second tries need time left: a position missed after the time ran out is the block's last.
    const again = clock.expired() ? "The block's time is up, so it has no second try today." : 'It comes back at the end of the block for one more try.';
    return (given.answer === 'right' ? `Grade: ${GRADE_NAMES[grade as keyof typeof GRADE_NAMES]}.` : again) + theme;
  };

  // Before the first position is there, the number is what the record has.
  const done = run.current?.done ?? training.itemsOn(block, training.today());
  const count = limits.positions === undefined ? undefined : countText(at.current ?? done + 1, run.current?.total ?? total ?? limits.positions);
  const short = run.current?.short ?? [];
  const head = (next?: ReactNode, note?: HeadNote) => (
    <>
      <BlockHead title={title} clock={clock} count={runner.current?.item.retry ? 'second tries' : count} note={note} controls={controls} next={next} />
      {short.length > 0 && (
        <p className="problem small">
          Too few unseen puzzles for {short.map(themeName).join(', ')}: add more with training import.
        </p>
      )}
    </>
  );

  if (!runner.current) return <BlockWait head={head()}>{paused ? <p>Paused. The position on screen was set aside and comes back.</p> : <Throbber label="Getting the positions" />}</BlockWait>;
  const shown = runner.current.item;
  // The clock stands still while a solved position is on screen; the next one starts it again.
  return <LineDrill key={runner.current.key} item={shown.item} retry={shown.retry} head={head} onAnswer={(given) => answer(shown, given)} onSolved={() => clock.stop()} onNext={runner.advance} />;
}
