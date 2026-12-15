// The running session: the day's blocks one after the other, each sitting
// written to the session file when it starts and when it ends, with the
// session clock, pause, the break, and the hand-over to another device.
//
// A repeat of the day's session runs here too, on a training that records
// nothing: the screens say so, and that is all the difference there is.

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
import { CalcBlock } from '../blocks/CalcBlock.tsx';
import { BlockClock } from '../blocks/clock.ts';
import type { EndedBy } from '../blocks/clock.ts';
import { EndingBlock } from '../blocks/EndingBlock.tsx';
import { KnightBlock } from '../blocks/KnightBlock.tsx';
import { MixedBlock } from '../blocks/MixedBlock.tsx';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { PatternBlock } from '../blocks/PatternBlock.tsx';
import type { BlockProps } from '../blocks/runner.tsx';
import { VisionBlock } from '../blocks/VisionBlock.tsx';
import { clockText, useKeys, useTick } from '../drills/shared.tsx';
import { useStore } from '../store/StoreContext.tsx';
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
}

const ENDED: Record<string, string> = {
  time: 'its time was up',
  count: 'its number was reached',
  empty: 'nothing was left to do',
  skipped: 'it was skipped',
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
const things = (block: string, count: number): string => `${block === 'knight' ? 'route' : 'position'}${count === 1 ? '' : 's'}`;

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
  const [stage, setStage] = useState<'claiming' | 'between' | 'block' | 'break'>(claim ? 'claiming' : 'between');
  const [last, setLast] = useState<{ block: BlockName; by: string }>();
  const [breakEnds, setBreakEnds] = useState(0);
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
    if (block.block === 'break') {
      setBreakEnds(performance.now() + block.seconds * 1000);
      setStage('break');
      return;
    }
    const next = open(block, new BlockClock(block.seconds, block.usedSeconds), block.usedSeconds);
    set(next);
    setStage('block');
    void training.sessionLine(next.line, `#${next.line.session} ${BLOCK_NAMES[block.block]} started`).then(() => store.push());
  };

  const pause = () => {
    const now = live.current;
    if (!now || now.paused) return;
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

  const blockEnded = (by: EndedBy) => {
    const now = live.current;
    if (!now) return;
    void close(by).then(() => {
      setLast({ block: now.block, by });
      set(undefined);
      setStage('between');
    });
  };

  const endBreak = (by: 'time' | 'skipped') => {
    const now = latest.current.view;
    const block = now.blocks.find((entry) => entry.block === 'break');
    if (!block) return;
    const at = new Date().toISOString();
    const line = closeLine(openLine(now, block, { started: at, device: training.label, app: __APP_VERSION__ }), { ended: at, activeSeconds: 0, items: 0, endedBy: by });
    void training.sessionLine(line, `#${line.session} Break ${by === 'time' ? 'taken' : 'skipped'}`).then(() => {
      setLast({ block: 'break', by });
      setStage('between');
      void store.push();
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
      else if (!claim || first.block === 'break') startBlock(first);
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
          <p className="muted">Taking the session over…</p>
        </section>
      </div>
    );
  }

  if (stage === 'break') {
    return <Break left={(breakEnds - performance.now()) / 1000} onEnd={endBreak} />;
  }

  if (stage === 'block' && sitting) {
    const controls = (
      <>
        {unrecorded && <span className="chip">Repeat</span>}
        <span className="digits session-clock" title="Session clock: active time today">
          {clockText(view.activeSeconds + daySeconds)}
        </span>
        {sitting.paused ? (
          <>
            <button type="button" onClick={resume} autoFocus>
              Resume
            </button>
            <button type="button" className="quiet" onClick={() => leave({})}>
              Leave
            </button>
          </>
        ) : (
          <button type="button" className="quiet" onClick={pause} aria-label="Pause">
            Pause
          </button>
        )}
      </>
    );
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
      <DayContext.Provider value={day}>
        {sitting.paused && (
          <p className="banner" role="status">
            Paused. {unrecorded ? 'Nothing of this repeat is recorded.' : storeState?.waiting ? `${storeState.waiting} ${storeState.waiting === 1 ? 'change is' : 'changes are'} still on its way to the data store.` : 'Everything is in the data store: the session can go on here or on another device.'}
          </p>
        )}
        {block}
      </DayContext.Provider>
    );
  }

  // Between two blocks: what just ended, and what comes next, off the clock.
  const next = view.current;
  const calc = view.blocks.find((block) => block.block === 'calc');
  const standUp = next?.block === 'endings' && calc?.ended !== undefined;
  const standUpRequired = standUp && calc.usedSeconds > routine.session.standup_required_after_calc_minutes * 60;
  const ended = last ? view.blocks.find((block) => block.block === last.block) : undefined;
  return (
    <div className="page">
      <header className="page-head">
        <h1>
          Session {view.number}
          {view.type === 'consolidation' ? ' · consolidation' : ''}
        </h1>
        {unrecorded ? <span className="chip">Repeat · not recorded</span> : <span className="digits muted">{clockText(view.activeSeconds)} active</span>}
      </header>
      {last && (
        <section className="panel">
          <p className="prompt">
            {BLOCK_NAMES[last.block]} is over: {ENDED[last.by]}.
          </p>
          {ended && last.block !== 'break' && (
            <p className="digits muted">
              {clockText(ended.usedSeconds)} of {clockText(ended.seconds)}
              {last.block === 'vision' ? ` · ${ended.items} ${ended.items === 1 ? 'run' : 'runs'}` : ` · ${ended.items}${ended.positions === undefined ? '' : ` of ${ended.positions}`} ${things(last.block, ended.positions ?? ended.items)}`}
            </p>
          )}
        </section>
      )}
      {next ? (
        <section className="panel">
          <p className="prompt">Next: {BLOCK_NAMES[next.block]}</p>
          <p className="digits muted">
            {next.block === 'break'
              ? `${plural(Math.round(next.seconds / 60), 'minute')} away from the board and screens. It can be skipped and is not training time.`
              : `${clockText(Math.max(0, next.seconds - next.usedSeconds))}${next.positions === undefined ? '' : ` or ${plural(Math.max(0, next.positions - next.items), next.block === 'knight' ? 'route' : 'position')}`}${next.reviewsOnly ? ' · reviews only' : ''}`}
          </p>
          {standUp && (
            <p className={standUpRequired ? 'verdict-found' : 'muted'}>
              {standUpRequired
                ? `Calculation ran past ${routine.session.standup_required_after_calc_minutes} minutes: stand up for a minute or two before the endings.`
                : 'A stand-up of a minute or two before the endings is optional.'}
            </p>
          )}
          <div className="actions">
            <button type="button" onClick={() => startBlock(next)} autoFocus>
              {next.block === 'break' ? 'Start the break' : `Start ${BLOCK_NAMES[next.block]}`}
            </button>
            {next.block === 'break' && (
              <button type="button" className="quiet" onClick={() => endBreak('skipped')}>
                Skip the break
              </button>
            )}
            <button type="button" className="quiet" onClick={() => leave({})}>
              Stop for now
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

/** The break: a countdown away from the board, skippable, off the clock. */
function Break({ left, onEnd }: { left: number; onEnd: (by: 'time' | 'skipped') => void }) {
  const over = left <= 0;
  const ended = useRef(false);
  const end = (by: 'time' | 'skipped') => {
    if (ended.current) return;
    ended.current = true;
    onEnd(by);
  };
  useKeys((key) => {
    if (key === 'Enter' && over) end('time');
  });
  return (
    <div className="page drill-page">
      <section className="panel">
        <h2>Break</h2>
        <p className="asked digits">{clockText(left)}</p>
        <p className="muted">{over ? 'The break is over.' : 'Stand up and leave the board and screens. This is not training time.'}</p>
        <div className="actions">
          {over ? (
            <button type="button" onClick={() => end('time')} autoFocus>
              Go on
            </button>
          ) : (
            <button type="button" className="quiet" onClick={() => end('skipped')}>
              Skip the break
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
