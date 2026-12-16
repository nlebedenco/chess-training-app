// Misses: the misses of the routine's position drills, one line for each, the
// latest first. It can be narrowed to a drill and to a range of days, and put
// in the order of any of its columns. A line is pressed to open its position in Practice,
// in the form it was missed in; nothing of that is recorded.
//
// The device keeps the record of the last weeks. What is older is fetched a
// month at a time: as the end of the list is reached, or at once where the
// order or the first day asks for it.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LATEST_FIRST, filterMisses, joinMisses, missesOf, sortMisses } from '../../core/progress/misses.ts';
import type { Miss, MissColumn, MissOrder } from '../../core/progress/misses.ts';
import { rowsByName } from '../../core/record/csv.ts';
import { ATTEMPT_COLUMNS } from '../../core/record/files.ts';
import type { Tablebase } from '../../core/drills/tablebase.ts';
import type { Drill } from '../../core/state/state.ts';
import type { TileGroup } from '../../core/training/practice.ts';
import type { Training } from '../../core/training/training.ts';
import { BLOCK_NAMES } from '../blocks/names.ts';
import { seconds } from '../drills/shared.tsx';
import { useMoveText } from '../moveText.ts';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';
import { useTraining } from '../TrainingContext.tsx';
import { PracticeRun } from './Practice.tsx';
import type { Choice } from './Practice.tsx';

const DRILLS: Drill[] = ['mates1', 'tactics', 'calc', 'endings'];
const GROUPS: Record<Drill, TileGroup> = { mates1: 'Patterns', tactics: 'Patterns', calc: 'Calculation', endings: 'Endings' };
const COLUMNS: [MissColumn, string][] = [['time', 'Date'], ['drill', 'Drill'], ['collection', 'Collection'], ['ms', 'Time']];
/** How many lines are drawn at first, and how many more each time the end of the list is reached. */
const LINES = 50;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function Misses() {
  const { state } = useStore();
  const { training, tablebase } = useTraining();
  if (!state) return null;
  if (!state.config || !training) {
    return (
      <div className="page">
        <Head />
        {state.config ? <Throbber label="Reading the record" /> : <p className="muted">The data store has not been read yet, or its config has errors: see the Sets screen.</p>}
      </div>
    );
  }
  return <MissList training={training} tablebase={tablebase} />;
}

function Head() {
  return (
    <header className="page-head">
      <h1>Misses</h1>
      <SyncStatus />
    </header>
  );
}

function MissList({ training, tablebase }: { training: Training; tablebase: Tablebase }) {
  const written = useMoveText();
  const { revision, recordFrom } = training;
  const recent = useMemo(() => missesOf(training.attempts), [training, revision]);
  /** The misses of the months read from before the device's own record. */
  const [older, setOlder] = useState<Miss[]>([]);
  /** The months not read yet, the latest first; nothing until the store's months are known. */
  const [months, setMonths] = useState<string[]>();
  /** The first day the list goes back to. */
  const [since, setSince] = useState(recordFrom);
  const [reading, setReading] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [drill, setDrill] = useState<Drill | ''>('');
  /** The two days as chosen; until one is, it is the day that leaves nothing of the record out. */
  const [chosenFrom, setFrom] = useState<string>();
  const [chosenTo, setTo] = useState<string>();
  /** The first month the store has a record for. */
  const [firstMonth, setFirstMonth] = useState<string>();
  const [order, setOrder] = useState<MissOrder>(LATEST_FIRST);
  const [lines, setLines] = useState(LINES);
  const [running, setRunning] = useState<{ choice: Choice; key: number }>();
  const [message, setMessage] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The months the store has a record for, back from the one the device's own record begins in.
  useEffect(() => {
    void training.store.recordMonths().then((all) => {
      if (!alive.current) return;
      setFirstMonth(all[0]);
      setMonths(all.filter((month) => month <= recordFrom.slice(0, 7)).reverse());
    });
  }, [training, recordFrom]);

  // The days open on the whole record, from its first month to today: a date field cannot be emptied on a phone,
  // so there the whole record is got back by setting the days, and these are the ones to set.
  const today = training.today();
  const wholeFrom = firstMonth !== undefined && `${firstMonth}-01` < recordFrom ? `${firstMonth}-01` : recordFrom;
  const from = chosenFrom ?? wholeFrom;
  const to = chosenTo ?? today;

  const all = useMemo(() => joinMisses(recent, older), [recent, older]);
  const shown = useMemo(() => sortMisses(filterMisses(all, { drill: drill === '' ? undefined : drill, from, to }), order), [all, drill, from, to, order]);
  const latestFirst = order.by === 'time' && order.descending;
  /** Whether the record goes further back than was read, within the days asked for. */
  const more = months !== undefined && months.length > 0 && from < since;

  const readOlder = async () => {
    const month = months?.[0];
    if (month === undefined || reading) return;
    setReading(true);
    const files = await training.store.attemptsOfMonth(month).catch(() => undefined);
    if (!alive.current) return;
    setReading(false);
    if (!files) return setStuck(true);
    const found = missesOf(files.flatMap(([, text]) => rowsByName(text, ATTEMPT_COLUMNS)));
    setOlder((before) => joinMisses(before, found));
    setMonths((left) => left?.slice(1));
    setSince(`${month}-01`);
    setStuck(false);
  };

  // In any order but the latest first, the first line may be anywhere in the record: all of it is read first.
  useEffect(() => {
    if (!latestFirst && more && !reading && !stuck && !running) void readOlder();
  });

  // The latest first: more lines are drawn as the end of the list comes into view, and then older months read.
  useEffect(() => {
    const mark = end.current;
    if (!mark || running) return;
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (lines < shown.length) setLines(lines + LINES);
        else if (latestFirst && more && !reading && !stuck) void readOlder();
      },
      { root: mark.closest('.screen'), rootMargin: '300px' },
    );
    watcher.observe(mark);
    return () => watcher.disconnect();
  });

  // Back from a position: the list stands where it was left.
  useLayoutEffect(() => {
    if (!running) page.current?.closest('.screen')?.scrollTo({ top: scrolled.current });
  }, [running]);

  if (running) {
    return (
      <PracticeRun
        key={running.key}
        training={training}
        tablebase={tablebase}
        choice={running.choice}
        onEnd={(summary) => {
          setRunning(undefined);
          setMessage(summary.note);
        }}
      />
    );
  }

  const practice = (miss: Miss) => {
    scrolled.current = page.current?.closest('.screen')?.scrollTop ?? 0;
    setMessage(undefined);
    const name = miss.drill === 'mates1' ? BLOCK_NAMES.mates1! : miss.collection;
    setRunning({
      key: Date.now(),
      choice: {
        tile: { key: `misses ${miss.key}`, group: GROUPS[miss.drill], name, kind: miss.drill, sources: [], available: true },
        limit: { by: 'count', value: 1 },
        sources: [],
        only: { item: miss.item, set: miss.set, form: miss.form },
      },
    });
  };

  const sortBy = (by: MissColumn) => {
    // A column chosen again turns its order around. Dates and times start with the largest, names with the first.
    setOrder(order.by === by ? { by, descending: !order.descending } : { by, descending: by === 'time' || by === 'ms' });
    setLines(LINES);
  };
  const narrow = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setLines(LINES);
  };

  const thisYear = today.slice(0, 4);
  const dateOf = (miss: Miss): string => new Date(miss.time).toLocaleDateString([], { day: 'numeric', month: 'short', ...(miss.day.startsWith(thisYear) ? {} : { year: 'numeric' }) });
  const timeOf = (miss: Miss): string => new Date(miss.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  /** What the record noted about the miss. */
  const noteOf = (miss: Miss): string => {
    if (miss.note === 'hint') return 'Hint';
    if (miss.drill === 'mates1' || miss.drill === 'tactics') return miss.note === '' ? '' : `Played ${written(miss.note)}`;
    if (miss.drill !== 'endings') return capital(written(miss.note));
    const count = miss.moves !== undefined && miss.par !== undefined && miss.moves > 0 ? `${miss.moves} moves, shortest mate ${miss.par}` : '';
    return [capital(miss.note), count].filter((part) => part !== '').join(' · ');
  };
  const narrowed = drill !== '' || from > wholeFrom || to !== today;

  return (
    <div className="page" ref={page}>
      <Head />
      {message && (
        <p className="banner" role="status">
          {message}
        </p>
      )}
      <section className="panel">
        <div className="misses-filters">
          <label className="option">
            <span>Drill</span>
            <select value={drill} onChange={(event) => narrow(setDrill)(event.target.value as Drill | '')}>
              <option value="">All</option>
              {DRILLS.map((name) => (
                <option key={name} value={name}>
                  {BLOCK_NAMES[name]}
                </option>
              ))}
            </select>
          </label>
          {/* From is never later than To. The calendar offers no such day, and one that gets past it, typed for
              instance, becomes the other date when the field is left: while it is typed it may be anything. */}
          <label className="option">
            <span>From</span>
            <input type="date" value={from} max={to} onChange={(event) => narrow(setFrom)(event.target.value || undefined)} onBlur={() => from > to && setFrom(to)} />
          </label>
          <label className="option">
            <span>To</span>
            <input type="date" value={to} min={from} max={today} onChange={(event) => narrow(setTo)(event.target.value || undefined)} onBlur={() => (to < from ? setTo(from) : to > today && setTo(undefined))} />
          </label>
        </div>

        {shown.length === 0 ? (
          !more && !reading && <p className="muted">{narrowed ? 'No miss matches.' : 'No misses.'}</p>
        ) : (
          <table className="misses-table">
            <thead>
              <tr>
                {COLUMNS.map(([column, name]) => (
                  <th key={column} aria-sort={order.by !== column ? undefined : order.descending ? 'descending' : 'ascending'}>
                    <button type="button" onClick={() => sortBy(column)}>
                      {name}
                      {order.by === column && <span aria-hidden="true">{order.descending ? ' ▾' : ' ▴'}</span>}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, lines).map((miss) => {
                const note = noteOf(miss);
                return (
                  <tr
                    key={miss.key}
                    tabIndex={0}
                    title="Practice this position"
                    onClick={() => practice(miss)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      event.preventDefault();
                      practice(miss);
                    }}
                  >
                    <td className="digits">
                      {dateOf(miss)}
                      <span className="muted small">{timeOf(miss)}</span>
                    </td>
                    <td>{BLOCK_NAMES[miss.drill]}</td>
                    <td>
                      {miss.collection}
                      {note !== '' && <span className="muted small">{note}</span>}
                    </td>
                    <td className="digits">{seconds(miss.ms)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div ref={end} />
        {reading && <Throbber label="Reading older days" />}
        {stuck && more && (
          <div className="problem" role="alert">
            <p>Older days could not be read: the data store could not be reached.</p>
            <div className="actions">
              <button type="button" onClick={() => void readOlder()}>
                Try again
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
