// Routine: the day's session. The screen says what today is, offers the day
// lengths, and starts or continues the session; while it runs, the session
// has the screen.

import { useEffect, useMemo, useRef, useState } from 'react';
import { knightRetired } from '../../core/drills/vision.ts';
import { guardedLimit, guardsOn } from '../../core/session/guards.ts';
import type { Guards } from '../../core/session/guards.ts';
import { closeLine, holding, openLines, sessionView } from '../../core/session/session.ts';
import type { SessionView } from '../../core/session/session.ts';
import { dueItems } from '../../core/state/state.ts';
import type { Drill } from '../../core/state/state.ts';
import { matesNewPerDay } from '../../core/training/queues.ts';
import type { Training } from '../../core/training/training.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { clockText, useTick } from '../drills/shared.tsx';
import { CycleReview } from '../session/CycleReview.tsx';
import { guardNotes } from '../session/GuardNotes.tsx';
import { Targets } from '../session/Targets.tsx';
import { Session } from '../session/Session.tsx';
import { savedSitting } from '../session/sitting.ts';
import { visionRows } from '../session/visionRows.ts';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';
import { useTraining } from '../TrainingContext.tsx';

const DRILLS: Record<string, Drill> = { mates1: 'mates1', tactics: 'tactics', calc: 'calc', endings: 'endings' };
const timeOf = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function Routine() {
  const { state } = useStore();
  const { training, tablebase } = useTraining();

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
        <Throbber label="Reading the record" />
      </div>
    );
  }
  return <Day training={training} tablebase={tablebase} />;
}

function Day({ training, tablebase }: { training: Training; tablebase: ReturnType<typeof useTraining>['tablebase'] }) {
  const { sync, state: storeState } = useStore();
  const config = training.config!;
  const { routine } = config;
  const [length, setLength] = useState(routine.session.standard_length);
  const [running, setRunning] = useState<{ claim: boolean }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  // The day changes at midnight on the device's clock, whether or not anything else happens.
  useTick(20_000);
  const today = training.today();
  const { revision } = training;

  const view: SessionView = useMemo(
    () => sessionView(config, today, training.sessionsOf(today), { ...training.sessionOn(today), length }, { knightRetired: knightRetired(training.standing, routine) }),
    [config, today, length, revision, training],
  );
  const held = holding(view, training.label);
  const guards: Guards = useMemo(
    () => guardsOn(training.state, training.attempts, today, routine, Object.fromEntries(view.blocks.map((block) => [block.block, block.seconds]))),
    [today, revision, view, routine, training],
  );

  // Sittings of this device that were never closed: the app was killed, or midnight passed. Their end is written now.
  const tidied = useRef(new Set<string>());
  useEffect(() => {
    if (running) return;
    const saved = savedSitting();
    let any = false;
    for (const line of openLines(training.sessions, training.label)) {
      const key = `${line.day} ${line.block} ${line.started}`;
      if (tidied.current.has(key)) continue;
      tidied.current.add(key);
      any = true;
      const known = saved !== undefined && saved.started === line.started;
      const closed = closeLine(line, {
        ended: known ? saved.at : line.started,
        activeSeconds: known ? saved.activeSeconds : 0,
        items: training.itemsSince(line.block, line.day, line.started),
        endedBy: line.day < today ? 'midnight' : 'pause',
      });
      void training.sessionLine(closed, `#${line.session} ${BLOCK_NAMES[line.block]}: a sitting left open was closed`);
    }
    if (any) void training.store.push();
  }, [running, revision, today, training]);

  if (running) {
    return (
      <Session
        training={training}
        tablebase={tablebase}
        view={view}
        claim={running.claim}
        onLeave={(why) => {
          setRunning(undefined);
          setMessage(why.message);
          if (why.finished) void training.checkpoint(`#${view.number} Session ended`);
        }}
      />
    );
  }

  const begin = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      // What was recorded since the last checkpoint is written down before a new day's session starts.
      if (!view.started) await training.checkpoint(`Checkpoint before session ${view.number}`);
      const claim = held.by === 'other';
      if (claim) {
        // Taking the session over needs the store: first everything the other device pushed.
        await sync();
        if (training.store.state.problem) {
          setMessage('The session is on another device, and taking it over needs a connection. The data store could not be reached.');
          return;
        }
      }
      setRunning({ claim });
    } finally {
      setBusy(false);
    }
  };

  const finished = view.started && !view.current;
  const counted = view.activeSeconds >= routine.session.counts_after_minutes * 60;
  const newMates = guards.backlog.mates1.active ? 0 : guardedLimit(matesNewPerDay(training.state, routine), guards, routine);
  const notes = guardNotes(guards, routine);

  return (
    <div className="page">
      <Head />
      {message && (
        <p className="banner" role="status">
          {message}
        </p>
      )}
      {storeState?.notice && (
        <p className="banner" role="status">
          {storeState.notice}
        </p>
      )}
      {training.needsRebuild && (
        <p className="problem" role="alert">
          The data store has a record but no checkpoint, so review dates and gates are incomplete here. Rebuild the checkpoint in Settings before training.
        </p>
      )}

      <section className="panel">
        <h2>
          Session {view.number} · {view.type === 'consolidation' ? 'consolidation' : 'standard'}
        </h2>
        {finished ? (
          <p>
            Today&apos;s session is done: {clockText(view.activeSeconds)} active. {counted ? 'It counts.' : `It does not count, since it stayed under ${routine.session.counts_after_minutes} active minutes: the next session has the same number.`}
          </p>
        ) : view.started ? (
          <p>
            {held.by === 'other'
              ? held.open
                ? `Open in ${BLOCK_NAMES[held.line.block]} on ${held.line.device} since ${timeOf(held.line.started)}, with no pause. Continuing here takes it over: that device stops at its next step.`
                : `Paused in ${BLOCK_NAMES[held.line.block]} on ${held.line.device} at ${timeOf(held.line.ended)}.`
              : view.current!.usedSeconds > 0 || view.current!.items > 0
                ? `Paused in ${BLOCK_NAMES[view.current!.block]}.`
                : `Paused before ${BLOCK_NAMES[view.current!.block]}.`}{' '}
            <span className="digits">{clockText(view.activeSeconds)} active so far.</span>
          </p>
        ) : (
          <>
            {view.type === 'consolidation' && <p className="muted">No new pattern or ending material today: reviews, the mixed test, and a look back at the cycle.</p>}
            <div className="choices" role="radiogroup" aria-label="Day length in minutes">
              {routine.session.lengths.map((minutes) => (
                <button type="button" key={minutes} role="radio" aria-checked={minutes === length} className={minutes === length ? 'chosen' : 'quiet'} onClick={() => setLength(minutes)}>
                  {minutes} min
                </button>
              ))}
            </div>
          </>
        )}

        <table className="day-table">
          <thead>
            <tr>
              <th>Block</th>
              <th>Minutes</th>
              <th>Positions</th>
              <th>Due</th>
            </tr>
          </thead>
          <tbody>
            {view.blocks.flatMap((block) => {
              // Vision is listed as its drills, each with the minutes it gets today.
              if (block.block === 'vision') {
                const here = block === view.current && view.started;
                return visionRows(training, view).map((row) => (
                  <tr key={`vision ${row.drill}`} className={row.over ? 'over' : here && row.next ? 'here' : undefined}>
                    <td>{row.name}</td>
                    <td className="digits">{view.started ? `${row.usedSeconds / 60}/${row.seconds / 60}` : row.seconds / 60}</td>
                    <td className="digits">–</td>
                    <td className="digits">{block.ended === 'skipped' ? 'skipped' : row.over ? 'done' : ''}</td>
                  </tr>
                ));
              }
              const drill = DRILLS[block.block];
              const due = drill ? dueItems(training.state, drill, today).length : undefined;
              const used = Math.floor(block.usedSeconds / 60);
              const planned = Math.round((block.seconds / 60) * 10) / 10;
              return [
                <tr key={block.block} className={block.ended ? 'over' : block === view.current && view.started ? 'here' : undefined}>
                  <td>
                    {BLOCK_NAMES[block.block]}
                    {block.reviewsOnly ? <span className="muted"> · reviews only</span> : null}
                  </td>
                  <td className="digits">{view.started && block.block !== 'break' ? `${used}/${planned}` : planned}</td>
                  <td className="digits">{block.positions === undefined ? '–' : view.started ? `${block.items}/${block.positions}` : block.positions}</td>
                  <td className="digits">{block.ended ? (block.ended === 'skipped' ? 'skipped' : 'done') : (due ?? '')}</td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
        {!finished && view.blocks.some((block) => block.block === 'mates1' && !block.reviewsOnly) && (
          <p className="muted small">Mate in 1: up to {newMates} new positions today.</p>
        )}
        {notes.length > 0 && <ul className="guard-notes">{notes}</ul>}

        {!finished && (
          <div className="actions">
            <button type="button" onClick={() => void begin()} disabled={busy || training.needsRebuild}>
              {view.started ? (held.by === 'other' ? 'Continue here' : 'Continue') : 'Start'}
            </button>
          </div>
        )}
      </section>

      {view.type === 'consolidation' && finished && <CycleReview training={training} day={today} />}
      <Targets training={training} />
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
