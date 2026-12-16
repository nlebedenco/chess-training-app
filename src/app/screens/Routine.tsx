// Routine: the day's session. The screen says what today is and starts or
// continues the session; while it runs, the session has the screen.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { guardsOn } from '../../core/session/guards.ts';
import type { Guards } from '../../core/session/guards.ts';
import { closeLine, holding, openLines } from '../../core/session/session.ts';
import type { SessionView } from '../../core/session/session.ts';
import { Training } from '../../core/training/training.ts';
import { dayView } from '../../core/training/view.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { useTick } from '../drills/shared.tsx';
import { CycleReview } from '../session/CycleReview.tsx';
import { useDayTotals } from '../session/dayTotals.ts';
import { guardNotes } from '../session/GuardNotes.tsx';
import { Session } from '../session/Session.tsx';
import { savedSitting } from '../session/sitting.ts';
import { visionRows } from '../session/visionRows.ts';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';
import { useTraining } from '../TrainingContext.tsx';
import { toTheMinute } from '../units.ts';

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
  const [running, setRunning] = useState<{ claim: boolean }>();
  /** A repeat of today's completed session: a training of its own, of which nothing is recorded. */
  const [repeat, setRepeat] = useState<Training>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  // The day changes at midnight on the device's clock, whether or not anything else happens.
  useTick(20_000);
  const today = training.today();
  const { revision } = training;

  const view: SessionView = useMemo(
    () => dayView(training, today),
    [config, today, revision, training],
  );
  const held = holding(view, training.label);
  // Not while a session is on screen: it works them out itself.
  const totals = useDayTotals(training, view, running || repeat ? undefined : view);
  const guards: Guards = useMemo(
    () => guardsOn(training.state, training.attempts, today, routine, Object.fromEntries(view.blocks.map((block) => [block.block, block]))),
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

  if (repeat) {
    return (
      <Repeat
        training={repeat}
        tablebase={tablebase}
        onLeave={(note) => {
          setRepeat(undefined);
          setMessage(note);
        }}
      />
    );
  }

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

  /** Starts today's session over as it stood this morning, for trying the app: see `Repeat`. */
  const beginRepeat = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const again = new Training({ store: training.store, label: training.label, unrecorded: true });
      await again.load();
      setRepeat(again);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The repeat could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const finished = view.started && !view.current;
  const counted = view.activeSeconds >= routine.session.counts_after_minutes * 60;
  const notes = guardNotes(guards, routine);

  return (
    <div className="page page-full">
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
      {training.needsRebuild && <RebuildCheckpoint training={training} />}

      <section className="panel">
        {/* Where the day's session stands is a tag beside its number, in the same words every day. */}
        <div className="session-head">
          <h2>
            Session {view.number} · {view.type === 'consolidation' ? 'consolidation' : 'standard'}
          </h2>
          <span className={`chip${finished ? ' chip-ok' : view.started ? ' chip-busy' : ''}`}>{finished ? 'complete' : view.started ? 'in progress' : 'pending'}</span>
        </div>
        {/* Text is added only for what the table below does not show: a session that does not count, another device. */}
        {finished ? (
          !counted && <p>It does not count, since it stayed under {toTheMinute(routine.session.counts_after_minutes)} of active time: the next session has the same number.</p>
        ) : view.started ? (
          held.by === 'other' && (
            <p>
              {held.open
                ? `Open in ${BLOCK_NAMES[held.line.block]} on ${held.line.device} since ${timeOf(held.line.started)}, with no pause. Resuming here takes it over: that device stops at its next step.`
                : `Paused in ${BLOCK_NAMES[held.line.block]} on ${held.line.device} at ${timeOf(held.line.ended)}.`}
            </p>
          )
        ) : (
          view.type === 'consolidation' && <p className="muted">No new pattern or ending material today: reviews, the mixed test, and a look back at the cycle.</p>
        )}

        <table className="day-table">
          <thead>
            <tr>
              <th>Block</th>
              <th>Minutes</th>
              <th>Positions</th>
              <th>Status</th>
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
                    <td className="digits"><Status over={row.over} skipped={block.ended === 'skipped'} /></td>
                  </tr>
                ));
              }
              // The positions it has today, which can be fewer than its limit.
              const total = totals?.get(block.block) ?? '';
              const used = Math.floor(block.usedSeconds / 60);
              // A block has its minutes or its positions; the other column stays empty.
              const planned = block.seconds === undefined ? undefined : Math.round((block.seconds / 60) * 10) / 10;
              return [
                <tr key={block.block} className={block.ended ? 'over' : block === view.current && view.started ? 'here' : undefined}>
                  <td>
                    {BLOCK_NAMES[block.block]}
                    {block.reviewsOnly ? <span className="muted"> · reviews only</span> : null}
                  </td>
                  <td className="digits">{planned === undefined ? '–' : view.started ? `${used}/${planned}` : planned}</td>
                  <td className="digits">{block.positions === undefined ? '–' : view.started && total !== '' ? `${block.items}/${total}` : total}</td>
                  <td className="digits"><Status over={block.ended !== undefined} skipped={block.ended === 'skipped'} /></td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
        {notes.length > 0 && <ul className="guard-notes">{notes}</ul>}

        {!finished && (
          <div className="actions">
            <button type="button" onClick={() => void begin()} disabled={busy || training.needsRebuild}>
              {view.started ? (held.by === 'other' ? 'Resume here' : 'Resume') : 'Start'}
            </button>
          </div>
        )}
        {finished && (
          <div className="repeat">
            <div className="actions">
              <button type="button" className="quiet" onClick={() => void beginRepeat()} disabled={busy || training.needsRebuild}>
                Repeat
              </button>
            </div>
            <p className="muted small">A repeat is not recorded and does not count toward progress.</p>
          </div>
        )}
      </section>

      {view.type === 'consolidation' && finished && <CycleReview training={training} day={today} />}
      {/* The version of the app, so that an update can be told at a glance. */}
      <p className="app-version muted digits">Version {__APP_VERSION__}</p>
    </div>
  );
}

/** Shown while the data store has a record but no checkpoint, which no training can start without. It is gone once the checkpoint is there again. */
function RebuildCheckpoint({ training }: { training: Training }) {
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string>();
  const rebuild = async () => {
    setRunning(true);
    setProblem(undefined);
    try {
      await training.rebuild();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setRunning(false);
    }
  };
  return (
    <section className="panel">
      <h2>Checkpoint missing</h2>
      <p>Levels, review dates and the session count have to be worked out from the record again before you can train.</p>
      {running ? (
        <Throbber label="Rebuilding the checkpoint" />
      ) : (
        <div className="actions">
          <button type="button" onClick={() => void rebuild()}>
            Rebuild
          </button>
        </div>
      )}
      {problem !== undefined && (
        <p className="problem" role="alert">
          The rebuild did not finish: {problem}
        </p>
      )}
    </section>
  );
}

/** The last column of the day's table: a check mark once a block is done, and nothing while it is still to come. */
function Status({ over, skipped }: { over: boolean; skipped: boolean }) {
  if (!over) return null;
  return skipped ? (
    <>skipped</>
  ) : (
    <span role="img" aria-label="done">
      ✓
    </span>
  );
}

/**
 * Today's session once more, from its first block and with the positions it had this morning. It runs on a
 * training that stands where the day began and writes nothing, so progress is as if it never happened.
 * Leaving it, by any way, drops it.
 */
function Repeat({ training, tablebase, onLeave }: { training: Training; tablebase: ReturnType<typeof useTraining>['tablebase']; onLeave: (note?: string) => void }) {
  useSyncExternalStore(
    (listener) => training.subscribe(listener),
    () => training.revision,
  );
  useTick(20_000);
  const config = training.config!;
  const day = useRef(training.today()).current;
  const { revision } = training;
  const view: SessionView = useMemo(
    () => dayView(training, day),
    [config, day, revision, training],
  );
  // The repeat is of one day's session: it does not go on into the next day.
  const midnight = training.today() !== day;
  useEffect(() => {
    if (midnight) onLeave('Midnight ended the repeat.');
  }, [midnight]);
  if (midnight) return null;
  return <Session training={training} tablebase={tablebase} view={view} claim={false} onLeave={(why) => onLeave(why.finished ? undefined : why.message)} />;
}

function Head() {
  return (
    <header className="page-head">
      <h1>Routine</h1>
      <SyncStatus />
    </header>
  );
}
