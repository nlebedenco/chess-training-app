import { ERRORS_HREF } from './route.ts';
import { useStore } from './store/StoreContext.tsx';

/**
 * The small indicator of where the device stands with the data store: synced, n waiting, offline, or needs a new token.
 * Beside it, "errors" when the config or the set files have any, which opens the list of them on the Sets screen.
 */
export function SyncStatus() {
  const { state } = useStore();
  if (!state) return null;

  let text = 'synced';
  let tone = 'ok';
  if (state.problem === 'token') {
    text = 'needs a new token';
    tone = 'bad';
  } else if (state.format === 'app-newer') {
    text = 'read only';
    tone = 'warn';
  } else if (state.problem === 'offline') {
    text = state.waiting > 0 ? `offline · ${state.waiting} waiting` : 'offline';
    tone = 'warn';
  } else if (state.problem) {
    text = state.problem === 'slow-down' ? 'waiting for GitHub' : 'sync problem';
    tone = 'warn';
  } else if (state.waiting > 0) {
    text = `${state.waiting} waiting`;
    tone = 'busy';
  } else if (state.busy) {
    text = 'syncing';
    tone = 'busy';
  }
  const errors = state.setErrors > 0 || state.configFindings.some((finding) => finding.level === 'error');
  return (
    <span className="chips">
      {errors && (
        <a className="chip chip-bad chip-link" href={ERRORS_HREF} draggable={false}>
          errors
        </a>
      )}
      <span className={`chip chip-${tone}`} role="status" title={state.problemText}>
        {text}
      </span>
    </span>
  );
}
