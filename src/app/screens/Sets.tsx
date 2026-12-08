import { makeFen } from 'chessops/fen';
import type { Key } from '@lichess-org/chessground/types';
import { useEffect, useMemo, useState } from 'react';
import { formatFinding } from '../../core/finding.ts';
import type { Finding } from '../../core/finding.ts';
import type { StoredSet } from '../../core/store/dataStore.ts';
import type { StoreInfo } from '../../core/store/provider.ts';
import type { StoredPosition } from '../../core/sets/readSet.ts';
import { solutionText, startOf } from '../../core/sets/solution.ts';
import { BackArrow } from '../BackArrow.tsx';
import { Board } from '../Board.tsx';
import { Stage } from '../drills/shared.tsx';
import { useMoveText } from '../moveText.ts';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';

/** The collections in the order the routine meets them, by their folder under sets/. */
const COLLECTIONS: [folder: string, title: string][] = [
  ['mates-in-1', 'Mate in 1'],
  ['mates-in-2', 'Mate in 2'],
  ['mates-in-3', 'Mate in 3'],
  ['own-games', 'Own games'],
  ['endings', 'Endings'],
  ['tactics', 'Tactics'],
  ['win-material', 'Win material'],
  ['benchmark', 'Benchmark'],
  ['openings', 'Opening lines'],
];

interface Overview {
  /** Every set file the store lists, by path under sets/. */
  known: string[];
  read: Map<string, StoredSet>;
  findings: Finding[];
  /** When the store was last changed, as this device saw it. */
  changed?: string;
}

const MS_PER_YEAR = 365.25 * 86_400_000;

function sizeText(info: StoreInfo): string {
  const size = info.sizeKb < 1024 ? `${info.sizeKb} KB` : `${(info.sizeKb / 1024).toFixed(1)} MB`;
  const years = (Date.now() - Date.parse(info.createdAt)) / MS_PER_YEAR;
  // A store a few weeks old says nothing yet about a year's growth.
  if (!(years >= 0.25)) return `${size}; too young to tell its growth per year`;
  const perYear = info.sizeKb / years;
  return `${size}, growing by about ${perYear < 1024 ? `${Math.round(perYear)} KB` : `${(perYear / 1024).toFixed(1)} MB`} a year so far`;
}

export function Sets() {
  const { store, state, sync } = useStore();
  const [overview, setOverview] = useState<Overview>();
  const [info, setInfo] = useState<StoreInfo>();
  const [browsing, setBrowsing] = useState<string>();

  const readCount = state?.sets.read;
  const knownCount = state?.sets.known;
  const config = state?.config;
  useEffect(() => {
    if (!store) return;
    let canceled = false;
    void (async () => {
      const [known, sets, findings, head] = await Promise.all([store.knownSetFiles(), store.sets(), store.findings(), store.mirror.head()]);
      if (!canceled) setOverview({ known, read: new Map(sets.map((set) => [set.path, set])), findings, ...(head ? { changed: head.date } : {}) });
    })();
    return () => {
      canceled = true;
    };
  }, [store, readCount, knownCount, config, state?.synced]);

  useEffect(() => {
    if (!store) return;
    let canceled = false;
    store.info().then(
      (found) => !canceled && setInfo(found),
      () => undefined, // without a connection the size is simply not shown
    );
    return () => {
      canceled = true;
    };
  }, [store, state?.synced]);

  if (!store || !state) return null;
  if (browsing !== undefined) return <Browser file={browsing} onClose={() => setBrowsing(undefined)} />;

  const all = overview !== undefined && state.sets.read >= state.sets.known;
  const errors = overview?.findings.filter((finding) => finding.level === 'error') ?? [];
  const notes = overview?.findings.filter((finding) => finding.level === 'note') ?? [];

  return (
    <div className="page">
      <header className="page-head">
        <h1>Sets</h1>
        <SyncStatus />
      </header>

      <section className="panel">
        <h2>Data store</h2>
        <dl className="facts">
          <dt>Last change</dt>
          <dd className="digits">{overview?.changed ? new Date(overview.changed).toLocaleString() : 'not known yet'}</dd>
          <dt>Size</dt>
          <dd>{info ? sizeText(info) : 'not known without a connection'}</dd>
          <dt>Set files</dt>
          <dd>
            {state.sets.read} of {state.sets.known} on this device
          </dd>
        </dl>
        <div className="actions">
          <button type="button" onClick={() => void sync(true)} disabled={state.busy}>
            {state.busy ? 'Updating…' : 'Update now'}
          </button>
        </div>
      </section>

      {COLLECTIONS.map(([folder, title]) => {
        const files = (overview?.known ?? []).filter((path) => path.startsWith(`${folder}/`));
        if (files.length === 0) return null;
        const read = files.flatMap((path) => overview!.read.get(path) ?? []);
        const total = read.reduce((sum, set) => sum + set.usable, 0);
        return (
          <section className="panel" key={folder}>
            <h2>{title}</h2>
            <p>
              <span className="digits">{all || read.length === files.length ? total : `at least ${total}`}</span> {total === 1 ? 'position' : 'positions'}
            </p>
            <ul className="rows">
              {files.map((path) => {
                const set = overview!.read.get(path);
                const unusable = set ? set.entries.length - set.usable : 0;
                return (
                  <li key={path}>
                    <button type="button" className="row" onClick={() => setBrowsing(path)} disabled={!set || set.usable === 0}>
                      <span className="row-name">{path.slice(folder.length + 1)}</span>
                      <span className="row-count digits">
                        {set ? `${set.usable}${unusable > 0 ? ` (+${unusable} with errors)` : ''}` : 'not fetched yet'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {overview && overview.known.length === 0 && (
        <section className="panel">
          <p className="muted">The data store has no position sets yet. They are added on the PC with the training command.</p>
        </section>
      )}

      <section className="panel">
        <h2>Check</h2>
        {!overview ? (
          <Throbber label="Checking" />
        ) : overview.findings.length === 0 ? (
          <p>
            {all ? 'Nothing to report' : 'Nothing to report so far'}: the config and the {state.sets.read} set {state.sets.read === 1 ? 'file' : 'files'} on
            this device are in order.
          </p>
        ) : (
          <>
            <p>
              {errors.length} {errors.length === 1 ? 'error' : 'errors'}, {notes.length} {notes.length === 1 ? 'note' : 'notes'}. A record with an error is
              not used for training.
            </p>
            <ul className="findings">
              {[...errors, ...notes].map((finding, index) => (
                <li key={index} className={finding.level}>
                  {formatFinding(finding)}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="muted small">
          The same checks as <code>training check</code>, except the search for other mating moves, which only that command makes.
        </p>
      </section>
    </div>
  );
}

/** One set file, position by position, on a board. A solution stays hidden until it is asked for. */
function Browser({ file, onClose }: { file: string; onClose: () => void }) {
  const { store } = useStore();
  const written = useMoveText();
  const [positions, setPositions] = useState<StoredPosition[]>();
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let canceled = false;
    void store?.positions(file).then((found) => !canceled && setPositions(found));
    return () => {
      canceled = true;
    };
  }, [store, file]);

  const position = positions?.[index];
  const view = useMemo(() => {
    if (!position) return undefined;
    const start = startOf(position);
    const lastMove = position.lastMove ? ([position.lastMove.slice(0, 2), position.lastMove.slice(2)] as [Key, Key]) : undefined;
    return { start, fen: makeFen(start.toSetup()), lastMove };
  }, [position]);

  const go = (to: number) => {
    setIndex(to);
    setShown(false);
  };

  if (!positions) return null;
  if (!position || !view) {
    return (
      <div className="page">
        <header className="page-head">
          <BackArrow label="Back to Sets" onBack={onClose} />
          <h1>{file}</h1>
        </header>
        <p className="muted">This file has no usable positions.</p>
      </div>
    );
  }

  const opening = position.kind === 'opening';
  return (
    <Stage
      // The side to move is at the bottom, as in the drills. Nothing can be moved here.
      board={<Board fen={view.fen} orientation={view.start.turn} turn={view.start.turn} lastMove={view.lastMove} check={view.start.isCheck()} />}
      head={
        <section className="panel block-head">
          <BackArrow label="Back to Sets" onBack={onClose} />
          <div>
            <h2>{file}</h2>
            <p className="prompt">
              No. {position.number} <span className="muted">of {positions.at(-1)!.number}</span>
            </p>
          </div>
        </section>
      }
    >
        <section className="panel">
          <dl className="facts">
            {position.sourceName !== undefined && (
              <>
                <dt>Source</dt>
                <dd>
                  {position.sourceName}
                  {position.sourceRef !== undefined && `, ${position.sourceRef}`}
                </dd>
              </>
            )}
            {position.tags.Opening !== undefined && (
              <>
                <dt>Opening</dt>
                <dd>
                  {position.tags.Opening}
                  {position.tags.ECO !== undefined && ` (${position.tags.ECO})`}
                </dd>
              </>
            )}
            {position.rating !== undefined && (
              <>
                <dt>Rating</dt>
                <dd className="digits">{position.rating}</dd>
              </>
            )}
            {position.themes.length > 0 && shown && (
              <>
                <dt>Themes</dt>
                <dd>{position.themes.join(', ')}</dd>
              </>
            )}
            <dt>To move</dt>
            <dd>{view.start.turn === 'white' ? 'White' : 'Black'}</dd>
          </dl>
          {position.kind === 'ending' ? (
            <p className="muted">An ending has no written solution: it is played against the tablebase.</p>
          ) : shown || opening ? (
            <p className="moves">{written(solutionText(position))}</p>
          ) : (
            <p className="muted">The solution is hidden, so that browsing gives nothing away.</p>
          )}
          <div className="actions">
            <button type="button" onClick={() => go(index - 1)} disabled={index === 0}>
              Previous
            </button>
            <button type="button" onClick={() => go(index + 1)} disabled={index === positions.length - 1}>
              Next
            </button>
            {position.kind !== 'ending' && !opening && (
              <button type="button" className="quiet" onClick={() => setShown(!shown)}>
                {shown ? 'Hide solution' : 'Show solution'}
              </button>
            )}
          </div>
        </section>
    </Stage>
  );
}
