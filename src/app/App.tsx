import type { ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { DESTINATION_NAMES, DESTINATIONS, hrefOf, useDestination } from './route.ts';
import type { Destination } from './route.ts';
import { Practice } from './screens/Practice.tsx';
import { Progress } from './screens/Progress.tsx';
import { Sets } from './screens/Sets.tsx';
import { Settings } from './screens/Settings.tsx';
import { Routine } from './screens/Routine.tsx';

const SCREENS: Record<Destination, () => ReactNode> = {
  routine: Routine,
  practice: Practice,
  progress: Progress,
  sets: Sets,
  settings: Settings,
};

/** The shell: navigation as a bar under the screen on a phone, as a rail beside it on a wide screen. */
export function App() {
  const current = useDestination();
  const Screen = SCREENS[current];
  return (
    <div className="app">
      <main className="screen">
        <Screen />
      </main>
      <nav className="nav" aria-label="Main">
        {DESTINATIONS.map((destination) => (
          <a
            key={destination}
            href={hrefOf(destination)}
            className={`nav-item nav-${destination}`}
            aria-current={destination === current ? 'page' : undefined}
          >
            <Icon of={destination} />
            <span>{DESTINATION_NAMES[destination]}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
