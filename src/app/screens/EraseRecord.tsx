// An operation of the Danger Zone, at the end of the Progress page: erasing the
// record, to start the routine from scratch. It takes a word typed by hand, so
// that no tap does it by accident.

import { useState } from 'react';
import type { Training } from '../../core/training/training.ts';
import { forgetSitting } from '../session/sitting.ts';
import { Throbber } from '../Throbber.tsx';

const WORD = 'erase';

export function EraseRecord({ training }: { training: Training }) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'running'>('idle');
  /** Whether the record was erased since the page was opened, or since it was last asked for. */
  const [erased, setErased] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();

  const confirmed = typed.trim().toLowerCase() === WORD;
  const ask = () => {
    setErased(false);
    setPhase('asking');
  };
  const leave = () => {
    setPhase('idle');
    setTyped('');
    setProblem(undefined);
  };
  const erase = async () => {
    if (!confirmed || phase === 'running') return;
    setPhase('running');
    setProblem(undefined);
    try {
      await training.reset();
      forgetSitting();
      setErased(true);
      leave();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setPhase('asking');
    }
  };

  const sessions = training.history().length;
  const positions = training.state.items.size;
  const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

  return (
    <section className="danger-section">
      {phase === 'idle' ? (
        <div className="danger-item">
          <div>
            <h3>Erase data record</h3>
            <p className="muted small">Erases the record and starts the routine from scratch.</p>
          </div>
          <button type="button" className="quiet" onClick={ask}>
            Erase record
          </button>
        </div>
      ) : (
        <h3>Erase data record</h3>
      )}
      {phase === 'asking' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void erase();
          }}
        >
          <p>
            This operation will erase {plural(sessions, 'session')} with the results of {plural(positions, 'position')}, all levels and review dates, on every device and it cannot be undone.
          </p>
          <label className="option">
            <span>Type “{WORD}” to confirm</span>
            <input type="text" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus />
          </label>
          {problem !== undefined && (
            <p className="problem" role="alert">
              Erasing the record did not finish: {problem}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="danger" disabled={!confirmed}>
              Erase record
            </button>
            <button type="button" className="quiet" onClick={leave}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {phase === 'running' && <Throbber label="Erasing the record" />}
      {phase === 'idle' && erased && (
        <p className="verdict-right danger-result" role="status">
          Record erased
        </p>
      )}
    </section>
  );
}
