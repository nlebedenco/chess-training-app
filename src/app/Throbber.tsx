/**
 * Three dots that throb while something is read from the device's own
 * storage. They fade in, so a read that is over at once shows next to nothing.
 */
export function Throbber({ label }: { label: string }) {
  return (
    <p className="throbber" role="status" aria-label={label}>
      <span />
      <span />
      <span />
    </p>
  );
}
