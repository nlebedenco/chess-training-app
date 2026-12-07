import { useState } from 'react';
import { withFigurines } from '../../core/chess/notation.ts';
import { canSpeak } from '../drills/voice.ts';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';
import { useTraining } from '../TrainingContext.tsx';
import { BlockLimits } from './BlockLimits.tsx';

const when = (iso: string | undefined): string => (iso === undefined ? 'never' : new Date(iso).toLocaleString());

export function Settings() {
  const { connection, state, settings, sync, disconnect, changeSettings } = useStore();
  const [lost, setLost] = useState(0);
  const { training } = useTraining();
  const [rebuilding, setRebuilding] = useState<'running' | 'done' | string>();

  const rebuild = async () => {
    if (!training) return;
    setRebuilding('running');
    try {
      await training.rebuild();
      setRebuilding('done');
    } catch (error) {
      setRebuilding(error instanceof Error ? error.message : String(error));
    }
  };

  const leave = async (evenIfLost: boolean) => setLost(await disconnect(evenIfLost));

  return (
    <div className="page">
      <h1>Settings</h1>

      {connection && state && (
        <section className="panel">
          <h2>Data store</h2>
          <dl className="facts">
            <dt>Provider</dt>
            <dd>{connection.provider === 'github' ? 'GitHub' : 'Made-up store (development only)'}</dd>
            <dt>Repository</dt>
            <dd>{connection.repository}</dd>
            <dt>This device</dt>
            <dd>{connection.label}</dd>
            <dt>Status</dt>
            <dd>
              <SyncStatus />
            </dd>
            <dt>Last synced</dt>
            <dd className="digits">{when(state.synced)}</dd>
          </dl>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.backgroundSets}
              onChange={(event) => changeSettings({ ...settings, backgroundSets: event.target.checked })}
            />
            <span>
              Fetch every position set in the background, so that the Sets screen has exact totals and browsing works offline. Training never waits for it.
            </span>
          </label>
          <div className="actions">
            <button type="button" onClick={() => void sync()} disabled={state.busy}>
              Sync now
            </button>
            <button type="button" className="quiet" onClick={() => void leave(false)} disabled={state.busy}>
              Disconnect
            </button>
          </div>
          {lost > 0 && (
            <div className="problem" role="alert">
              <p>
                {lost} {lost === 1 ? 'change has' : 'changes have'} not reached the data store and could not be sent now. Disconnecting removes the
                device&apos;s copy, so {lost === 1 ? 'it' : 'they'} would be lost.
              </p>
              <div className="actions">
                <button type="button" className="danger" onClick={() => void leave(true)}>
                  Disconnect and lose {lost === 1 ? 'it' : 'them'}
                </button>
                <button type="button" className="quiet" onClick={() => setLost(0)}>
                  Stay connected
                </button>
              </div>
            </div>
          )}
          <p className="muted small">Disconnecting forgets the token and removes this device&apos;s copy of the data. The data store itself is not touched.</p>
        </section>
      )}

      <section className="panel">
        <h2>Board</h2>
        <p className="muted small">These belong to this device. A move is always made by tapping the piece and then its square.</p>
        <label className="check">
          <input type="checkbox" checked={settings.dragPieces} onChange={(event) => changeSettings({ ...settings, dragPieces: event.target.checked })} />
          <span>Drag pieces: a piece can also be dragged to its square.</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.showLegalMoves} onChange={(event) => changeSettings({ ...settings, showLegalMoves: event.target.checked })} />
          <span>Show legal moves: when a piece is picked, the squares it may go to are marked.</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.figurines} onChange={(event) => changeSettings({ ...settings, figurines: event.target.checked })} />
          <span>Piece symbols: moves are written with symbols ({withFigurines('Nf3')}) instead of letters (Nf3).</span>
        </label>
        {canSpeak() && (
          <label className="check">
            <input type="checkbox" checked={settings.voice} onChange={(event) => changeSettings({ ...settings, voice: event.target.checked })} />
            <span>Use voice: Find square says each square&apos;s name as well as showing it.</span>
          </label>
        )}
      </section>

      <BlockLimits />

      {training && (
        <section className="panel">
          <h2>Checkpoint</h2>
          <p className="muted small">
            Review dates, targets and the session count are kept in the data store&apos;s <code>state/</code> folder and brought up to date after each session. Rebuild
            replays the whole record and writes them afresh. It is needed only after a record line was corrected by hand, or if the checkpoint is in doubt.
          </p>
          <div className="actions">
            <button type="button" className="quiet" onClick={() => void rebuild()} disabled={rebuilding === 'running'}>
              Rebuild the checkpoint
            </button>
          </div>
          {rebuilding === 'running' && <p className="muted">Fetching and replaying the record…</p>}
          {rebuilding === 'done' && <p className="verdict-right">Rebuilt from the record.</p>}
          {rebuilding !== undefined && rebuilding !== 'running' && rebuilding !== 'done' && (
            <p className="problem" role="alert">
              The rebuild did not finish: {rebuilding}
            </p>
          )}
        </section>
      )}

      <section className="panel">
        <h2>About</h2>
        <dl className="facts">
          <dt>Version</dt>
          <dd className="digits">{__APP_VERSION__}</dd>
          <dt>License</dt>
          <dd>GNU General Public License, version 3 or later</dd>
          <dt>Board</dt>
          <dd>Chessground, by Lichess (GPL-3.0-or-later)</dd>
          <dt>Rules of chess</dt>
          <dd>chessops, by Niklas Fiekas (GPL-3.0-or-later)</dd>
          <dt>Review schedule</dt>
          <dd>ts-fsrs, by Open Spaced Repetition (MIT)</dd>
          <dt>Pieces</dt>
          <dd>Merida, by Armando Hernandez Marroquin (GPL-2.0-or-later)</dd>
        </dl>
      </section>
    </div>
  );
}
