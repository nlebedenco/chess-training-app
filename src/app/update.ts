// How an installed app updates. At every start with a connection the app asks
// where it is published whether a newer version exists. If so, and no session
// is open, it loads the new version at once. It never switches version in the
// middle of a session: the update then waits for the next start.

import { registerSW } from 'virtual:pwa-register';

/** `sessionOpen` says whether a session is running now. */
export function watchForUpdates(sessionOpen: () => boolean): void {
  const update = registerSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      // The browser checks on its own schedule; asking here makes it every start.
      void registration?.update().catch(() => undefined);
    },
    onNeedRefresh() {
      if (!sessionOpen()) void update(true);
    },
  });
}
