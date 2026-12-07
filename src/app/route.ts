// The five destinations of the app. The current one is kept in the address
// after the #, so that a reload and the back button work on a static site.

import { useEffect, useState } from 'react';

export const DESTINATIONS = ['today', 'practice', 'progress', 'sets', 'settings'] as const;
export type Destination = (typeof DESTINATIONS)[number];

export const DESTINATION_NAMES: Record<Destination, string> = {
  today: 'Today',
  practice: 'Practice',
  progress: 'Progress',
  sets: 'Sets',
  settings: 'Settings',
};

const fromHash = (hash: string): Destination => {
  const name = hash.replace(/^#\/?/, '');
  return (DESTINATIONS as readonly string[]).includes(name) ? (name as Destination) : 'today';
};

export const hrefOf = (destination: Destination): string => `#/${destination}`;

export function useDestination(): Destination {
  const [destination, setDestination] = useState(() => fromHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setDestination(fromHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return destination;
}
