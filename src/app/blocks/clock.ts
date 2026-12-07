// A block's clock. It counts only while something of the block is on screen;
// a block with a time limit ends when its time is used up.

export class BlockClock {
  /** The block's time limit in seconds; none when left out. */
  readonly limit: number | undefined;
  private used: number;
  private since: number | undefined;

  constructor(limitSeconds?: number, usedSeconds = 0) {
    this.limit = limitSeconds;
    this.used = usedSeconds * 1000;
  }

  get running(): boolean {
    return this.since !== undefined;
  }

  start(): void {
    this.since ??= performance.now();
  }

  stop(): void {
    if (this.since === undefined) return;
    this.used += performance.now() - this.since;
    this.since = undefined;
  }

  /** Active seconds so far. */
  usedSeconds(): number {
    return (this.used + (this.since === undefined ? 0 : performance.now() - this.since)) / 1000;
  }

  /** Seconds left; without a limit, as many as one likes. */
  left(): number {
    return this.limit === undefined ? Infinity : this.limit - this.usedSeconds();
  }

  expired(): boolean {
    return this.left() <= 0;
  }
}

/** How a block came to its end. */
export type EndedBy = 'time' | 'count' | 'empty' | 'skipped' | 'stopped';
