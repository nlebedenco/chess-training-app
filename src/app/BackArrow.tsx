// The way out of a screen that was opened from another one: an arrow at the
// top left, beside the title. Every such screen has it, in the same place.

import { useEffect, useRef } from 'react';

/** The arrow left of a screen's title. The Escape key does the same, except while something is being typed or chosen. */
export function BackArrow({ label, onBack }: { /** Where it leads, for a screen reader and the tooltip. */ label: string; onBack: () => void }) {
  const current = useRef(onBack);
  current.current = onBack;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, select, textarea')) return;
      current.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <button type="button" className="quiet back-arrow" aria-label={label} title={label} onClick={onBack}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12H4M10 6l-6 6 6 6" />
      </svg>
    </button>
  );
}
