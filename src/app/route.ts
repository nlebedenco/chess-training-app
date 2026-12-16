// The six destinations of the app. The current one is kept in the address
// after the #, so that a reload and the back button work on a static site.

import { useEffect, useState } from 'react';

export const DESTINATIONS = ['routine', 'practice', 'progress', 'misses', 'sets', 'settings'] as const;
export type Destination = (typeof DESTINATIONS)[number];

export const DESTINATION_NAMES: Record<Destination, string> = {
  routine: 'Routine',
  practice: 'Practice',
  progress: 'Progress',
  misses: 'Misses',
  sets: 'Sets',
  settings: 'Settings',
};

const fromHash = (hash: string): Destination => {
  const name = hash.replace(/^#\/?/, '').split('/')[0]!;
  return (DESTINATIONS as readonly string[]).includes(name) ? (name as Destination) : 'routine';
};

export const hrefOf = (destination: Destination): string => `#/${destination}`;

/** The errors panel of the Sets screen: the screen opens scrolled to it. */
export const ERRORS_HREF = '#/sets/errors';

export function useDestination(): Destination {
  const [destination, setDestination] = useState(() => fromHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setDestination(fromHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return destination;
}
