// What every block does the same way: take the next item, show it, and on a
// pause hide it. An item that was on screen unanswered when the pause came is
// void and is shown afresh afterward; an answered one is done with.
//
// A block's time limit never cuts an item off. The clock is only looked at
// when the next item is asked for (each block's `next` does it), so the item
// on screen when the time runs out is still solved or given up, with its
// feedback, and the block ends after it.
//
// A block that ends without having been asked to go on (its last item moved on
// by itself) keeps that item on screen and says so, so that whatever runs the
// block can wait for a tap before anything else is shown.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Stage, clockText, useTick } from '../drills/shared.tsx';
import type { HeadNote } from '../drills/shared.tsx';
import type { BlockClock, EndedBy } from './clock.ts';

export type Next<T> = { item: T } | { end: EndedBy };

export interface Runner<T> {
  /** The item to show, with a key that changes whenever it has to start afresh. Nothing while loading or paused. */
  current: { item: T; key: number } | undefined;
  loading: boolean;
  /** Says that the item on screen has its answer: a pause no longer voids it. */
  answered: () => void;
  /** Goes on to the next item, because that was asked for: by a tap or a key. */
  advance: () => void;
  /** Goes on to the next item by itself, after an answer was shown. If the block ends here, its last item stays on screen. */
  advanceUnasked: () => void;
}

export function useRunner<T>(options: { clock: BlockClock; paused: boolean; next: () => Promise<Next<T>>; onEnd: (by: EndedBy, unasked?: boolean) => void }): Runner<T> {
  const { clock, paused } = options;
  const [current, setCurrent] = useState<{ item: T; key: number }>();
  const [loading, setLoading] = useState(true);
  const latest = useRef(options);
  latest.current = options;
  const state = useRef({ key: 0, answered: false, busy: false, ended: false, alive: true });

  const go = useCallback((unasked: boolean) => {
    const now = state.current;
    if (now.busy || now.ended) return;
    now.busy = true;
    latest.current.clock.stop();
    setLoading(true);
    void latest.current.next().then((next) => {
      now.busy = false;
      if (!now.alive) return;
      setLoading(false);
      if ('end' in next) {
        now.ended = true;
        // Nobody asked for what comes after the block, so its last item stays where it is.
        if (!unasked) setCurrent(undefined);
        latest.current.onEnd(next.end, unasked);
        return;
      }
      now.answered = false;
      now.key += 1;
      setCurrent({ item: next.item, key: now.key });
      if (!latest.current.paused) latest.current.clock.start();
    });
  }, []);
  const advance = useCallback(() => go(false), [go]);
  const advanceUnasked = useCallback(() => go(true), [go]);

  useEffect(() => {
    const now = state.current;
    now.alive = true;
    advance();
    return () => {
      now.alive = false;
      latest.current.clock.stop();
    };
  }, [advance]);

  // A pause stops the clock and hides the item; coming back shows it afresh, or the next one if it was answered.
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (paused === wasPaused.current) return;
    wasPaused.current = paused;
    const now = state.current;
    if (paused) {
      clock.stop();
      return;
    }
    if (now.ended || now.busy) return;
    if (now.answered || !current) advance();
    else {
      now.key += 1;
      setCurrent({ item: current.item, key: now.key });
      clock.start();
    }
  }, [paused, clock, current, advance]);

  return {
    current: paused ? undefined : current,
    loading,
    answered: () => {
      state.current.answered = true;
    },
    advance,
    advanceUnasked,
  };
}

/**
 * The number of the position on screen of all that the block has today, for the line above a drill; nothing for
 * a block that is not limited by its positions.
 */
export const countText = (at: number, total: number | undefined): string | undefined => (total === undefined ? undefined : `${Math.min(at, total)}/${total}`);

/**
 * The way back that the line above a drill shows when the drill gives it none of its own. The session sets it, so
 * that every screen of a session has the arrow in the same place whichever block is on it.
 */
export const HeadBack = createContext<ReactNode>(undefined);

/** Whether the block on screen is over and waits for the session's Next: the drill's own Next, which has nothing left to bring, then gives way to it. */
export const HeadOver = createContext(false);

/**
 * The line above a drill: the way back where there is one, the block, how far it is, and its buttons. How far it is
 * is told by the block's one limit: the time left, counting down, for a block limited by its time, and the
 * number of the position on screen of all, counting up from 1, for one limited by its positions. A block with neither shows the time
 * spent. A note of the drill follows: whose move it is, or how the answer went. A bare line leaves all of that
 * out; a time given takes the place of the block's own. Next, where the screen has one, is its last button, at
 * the top right.
 */
export function BlockHead({ title, clock, count, time, note, tag, bare = false, back, controls, next }: { title: string; clock: BlockClock; count?: string | undefined; time?: string | undefined; note?: HeadNote | undefined; /** A tag that leads the line under the title, such as Practice's "not recorded". */ tag?: ReactNode; bare?: boolean; back?: ReactNode; controls?: ReactNode; next?: ReactNode }) {
  useTick(500, !bare);
  const inherited = useContext(HeadBack);
  const over = useContext(HeadOver);
  const left = clock.left();
  return (
    <>
      <section className="panel block-head">
        {back ?? inherited}
        <div className="block-title">
          <h2>{title}</h2>
          {!bare && (
            <p className="muted small digits">
              {tag}
              {/* A block with neither a count nor a time limit shows the time spent, unless a tag says all there is to say. */}
              {[count, time ?? (Number.isFinite(left) ? (left > 0 ? clockText(left) : 'time is up') : count === undefined && tag === undefined ? clockText(clock.usedSeconds()) : undefined)]
                .filter((part) => part !== undefined)
                .join(' · ')}
              {note && (
                <>
                  {(count !== undefined || time !== undefined || Number.isFinite(left) || tag === undefined) && ' · '}
                  <span className={note.tone}>{note.text}</span>
                </>
              )}
            </p>
          )}
        </div>
        {(controls || next) && (
          <div className="block-controls">
            {controls}
            {!over && next}
          </div>
        )}
      </section>
    </>
  );
}

/**
 * What a block shows while it has no item on screen: the drill's own layout with the line above it, and no
 * board. The board's room is kept and holds what there is to say, such as a throbber, in its middle. So the
 * way back, the title and the buttons are where they are while the drill runs.
 */
export function BlockWait({ head, children }: { head?: ReactNode; children?: ReactNode }) {
  return <Stage head={head} prompt={<p className="asked square-name" />} board={<div className="board-room">{children}</div>} />;
}

export { BLOCK_NAMES } from './names.ts';

/** What every block is given by whatever runs it: the session, or Practice. */
export interface BlockProps {
  /** Seconds and positions the block may take; a limit left out does not apply. */
  limits: { seconds?: number | undefined; positions?: number | undefined };
  /** How many positions the block has today, where its limit is their number and the day holds fewer. */
  total?: number | undefined;
  reviewsOnly?: boolean | undefined;
  clock: BlockClock;
  paused: boolean;
  /** Buttons for the line above the drill, such as Resume. */
  controls?: ReactNode;
  /** The block is over. Unasked: it ended by itself with its last item still on screen, which is to stay until a tap. */
  onEnd: (by: EndedBy, unasked?: boolean) => void;
}
