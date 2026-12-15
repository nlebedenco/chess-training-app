// How an installed app updates. At every start with a connection the app asks
// where it is published whether a newer version exists. If so, and no session
// is open, it loads the new version at once. It never switches version in the
// middle of a session: the update then waits for the next start.
//
// Loading the new version draws the page afresh. So that nothing is shown and
// then drawn again, the app shows only a throbber until it knows whether a
// newer version is on its way.

import { registerSW } from 'virtual:pwa-register';

/** `checking` whether a newer version exists, `loading` one that does, or `done`: this version stays. */
export type UpdateStep = 'checking' | 'loading' | 'done';

/** How long the app waits for the answer before it goes on with the version it has, and how long for a newer version to arrive. */
const CHECK_MS = 4000;
const LOAD_MS = 30_000;

let step: UpdateStep = 'checking';
const listeners = new Set<() => void>();

function set(next: UpdateStep): void {
  // Once this version is shown the app does not go back to waiting.
  if (step === 'done' || step === next) return;
  step = next;
  for (const listener of listeners) listener();
}

/** Where the check for a newer version stands, for a component to follow. */
export const updateStep = {
  get: (): UpdateStep => step,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** `sessionOpen` says whether a session is running now. */
export function watchForUpdates(sessionOpen: () => boolean): void {
  // Without a connection there is nobody to ask, and the development server has no versions.
  if (import.meta.env.DEV || !('serviceWorker' in navigator) || !navigator.onLine) set('done');
  window.setTimeout(() => {
    if (step === 'checking') set('done');
  }, CHECK_MS);

  const update = registerSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (!registration) return set('done');
      // The browser checks on its own schedule; asking here makes it every start.
      registration.update().then(
        () => {
          // A newer version shows as a second service worker coming in beside the one that runs this page.
          const newer = (registration.installing ?? registration.waiting) !== null && navigator.serviceWorker.controller !== null;
          if (!newer || sessionOpen()) return set('done');
          set('loading');
          window.setTimeout(() => set('done'), LOAD_MS);
        },
        () => set('done'),
      );
    },
    onNeedRefresh() {
      if (!sessionOpen()) void update(true);
      else set('done');
    },
    onRegisterError() {
      set('done');
    },
  });
}
