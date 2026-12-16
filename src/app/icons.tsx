// Navigation icons, drawn here so that the page loads nothing from elsewhere.

import type { ReactNode } from 'react';
import type { Destination } from './route.ts';

const PATHS: Record<Destination, ReactNode> = {
  routine: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M8 3v4M16 3v4" />
    </>
  ),
  practice: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  progress: <path d="M4 20h16M7 16v-4M12 16V7M17 16v-7" />,
  misses: <path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />,
  sets: (
    <>
      <path d="M12 4 4 8l8 4 8-4-8-4Z" />
      <path d="m4 12 8 4 8-4M4 16l8 4 8-4" />
    </>
  ),
  settings: (
    <>
      <path d="M5 7h14M5 12h14M5 17h14" />
      <circle cx="9" cy="7" r="2" fill="var(--panel)" />
      <circle cx="15" cy="12" r="2" fill="var(--panel)" />
      <circle cx="8" cy="17" r="2" fill="var(--panel)" />
    </>
  ),
};

export function Icon({ of }: { of: Destination }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[of]}
    </svg>
  );
}
