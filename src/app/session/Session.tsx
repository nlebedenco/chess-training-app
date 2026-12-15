// The running session: the day's blocks one after the other, each sitting
// written to the session file when it starts and when it ends, with the
// session clock, pause, the break, and the hand-over to another device.
//
// Between two blocks the next one waits for Start, off the clock. The break is
// no block to start or to skip: it is a wait on the wall clock, counted from
// the end of the block before it, during which the next block cannot start.
//
// Every screen of a session has the back arrow at its top left. It leaves the
// session as it stands, which for the day's session is a pause, and leads to
// the Routine page.
//
// A drill that ends by itself (a Vision run whose time is up, a block whose
// last position moved on without a tap) stays on screen with Next at the top
// right, so that the screen changes only when that is tapped.
//
// A repeat of the day's session runs here too, on a training that records
// nothing. Its back arrow drops it, and it alone has Skip at the top right,
// which passes over the drill on screen.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { BlockName } from '../../core/config/schema.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import type { SessionLine } from '../../core/record/files.ts';
import { guardedLimit, guardsOn } from '../../core/session/guards.ts';
import { closeLine, holding, openLine } from '../../core/session/session.ts';
import type { BlockProgress, SessionView } from '../../core/session/session.ts';
import { matesNewPerDay } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { BackArrow } from '../BackArrow.tsx';
import { CalcBlock } from '../blocks/CalcBlock.tsx';
import { BlockClock } from '../blocks/clock.ts';
import type { EndedBy } from '../blocks/clock.ts';
import { EndingBlock } from '../blocks/EndingBlock.tsx';
import { KnightBlock } from '../blocks/KnightBlock.tsx';
import { MixedBlock } from '../blocks/MixedBlock.tsx';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { PatternBlock } from '../blocks/PatternBlock.tsx';
import { HeadBack, HeadOver } from '../blocks/runner.tsx';
import type { BlockProps } from '../blocks/runner.tsx';
import { VisionBlock } from '../blocks/VisionBlock.tsx';
import { clockText, useTick } from '../drills/shared.tsx';
import { drillDone } from '../feedback.ts';
import { useStore } from '../store/StoreContext.tsx';
import { Throbber } from '../Throbber.tsx';
import { DayContext } from './DayPanel.tsx';
import { forgetSitting, keepScreenOn, saveSitting, setSessionOpen } from './sitting.ts';

/** The sitting in progress on a block. */
interface Sitting {
  block: BlockName;
  limits: BlockProps['limits'];
  reviewsOnly: boolean;
  /** Today's limit for new mates in 1, after the guards. */
  newLimit?: number;
  line: SessionLine;
  clock: BlockClock;
  /** The block's active seconds before this sitting. */
  usedBefore: number;
  paused: boolean;
  /** Whether this sitting's line has its end written. */
  closed: boolean;
  /** The block ended by itself: its last screen stays until Next is tapped. */
  over?: boolean;
}

const ENDED: Record<string, string> = {
  time: 'its time was up',
  count: 'its number was reached',
  empty: 'nothing was left to do',
  skipped: 'it was skipped',
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

/** How often the open sitting's clock is saved on the device. */
const SAVE_EVERY_MS = 5000;

export interface SessionProps {
  training: Training;
  tablebase: Tablebase;
  /** Today's session as the record has it. */
  view: SessionView;
  /** The session was held by another device: the first sitting here has to reach the store before any drill starts. */
  claim: boolean;
  /** Called when the session leaves the screen: paused, moved, closed by midnight, or finished. */
  onLeave: (why: { finished?: boolean; message?: string }) => void;
}

export function Session({ training, tablebase, view, claim, onLeave }: SessionProps) {
  const { store, unrecorded } = training;
  const { state: storeState } = useStore();
  const config = training.config!;
  const { routine } = config;
  const [sitting, setSitting] = useState<Sitting>();
  const [stage, setStage] = useState<'claiming' | 'between' | 'block'>(claim ? 'claiming' : 'between');
  /** When this screen came up: the break counts from here when the record does not say when the block before it ended. */
  const arrived = useRef(Date.now());
  const live = useRef<Sitting | undefined>(undefined);
  const latest = useRef({ view, onLeave });
  latest.current = { view, onLeave };
  useTick(500);

  const set = (next: Sitting | undefined) => {
    live.current = next;
    setSitting(next);
  };

  /** Writes the end of the open sitting. */
  const close = (by: string): Promise<void> => {
    const now = live.current;
    if (!now || now.closed) return Promise.resolve();
    now.closed = true;
    const activeSeconds = now.clock.usedSeconds() - now.usedBefore;
    const ended = new Date().toISOString();
    forgetSitting();
    return training
      .sessionLine(
        () => closeLine(now.line, { ended, activeSeconds, items: training.itemsSince(now.block, now.line.day, now.line.started), endedBy: by }),
        `#${now.line.session} ${BLOCK_NAMES[now.block]}: ${by === 'pause' ? 'paused' : by === 'moved' ? 'continued on another device' : by === 'midnight' ? 'closed at midnight' : ENDED[by]}`,
      )
      .then(() => store.push());
  };

  const open = (block: BlockProgress, clock: BlockClock, usedBefore: number): Sitting => {
    const now = latest.current.view;
    const guards = guardsOn(training.state, training.attempts, now.day, routine, Object.fromEntries(now.blocks.map((entry) => [entry.block, entry.seconds])));
    const guarded = block.block === 'mates1' || block.block === 'tactics' || block.block === 'endings' ? guards.backlog[block.block].active : false;
    const line = openLine(now, block, { started: new Date().toISOString(), device: training.label, app: __APP_VERSION__ });
    const next: Sitting = {
      block: block.block,
      limits: { seconds: block.seconds, ...(block.positions === undefined ? {} : { positions: block.positions }) },
      // A block under its backlog guard takes no new items until the backlog clears.
      reviewsOnly: block.reviewsOnly === true || guarded,
      ...(block.block === 'mates1' ? { newLimit: guardedLimit(matesNewPerDay(training.state, routine), guards, routine) } : {}),
      ...(block.block === 'tactics' ? { newLimit: guardedLimit(routine.tactics.mix.per_day.max, guards, routine) } : {}),
      line,
      clock,
      usedBefore,
      paused: false,
      closed: false,
    };
    return next;
  };

  const startBlock = (block: BlockProgress) => {
    const next = open(block, new BlockClock(block.seconds, block.usedSeconds), block.usedSeconds);
    set(next);
    setStage('block');
    void training.sessionLine(next.line, `#${next.line.session} ${BLOCK_NAMES[block.block]} started`).then(() => store.push());
  };

  const pause = () => {
    const now = live.current;
    // A block that is over has nothing left to pause.
    if (!now || now.paused || now.over) return;
    void close('pause');
    set({ ...now, paused: true, closed: true });
  };

  const resume = () => {
    const now = live.current;
    const block = latest.current.view.blocks.find((entry) => entry.block === now?.block);
    if (!now || !now.paused || !block) return;
    const next = { ...open(block, now.clock, now.clock.usedSeconds()), limits: now.limits, reviewsOnly: now.reviewsOnly, ...(now.newLimit === undefined ? {} : { newLimit: now.newLimit }) };
    set(next);
    void training.sessionLine(next.line, `#${next.line.session} ${BLOCK_NAMES[next.block]} resumed`).then(() => store.push());
  };

  const leave = (why: { finished?: boolean; message?: string }) => {
    set(undefined);
    latest.current.onLeave(why);
  };

  /** The writing of the end of the block that is over. */
  const closing = useRef<Promise<void>>(Promise.resolve());
  const blockEnded = (by: EndedBy, unasked = false) => {
    const now = live.current;
    if (!now || now.over) return;
    // The end of a block is heard and felt, unless it was skipped. A Vision run has said so itself, when its time ran out.
    if (now.block !== 'vision' && by !== 'skipped') drillDone();
    closing.current = close(by);
    // A block that ended by itself keeps its last screen until Next is tapped.
    if (unasked && by !== 'skipped') set({ ...now, closed: true, over: true });
    else afterBlock();
  };
  /** Goes on to what follows the block that ended, once its end is written. */
  const afterBlock = () => {
    void closing.current.then(() => {
      set(undefined);
      setStage('between');
    });
  };

  /** In a repeat: passes over a block that has not started, or the wait of the break. */
  const skip = (block: BlockProgress) => {
    const now = latest.current.view;
    const at = new Date().toISOString();
    const line = closeLine(openLine(now, block, { started: at, device: training.label, app: __APP_VERSION__ }), { ended: at, activeSeconds: 0, items: 0, endedBy: 'skipped' });
    void training.sessionLine(line, `#${line.session} ${BLOCK_NAMES[block.block]} skipped`).then(() => store.push());
  };

  /** The break is over: it is written down as taken, and the block after it starts. */
  const startAfterBreak = (rest: BlockProgress, then: BlockProgress) => {
    const now = latest.current.view;
    const at = new Date().toISOString();
    const line = closeLine(openLine(now, rest, { started: at, device: training.label, app: __APP_VERSION__ }), { ended: at, activeSeconds: 0, items: 0, endedBy: 'time' });
    void training.sessionLine(line, `#${line.session} Break taken`).then(() => {
      void store.push();
      startBlock(then);
    });
  };

  // Entering: the first block starts at once, since Start was just tapped. Taking the session over from
  // another device first has to reach the store, so that of two devices doing it only one goes on.
  const entered = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    setSessionOpen(true);
    if (!entered.current) {
      entered.current = true;
      const first = latest.current.view.current;
      if (!first) leave({ finished: true });
      // A session that stands at its break waits out what is left of it; any other goes on at once, since Start was just tapped.
      else if (first.block === 'break') setStage('between');
      else if (!claim) startBlock(first);
      else {
        const next = open(first, new BlockClock(first.seconds, first.usedSeconds), first.usedSeconds);
        live.current = next;
        void training
          .sessionLine(next.line, `#${next.line.session} ${BLOCK_NAMES[first.block]} continued here`)
          .then(() => store.sync('none'))
          .then(() => {
            if (!alive.current) return;
            if (store.state.waiting > 0 || store.state.problem) {
              void close('pause');
              leave({ message: 'The session could not be taken over: the data store was not reached. A device that does not hold the session needs a connection for it.' });
              return;
            }
            setSitting(next);
            setStage('block');
          });
      }
    }
    return () => {
      alive.current = false;
      // Leaving the screen is a pause. (The wait tells a real leave from the double start of a development build.)
      setTimeout(() => {
        if (alive.current) return;
        setSessionOpen(false);
        void close('pause');
      }, 0);
    };
    // Once, when the session comes on screen.
  }, []);

  // The app leaving the foreground pauses the session.
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') pause();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);

  // The clock of the open sitting is saved every few seconds, for the case that the app is killed.
  const running = stage === 'block' && sitting !== undefined && !sitting.paused;
  useEffect(() => {
    if (!running) return;
    const save = () => {
      const now = live.current;
      // A repeat is not in the record, so there is no sitting of it to close after a killed app.
      if (!now || now.closed || unrecorded) return;
      saveSitting({ day: now.line.day, block: now.block, started: now.line.started, activeSeconds: now.clock.usedSeconds() - now.usedBefore, at: new Date().toISOString() });
    };
    save();
    const timer = setInterval(save, SAVE_EVERY_MS);
    const release = keepScreenOn();
    return () => {
      clearInterval(timer);
      release();
    };
  }, [running]);

  // Midnight closes the session as it stands; a later sitting on another device takes it away from this one.
  const held = holding(view, training.label);
  const takenBy = sitting && held.by === 'other' && held.line.started > sitting.line.started ? held.line.device : undefined;
  const midnight = training.today() !== view.day;
  useEffect(() => {
    if (midnight) {
      void close('midnight');
      leave({ message: 'Midnight closed the session as it stood. The next one starts from its first block.' });
    } else if (takenBy !== undefined) {
      void close('moved');
      leave({ message: `The session was continued on ${takenBy}, so it stopped here.` });
    }
  }, [midnight, takenBy]);

  const daySeconds = sitting && !sitting.closed ? sitting.clock.usedSeconds() - sitting.usedBefore : 0;
  const day = useMemo(
    () => ({ view, training, ...(sitting && !sitting.closed ? { running: { block: sitting.block, seconds: daySeconds } } : {}) }),
    [view, training, sitting, Math.floor(daySeconds / 10)],
  );

  if (stage === 'claiming') {
    return (
      <div className="page">
        <section className="panel">
          <Throbber label="Taking the session over" />
        </section>
      </div>
    );
  }

  if (stage === 'block' && sitting) {
    const controls = (
      <>
        {sitting.paused ? (
          <button type="button" onClick={resume} autoFocus>
            Resume
          </button>
        ) : sitting.over ? (
          <button type="button" key="next" onClick={afterBlock} autoFocus>
            Next
          </button>
        ) : (
          // Vision skips run by run, and has the button itself.
          unrecorded &&
          sitting.block !== 'vision' && (
            <button type="button" className="quiet" onClick={() => blockEnded('skipped')}>
              Skip
            </button>
          )
        )}
      </>
    );
    /** The back arrow: leaves the session as it stands, the open sitting closed as a pause. */
    const leaveBlock = () => {
      void close('pause');
      leave({});
    };
    const props: BlockProps = { limits: sitting.limits, reviewsOnly: sitting.reviewsOnly, clock: sitting.clock, paused: sitting.paused, controls, onEnd: blockEnded };
    let block: ReactNode = null;
    switch (sitting.block) {
      case 'vision':
        block = <VisionBlock training={training} sessionType={view.type} {...props} />;
        break;
      case 'knight':
        block = <KnightBlock training={training} {...props} />;
        break;
      case 'mates1':
      case 'tactics':
        block = <PatternBlock training={training} block={sitting.block} newLimit={sitting.newLimit} {...props} />;
        break;
      case 'mixed':
        block = <MixedBlock training={training} tablebase={tablebase} {...props} />;
        break;
      case 'calc':
        block = <CalcBlock training={training} {...props} />;
        break;
      case 'endings':
        block = <EndingBlock training={training} tablebase={tablebase} {...props} />;
        break;
      default:
        break;
    }
    return (
      <HeadBack.Provider value={<BackArrow label="Back to Routine" onBack={leaveBlock} />}>
      <HeadOver.Provider value={sitting.over === true}>
      <DayContext.Provider value={day}>
        {sitting.paused && (
          <p className="banner" role="status">
            Paused.
            {/* A repeat has nothing in the data store to speak of. */}
            {!unrecorded &&
              (storeState?.waiting
                ? ` ${storeState.waiting} ${storeState.waiting === 1 ? 'change is' : 'changes are'} still on its way to the data store.`
                : ' Everything is in the data store: the session can go on here or on another device.')}
          </p>
        )}
        {block}
      </DayContext.Provider>
      </HeadOver.Provider>
      </HeadBack.Provider>
    );
  }

  // Between two blocks: the next one, off the clock. Nothing is said about the one that ended: the day's list has it.
  const current = view.current;
  const rest = current?.block === 'break' ? current : undefined;
  const next = rest ? view.blocks[view.blocks.indexOf(rest) + 1] : current;
  // The break counts on the wall clock from the end of the block before it, so time away from the app is part of it.
  const restFrom = Date.parse(view.latest?.ended ?? '') || arrived.current;
  const restLeft = rest ? Math.max(0, (restFrom + rest.seconds * 1000 - Date.now()) / 1000) : 0;
  const calc = view.blocks.find((block) => block.block === 'calc');
  const standUp = next?.block === 'endings' && calc?.ended !== undefined;
  const standUpRequired = standUp && calc.usedSeconds > routine.session.standup_required_after_calc_minutes * 60;
  return (
    <div className="page">
      <header className="page-head">
        {/* The way out between two blocks, as on every screen opened from another: the session stays where it is. */}
        <BackArrow label="Back to Routine" onBack={() => leave({})} />
        <h1>
          Session {view.number}
          {view.type === 'consolidation' ? ' · consolidation' : ''}
        </h1>
        {/* Skip is all that tells a repeat from the day's session: a tag saying so only took room. */}
        {unrecorded && current && (
          <button type="button" className="quiet" onClick={() => skip(current)}>
            Skip
          </button>
        )}
      </header>
      {next ? (
        <section className="panel">
          <p className="prompt">{BLOCK_NAMES[next.block]}</p>
          <p className="digits muted">
            {`${clockText(Math.max(0, next.seconds - next.usedSeconds))}${next.positions === undefined ? '' : ` or ${plural(Math.max(0, next.positions - next.items), next.block === 'knight' ? 'route' : 'position')}`}`}
          </p>
          {rest && restLeft > 0 && <p className="digits">Break · {clockText(restLeft)}</p>}
          {standUp && (
            <p className={standUpRequired ? 'verdict-found' : 'muted'}>
              {standUpRequired
                ? `Calculation ran past ${routine.session.standup_required_after_calc_minutes} minutes: stand up for a minute or two before the endings.`
                : 'A stand-up of a minute or two before the endings is optional.'}
            </p>
          )}
          <div className="actions">
            <button type="button" onClick={() => (rest ? startAfterBreak(rest, next) : startBlock(next))} disabled={restLeft > 0} autoFocus>
              Start
            </button>
          </div>
        </section>
      ) : (
        <Finish onDone={() => leave({ finished: true })} />
      )}
    </div>
  );
}

/** The last block ended: the session is over, which is said once and by itself. */
function Finish({ onDone }: { onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = setTimeout(() => done.current(), 0);
    return () => clearTimeout(timer);
  }, []);
  return (
    <section className="panel">
      <p className="prompt">That was the last block.</p>
    </section>
  );
}
