// The engine: Stockfish built for browsers, the small single-threaded build,
// served with the app so that it works offline. It runs in a worker of its own
// and speaks the UCI protocol in lines of text.

import type { Engine, Score } from '../../core/drills/material.ts';

/** The engine's two files, copied from the stockfish package into engine/ when the app is served or built. */
const ENGINE_FILE = 'engine/stockfish-19-lite-single.js';
const START_TIMEOUT_MS = 20_000;

export class Stockfish implements Engine {
  private worker: Worker | undefined;
  private started: Promise<void> | undefined;
  private listener: ((line: string) => void) | undefined;
  private chain: Promise<unknown> = Promise.resolve();

  /** Loads the engine. It is asked for once and kept; a failure is reported to every caller, and the next call tries again. */
  start(): Promise<void> {
    this.started ??= new Promise<void>((resolve, reject) => {
      const fail = (reason: string) => {
        this.worker?.terminate();
        this.worker = undefined;
        this.started = undefined;
        reject(new Error(reason));
      };
      let worker: Worker;
      try {
        worker = new Worker(new URL(ENGINE_FILE, document.baseURI));
      } catch (error) {
        return fail(`the engine could not be started: ${(error as Error).message}`);
      }
      this.worker = worker;
      const timer = window.setTimeout(() => fail('the engine did not answer'), START_TIMEOUT_MS);
      worker.onerror = () => {
        window.clearTimeout(timer);
        fail('the engine could not be loaded');
      };
      worker.onmessage = (event: MessageEvent<unknown>) => {
        const line = typeof event.data === 'string' ? event.data : '';
        if (line === 'uciok') worker.postMessage('isready');
        else if (line === 'readyok' && !this.listener) {
          window.clearTimeout(timer);
          resolve();
        } else this.listener?.(line);
      };
      worker.postMessage('uci');
    });
    return this.started;
  }

  /** The engine's verdict on a position after thinking for `seconds`, from the side to move. One position at a time. */
  evaluate(fen: string, seconds: number): Promise<Score> {
    const run = async (): Promise<Score> => {
      await this.start();
      const worker = this.worker!;
      return new Promise<Score>((resolve) => {
        // The latest exact score counts; a score the engine gives only as a bound serves when there is no other.
        let exact: Score | undefined;
        let bound: Score | undefined;
        this.listener = (line) => {
          const found = /^info .*\bscore (cp|mate) (-?\d+)( lowerbound| upperbound)?/.exec(line);
          if (found) {
            const score: Score = found[1] === 'mate' ? { mate: Number(found[2]) } : { cp: Number(found[2]) };
            if (found[3] === undefined) exact = score;
            else bound = score;
          } else if (line.startsWith('bestmove')) {
            this.listener = undefined;
            resolve(exact ?? bound ?? { cp: 0 });
          }
        };
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go movetime ${Math.max(50, Math.round(seconds * 1000))}`);
      });
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }

  stop(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.started = undefined;
    this.listener = undefined;
  }
}

let shared: Stockfish | undefined;
/** The one engine of the app, loaded when first asked for. */
export const engine = (): Stockfish => (shared ??= new Stockfish());
