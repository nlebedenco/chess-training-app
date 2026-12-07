// What the device itself remembers about the sitting in progress, and what a
// running session asks of the browser.

/** The clock of the open sitting, saved every few seconds, so that a sitting cut off by a killed app can be closed truthfully. */
export interface SavedSitting {
  day: string;
  block: string;
  /** The time the sitting started: with the device's label it says which session line this is. */
  started: string;
  activeSeconds: number;
  /** When this was saved. */
  at: string;
}

const KEY = 'chess-training.sitting';

export function saveSitting(sitting: SavedSitting): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(sitting));
  } catch {
    // Without the saved clock an interrupted sitting is closed with no time, which loses seconds, never answers.
  }
}

export function savedSitting(): SavedSitting | undefined {
  try {
    const text = localStorage.getItem(KEY);
    return text === null ? undefined : (JSON.parse(text) as SavedSitting);
  } catch {
    return undefined;
  }
}

export function forgetSitting(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}

let open = false;

/** Whether a session is running on this device now. The app never updates itself in the middle of one. */
export const sessionIsOpen = (): boolean => open;

/** Marks the session as running: no update, and on a phone the navigation gives way to the drill. */
export function setSessionOpen(now: boolean): void {
  open = now;
  document.body.classList.toggle('in-session', now);
}

/** Keeps the screen on where the browser allows it. Returns the function that lets it go dark again. */
export function keepScreenOn(): () => void {
  let released = false;
  let lock: { release(): Promise<void> } | undefined;
  const wakeLock = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
  const ask = () => {
    if (released || !wakeLock || document.visibilityState !== 'visible') return;
    wakeLock.request('screen').then(
      (got) => {
        if (released) void got.release();
        else lock = got;
      },
      () => undefined,
    );
  };
  // The browser drops the lock whenever the page is hidden; it is asked for again when the page is back.
  document.addEventListener('visibilitychange', ask);
  ask();
  return () => {
    released = true;
    document.removeEventListener('visibilitychange', ask);
    void lock?.release().catch(() => undefined);
  };
}
