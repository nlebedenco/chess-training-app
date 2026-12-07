// Playing a solution through on the board: you make the moves of the main
// line, the app makes the replies, and a move that is not the solution's goes back.

import type { Position } from 'chessops/chess';
import type { NormalMove } from 'chessops/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { StoredPosition } from '../../core/sets/readSet.ts';
import { acceptsMove, mainLine, startOf } from '../../core/sets/solution.ts';
import type { Key } from '../Board.tsx';
import { keysOf, keysOfText } from './shared.tsx';

const REPLY_MS = 350;

export interface Replay {
  pos: Position;
  lastMove: [Key, Key] | undefined;
  /** Whether the app is about to reply, so that nothing can be moved. */
  waiting: boolean;
  /** Whether the whole line was played. */
  done: boolean;
  play: (move: NormalMove) => void;
}

export function useReplay(position: StoredPosition): Replay {
  const line = useMemo(() => mainLine(position), [position]);
  const start = useMemo(() => startOf(position), [position]);
  const [step, setStep] = useState(0);
  const [pos, setPos] = useState<Position>(start);
  const [lastMove, setLastMove] = useState<[Key, Key] | undefined>(() => keysOfText(position.lastMove));
  const [waiting, setWaiting] = useState(false);
  const [done, setDone] = useState(line.length === 0);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const play = (move: NormalMove) => {
    const expected = line[step];
    if (!expected || waiting || done || !acceptsMove(pos, expected.move, move)) return;
    const after = pos.clone();
    after.play(expected.move);
    setPos(after);
    setLastMove(keysOf(expected.move));
    const reply = line[step + 1];
    if (after.isEnd() || !reply || step + 2 >= line.length) {
      setDone(true);
      return;
    }
    setWaiting(true);
    timer.current = window.setTimeout(() => {
      const next = after.clone();
      next.play(reply.move);
      setPos(next);
      setLastMove(keysOf(reply.move));
      setStep(step + 2);
      setWaiting(false);
    }, REPLY_MS);
  };

  return { pos, lastMove, waiting, done, play };
}
