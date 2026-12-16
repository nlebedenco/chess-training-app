// Vision levels 2 to 4: one timed run of Lines, Reach or hidden knight routes.
// As with the squares, the answers are handed over together when the run is
// over, so a run that was broken off leaves nothing behind, and the time never
// cuts an item off: the one on screen when it runs out is still answered. The
// screen then stays as it is, says that the time is up, and waits for Next.
// The line above the run holds its name with the side, its time and Next, so
// nothing stands under the drill but the last wrong answer, in words.

import type { Square } from 'chessops/types';
import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isKnightJump, knightDistance, randomRoute, shortestRoute } from '../../core/drills/knight.ts';
import type { Route } from '../../core/drills/knight.ts';
import { boardLines, lineKey, makeReach, pickWeighted, runTitle } from '../../core/drills/vision.ts';
import type { BoardLine, ReachQuestion, VisionRun } from '../../core/drills/vision.ts';
import type { VisionFields } from '../../core/training/training.ts';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { useMoveText } from '../moveText.ts';
import { drillDone } from '../feedback.ts';
import { Stage, clockText, useKeys, useTick } from './shared.tsx';
import type { RunHead } from './shared.tsx';

export interface ItemRunProps {
  run: VisionRun;
  /** How long the run lasts. Left out, it has no time limit and goes on until it is stopped. */
  seconds?: number | undefined;
  /** The number of this run in today's block. */
  number: number;
  /** Whether this run draws evenly and counts toward the gate. */
  gate: boolean;
  /** How often each item should come, by what is asked; left out, all come equally often. */
  weights?: ReadonlyMap<string, number>;
  /** Lines: the shortest diagonal that is asked. */
  minDiagonal: number;
  /** Reach: the number of pieces besides the kings. */
  pieces: number;
  /** Hidden knight routes: the fewest jumps a route has. */
  minJumps: number;
  random: () => number;
  /** The line above the run. */
  head?: (parts: RunHead) => ReactNode;
  /** Told each answer as it is given; Practice keeps its own count this way. */
  onAnswer?: (answer: VisionFields) => void;
  /** Called with the run's answers the moment its time is up. */
  onDone: (answers: VisionFields[]) => void;
  /** The run is not running yet: it is drawn as it will be, with Start, and asks nothing. */
  preview?: { onStart: () => void } | undefined;
}

type Item = { type: 'line'; line: BoardLine } | { type: 'reach'; question: ReachQuestion } | { type: 'route'; route: Route };

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];
/** How long what was right stays in view after a wrong answer. */
const SHOWN_MS = 900;

const askedOf = (item: Item): string =>
  item.type === 'line' ? lineKey(item.line) : item.type === 'reach' ? item.question.asked : `${makeSquare(item.route.from)}-${makeSquare(item.route.to)}`;

export function ItemRun({ run, seconds, number, gate, weights, minDiagonal, pieces, minJumps, random, head, onAnswer, onDone, preview }: ItemRunProps) {
  const ready = preview !== undefined;
  const lines = useRef<BoardLine[] | undefined>(undefined);
  const written = useMoveText();
  const make = (previous?: string): Item => {
    if (run.drill === 'reach') return { type: 'reach', question: makeReach(random, pieces) };
    if (run.drill === 'hidden-knight') return { type: 'route', route: randomRoute(random, minJumps) };
    lines.current ??= boardLines(run.drill === 'ranks' ? 'ranks' : 'diagonals', minDiagonal);
    return { type: 'line', line: pickWeighted(lines.current, lineKey, random, previous, gate ? undefined : weights) };
  };

  // What is asked is kept where a tap finds it at once.
  const current = useRef<Item | undefined>(undefined);
  current.current ??= make();
  const [item, setItem] = useState(current.current);
  /** Squares entered so far for the item on screen. */
  const entered = useRef<Square[]>([]);
  const [squares, setSquares] = useState<Square[]>([]);
  const [file, setFile] = useState<string>();
  /** What the last wrong answer was, in words. */
  const [note, setNote] = useState<string>();
  /** After a wrong answer the right one is shown for a moment, and nothing is taken. */
  const [shown, setShown] = useState<Map<Key, string>>();
  const started = useRef(performance.now());
  const asked = useRef(performance.now());
  const answers = useRef<VisionFields[]>([]);
  const over = useRef(false);
  /** The run is over: nothing more is asked. */
  const [ended, setEnded] = useState(false);
  /** Whether an item is being asked now. */
  const live = !ready && !ended;
  const timer = useRef<number>(undefined);
  useTick(200, seconds !== undefined && live);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const left = seconds === undefined ? Infinity : seconds - (performance.now() - started.current) / 1000;

  // The time cuts the run off, whatever is on screen.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (seconds === undefined || ready) return;
    const end = window.setTimeout(() => {
      if (over.current) return;
      over.current = true;
      window.clearTimeout(timer.current);
      setEnded(true);
      // What was being keyed in goes with the run: no key stays marked.
      setFile(undefined);
      drillDone();
      done.current(answers.current);
    }, Math.max(0, seconds * 1000 - (performance.now() - started.current)));
    return () => window.clearTimeout(end);
  }, [seconds, ready]);

  const next = () => {
    if (over.current) return;
    const now = current.current!;
    current.current = make(askedOf(now));
    entered.current = [];
    setSquares([]);
    setFile(undefined);
    setShown(undefined);
    setItem(current.current);
    asked.current = performance.now();
  };

  const answer = (given: string, ok: boolean, text: string, marks?: Map<Key, string>) => {
    if (over.current || ready) return;
    const now = current.current!;
    const fields: VisionFields = {
      time: new Date().toISOString(),
      drill: run.drill,
      side: run.side,
      run: String(number),
      gate: gate ? '1' : '',
      asked: askedOf(now),
      answer: given,
      ok: ok ? '1' : '0',
      ms: String(Math.round(performance.now() - asked.current)),
    };
    answers.current.push(fields);
    onAnswer?.(fields);
    setNote(ok ? undefined : text);
    if (ok || !marks) return next();
    // The line that was asked stays marked for a moment; that moment is part of the run.
    setShown(marks);
    timer.current = window.setTimeout(next, SHOWN_MS);
  };

  const names = (list: readonly Square[]): string => list.map(makeSquare).join(' ');

  // Lines: each tap has to be the next square of the line.
  const tapLine = (key: Key) => {
    const now = current.current!;
    if (now.type !== 'line' || shown || over.current || ready) return;
    const square = parseSquare(key);
    if (square === undefined) return;
    const taken = [...entered.current, square];
    const wanted = now.line.squares;
    if (square !== wanted[taken.length - 1]) {
      const marks = new Map<Key, string>(wanted.map((item) => [makeSquare(item), 'right']));
      marks.set(key, 'wrong');
      return answer(names(taken), false, `${lineKey(now.line)}: ${makeSquare(square)} is not its ${taken.length === 1 ? 'first' : 'next'} square`, marks);
    }
    entered.current = taken;
    setSquares(taken);
    if (taken.length === wanted.length) answer(names(taken), true, `${lineKey(now.line)}: right`);
  };

  // Hidden knight routes: each square keyed in has to be a jump, and the route the shortest.
  const enterSquare = (name: string) => {
    const now = current.current!;
    if (now.type !== 'route' || over.current || ready) return;
    const square = parseSquare(name);
    if (square === undefined) return;
    setFile(undefined);
    const { route } = now;
    const taken = [...entered.current, square];
    const from = entered.current.at(-1) ?? route.from;
    const label = `${makeSquare(route.from)} to ${makeSquare(route.to)}`;
    const shortest = `a shortest route is ${names(shortestRoute(route.from, route.to))}`;
    if (!isKnightJump(from, square)) return answer(names(taken), false, `${label}: ${makeSquare(from)} to ${name} is not a knight jump; ${shortest}`);
    if (square === route.to) {
      const ok = taken.length === route.jumps;
      return answer(names(taken), ok, ok ? `${label}: right` : `${label}: ${taken.length} jumps, and ${route.jumps} are enough; ${shortest}`);
    }
    if (taken.length >= route.jumps || knightDistance(square, route.to) > route.jumps - taken.length) {
      return answer(names(taken), false, `${label}: ${name} is not on a shortest route; ${shortest}`);
    }
    entered.current = taken;
    setSquares(taken);
  };

  const yesNo = (given: boolean) => {
    const now = current.current!;
    if (now.type !== 'reach') return;
    const ok = given === now.question.answer;
    answer(given ? 'yes' : 'no', ok, ok ? 'Right' : `${now.question.question} ${now.question.answer ? 'Yes' : 'No'}: ${now.question.white} / ${now.question.black}`);
  };

  useKeys((pressed) => {
    if (ready) {
      if (pressed === 'Enter') preview.onStart();
      return;
    }
    if (over.current) return;
    const letter = pressed.toLowerCase();
    if (item.type === 'reach') {
      if (letter === 'y') yesNo(true);
      else if (letter === 'n') yesNo(false);
    } else if (item.type === 'route') {
      if (FILES.includes(letter)) setFile(letter);
      else if (RANKS.includes(letter) && file) enterSquare(file + letter);
      else if (letter === 'backspace') setFile(undefined);
    }
  });

  /** What stands where nothing is asked, before Start and once the run is over: nothing. The place keeps its size. */
  const idle = '\u00a0';

  const top = head?.({
    title: runTitle(run),
    time: seconds === undefined ? undefined : clockText(ready ? seconds : live ? Math.max(0, left) : 0),
  });
  /** Start stands under everything else, so that nothing moves when it goes. */
  const start = ready && (
    <div className="actions drill-start">
      <button type="button" onClick={preview.onStart} autoFocus>
        Start
      </button>
    </div>
  );
  const status = live && note && (
    <section className="panel">
      <p className="verdict-wrong">{note}</p>
    </section>
  );

  if (item.type === 'line') {
    const marks = shown ?? new Map<Key, string>(squares.map((square) => [makeSquare(square), 'picked']));
    const { line } = item;
    return (
      <Stage
        board={<Board fen={EMPTY_BOARD} orientation={run.side === 'black' ? 'black' : 'white'} coordinates={false} marks={marks} onSelect={tapLine} />}
        head={top}
        prompt={
          <>
            <p className="asked">{live ? `${makeSquare(line.squares[0]!)} to ${makeSquare(line.squares.at(-1)!)}` : idle}</p>
            <p className="muted">Tap its squares in order.</p>
          </>
        }
      >
        {status}
        {start}
      </Stage>
    );
  }

  if (item.type === 'reach') {
    const { question } = item;
    return (
      <div className="page drill-page">
        {top}
        <section className="panel piece-list">
          <p>
            <span className="line-lead">White</span> <span className="moves">{live ? written(question.white) : idle}</span>
          </p>
          <p>
            <span className="line-lead">Black</span> <span className="moves">{live ? written(question.black) : idle}</span>
          </p>
          <p className="prompt">{live ? question.question : idle}</p>
        </section>
        <div className="answers two">
          <button type="button" onClick={() => yesNo(true)} disabled={!live}>
            Yes <kbd>Y</kbd>
          </button>
          <button type="button" onClick={() => yesNo(false)} disabled={!live}>
            No <kbd>N</kbd>
          </button>
        </div>
        {status}
        {start}
      </div>
    );
  }

  const { route } = item;
  return (
    <div className="page drill-page">
      {top}
      <p className="asked">{live ? `${makeSquare(route.from)} → ${makeSquare(route.to)}` : idle}</p>
      <section className="panel">
        <p className="moves">{live ? `${makeSquare(route.from)} ${names(squares)} ${file ?? '·'}` : idle}</p>
        <p className="muted small">Key in each square the knight jumps to, by its file and its rank.</p>
        <div className="answers eight">
          {FILES.map((letter) => (
            <button type="button" key={letter} className={file === letter ? 'chosen' : undefined} onClick={() => !over.current && setFile(letter)} disabled={!live}>
              {letter}
            </button>
          ))}
        </div>
        <div className="answers eight">
          {RANKS.map((digit) => (
            <button type="button" key={digit} onClick={() => file && enterSquare(file + digit)} disabled={!live || !file}>
              {digit}
            </button>
          ))}
        </div>
      </section>
      {status}
      {start}
    </div>
  );
}
