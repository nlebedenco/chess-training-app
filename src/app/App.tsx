import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { DESTINATION_NAMES, DESTINATIONS, hrefOf, useDestination } from './route.ts';
import type { Destination } from './route.ts';
import { Connect, NewToken } from './screens/Connect.tsx';
import { Misses } from './screens/Misses.tsx';
import { Practice } from './screens/Practice.tsx';
import { Progress } from './screens/Progress.tsx';
import { Sets } from './screens/Sets.tsx';
import { Settings } from './screens/Settings.tsx';
import { Routine } from './screens/Routine.tsx';
import { useStore } from './store/StoreContext.tsx';
import { Throbber } from './Throbber.tsx';
import { useRecordRead } from './TrainingContext.tsx';
import { updateStep } from './update.ts';

const SCREENS: Record<Destination, () => ReactNode> = {
  routine: Routine,
  practice: Practice,
  progress: Progress,
  misses: Misses,
  sets: Sets,
  settings: Settings,
};

/** The shell: navigation as a bar under the screen on a phone, as a rail beside it on a wide screen. */
export function App() {
  const current = useDestination();
  const { phase, state, settling } = useStore();
  const read = useRecordRead();
  const update = useSyncExternalStore(updateStep.subscribe, updateStep.get);
  const Screen = SCREENS[current];

  // When the app is opened it shows a throbber until it knows where it stands: the device's own storage was
  // read, no newer version of the app is on its way, and the store has answered and the record was read with
  // what it brought. A screen drawn before that would be drawn again a moment later.
  if (phase === 'starting' || update !== 'done' || (phase === 'connected' && state?.problem !== 'token' && (settling || !read))) {
    return (
      <div className="app">
        <div className="starting">
          <Throbber label={update === 'loading' ? 'Getting the new version' : 'Starting'} />
          {update === 'loading' && <p className="muted small">Getting the new version</p>}
        </div>
      </div>
    );
  }
  // A device is connected to a data store before anything else; the screen is seen once per device.
  if (phase === 'disconnected') return <Alone><Connect /></Alone>;
  if (state?.problem === 'token') return <Alone><NewToken /></Alone>;
  if (state?.format === 'app-older') {
    return (
      <Alone>
        <div className="page">
          <h1>An update is needed</h1>
          <p className="muted">
            The data store was moved to a newer format than this version of the app reads. Nothing was read or written. The app updates itself when it is
            opened with a connection: close it and open it again.
          </p>
        </div>
      </Alone>
    );
  }

  return (
    <div className="app">
      {/* Each destination has a scrolling area of its own, so it opens at its top. One area for all of them
          kept the place the last screen was scrolled to, far below the end of a screen as short as Routine. */}
      <main className="screen" key={current}>
        {state?.format === 'app-newer' && (
          <p className="banner" role="status">
            The data store is in an older format than this version of the app writes, so nothing is recorded. Run <code>training upgrade</code> on the PC and
            push.
          </p>
        )}
        <Screen />
      </main>
      <nav className="nav" aria-label="Main">
        {DESTINATIONS.map((destination) => (
          <a
            key={destination}
            href={hrefOf(destination)}
            className={`nav-item nav-${destination}`}
            aria-current={destination === current ? 'page' : undefined}
            draggable={false}
            // A finger held on the item opens no menu; a right click with the mouse still does.
            onContextMenu={(event) => {
              const { pointerType } = event.nativeEvent as PointerEvent;
              if (pointerType === 'touch' || pointerType === 'pen') event.preventDefault();
            }}
          >
            <Icon of={destination} />
            <span>{DESTINATION_NAMES[destination]}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

/** A screen that stands alone, without the navigation. */
function Alone({ children }: { children: ReactNode }) {
  return (
    <div className="app">
      <main className="screen">{children}</main>
    </div>
  );
}
