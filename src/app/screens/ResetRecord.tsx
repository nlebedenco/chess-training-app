// The last thing on the Progress page: erasing the record, to start the
// routine from scratch. It takes a word typed by hand, so that no tap does it
// by accident.

import { useState } from 'react';
import type { Training } from '../../core/training/training.ts';
import { forgetSitting } from '../session/sitting.ts';
import { Throbber } from '../Throbber.tsx';

const WORD = 'reset';

export function ResetRecord({ training }: { training: Training }) {
  const [phase, setPhase] = useState<'idle' | 'asking' | 'running' | 'done'>('idle');
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string>();

  const confirmed = typed.trim().toLowerCase() === WORD;
  const leave = () => {
    setPhase('idle');
    setTyped('');
    setProblem(undefined);
  };
  const reset = async () => {
    if (!confirmed || phase === 'running') return;
    setPhase('running');
    setProblem(undefined);
    try {
      await training.reset();
      forgetSitting();
      setTyped('');
      setPhase('done');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setPhase('asking');
    }
  };

  const sessions = training.history().length;
  const positions = training.state.items.size;
  const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

  return (
    <section className="panel card">
      <h2>Start over</h2>
      {phase === 'idle' && (
        <>
          <p className="muted small">Erases the record and starts the routine from scratch.</p>
          <div className="actions">
            <button type="button" className="quiet" onClick={() => setPhase('asking')}>
              Reset the record
            </button>
          </div>
        </>
      )}
      {phase === 'asking' && (
        <form
          className="reset-record"
          onSubmit={(event) => {
            event.preventDefault();
            void reset();
          }}
        >
          <p>
            This erases {plural(sessions, 'session')} and the results of {plural(positions, 'position')}, with all levels and review dates, on every device. The app cannot undo it.
          </p>
          <p className="muted small">The position sets, the settings and your game ratings stay.</p>
          <label className="option">
            <span>Type “{WORD}” to confirm</span>
            <input type="text" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus />
          </label>
          {problem !== undefined && (
            <p className="problem" role="alert">
              The reset did not finish: {problem}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="danger" disabled={!confirmed}>
              Erase the record
            </button>
            <button type="button" className="quiet" onClick={leave}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {phase === 'running' && <Throbber label="Erasing the record" />}
      {phase === 'done' && <p role="status">The record was erased. The next session is session 1.</p>}
    </section>
  );
}
