import { useState } from 'react';
import type { FormEvent } from 'react';
import { guessLabel } from '../../core/store/connect.ts';
import { REPOSITORY } from '../../core/store/github.ts';
import { SAMPLE_STORE } from '../store/connection.ts';
import type { Connection } from '../store/connection.ts';
import { useStore } from '../store/StoreContext.tsx';

/**
 * Connects this device to a data store. There are no accounts and no password:
 * the app has no server that could check one. Seen once per device.
 */
export function Connect() {
  const { connect } = useStore();
  const [provider, setProvider] = useState<Connection['provider']>('github');
  const [repository, setRepository] = useState('');
  const [token, setToken] = useState('');
  const [label, setLabel] = useState(() => guessLabel({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints }));
  const [problem, setProblem] = useState<string>();
  const [checking, setChecking] = useState(false);

  const sample = provider === 'sample';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!sample && !REPOSITORY.test(repository.trim())) {
      setProblem('Write the repository as owner and name, such as nlebedenco/chess-training-data.');
      return;
    }
    if (!sample && token.trim() === '') {
      setProblem('Enter the token for that repository.');
      return;
    }
    setChecking(true);
    setProblem(undefined);
    setProblem(await connect(sample ? { provider, repository: 'sample-data', token: '', label } : { provider, repository, token, label }));
    setChecking(false);
  };

  return (
    <div className="page">
      <h1>Connect this device</h1>
      <p className="muted">
        The app keeps nothing of its own. Positions, the routine&apos;s numbers and your training record live in a data store of yours, and this device is
        connected to it once.
      </p>
      <form className="panel form" onSubmit={(event) => void submit(event)}>
        <label>
          <span>Provider</span>
          <select value={provider} onChange={(event) => setProvider(event.target.value as Connection['provider'])}>
            <option value="github">GitHub</option>
            {SAMPLE_STORE && <option value="sample">Made-up store (development only)</option>}
          </select>
        </label>
        {!sample && (
          <>
            <label>
              <span>Repository</span>
              <input
                value={repository}
                onChange={(event) => setRepository(event.target.value)}
                placeholder="owner/name"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <label>
              <span>Token</span>
              <input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" spellCheck={false} />
              <small className="muted">
                A fine-grained personal access token limited to that one repository, with the single permission &quot;Contents: read and write&quot;. It is
                kept in this browser and sent only to GitHub.
              </small>
            </label>
          </>
        )}
        <label>
          <span>Device label</span>
          <input value={label} onChange={(event) => setLabel(event.target.value)} maxLength={30} />
          <small className="muted">Written into the record and the commit author, so that devices can be told apart. Each device needs its own.</small>
        </label>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={checking}>
            {checking ? 'Checking…' : 'Connect'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Shown when the store rejected the token, for example after it expired: asks for the token alone. */
export function NewToken() {
  const { replaceToken, connection } = useStore();
  const [token, setToken] = useState('');
  const [problem, setProblem] = useState<string>();
  const [checking, setChecking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setChecking(true);
    setProblem(await replaceToken(token));
    setChecking(false);
  };

  return (
    <div className="page">
      <h1>A new token is needed</h1>
      <p className="muted">
        GitHub rejected the token for {connection?.repository}. It may have expired or been revoked. Your answers stay on this device and are sent once a
        valid token is entered.
      </p>
      <form className="panel form" onSubmit={(event) => void submit(event)}>
        <label>
          <span>Token</span>
          <input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <div className="actions">
          <button type="submit" disabled={checking || token.trim() === ''}>
            {checking ? 'Checking…' : 'Use this token'}
          </button>
        </div>
      </form>
    </div>
  );
}
