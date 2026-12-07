// Vision level 1: one timed run of Find square, Name square or Square colours.
// The answers are handed over together when the run's time is up, so a run
// that was broken off leaves nothing behind.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RUN_NAMES, isLight, pickSquare, runKey } from '../../core/drills/squares.ts';
import type { VisionRun } from '../../core/drills/squares.ts';
import type { VisionFields } from '../../core/training/training.ts';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { clockText, useKeys, useTick } from './shared.tsx';

export interface SquareRunProps {
  run: VisionRun;
  /** How long the run lasts. */
  seconds: number;
  /** The number of this run in today's block. */
  number: number;
  /** Whether this is the first run of its drill today, which draws evenly and counts toward the gate. */
  gate: boolean;
  /** How often each square should come; left out, all come equally often. */
  weights?: readonly number[];
  random: () => number;
  head?: ReactNode;
  /** Told each answer as it is given; Practice keeps its own count this way. */
  onAnswer?: (answer: VisionFields) => void;
  onDone: (answers: VisionFields[]) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];
/** How long the square that was right stays marked after a wrong answer. */
const SHOWN_MS = 500;

export function SquareRun({ run, seconds, number, gate, weights, random, head, onAnswer, onDone }: SquareRunProps) {
  // What is asked is kept where a tap finds it at once, whether or not the screen was drawn again since the last one.
  const question = useRef<number | undefined>(undefined);
  question.current ??= pickSquare(random, undefined, gate ? undefined : weights);
  const [asked, setAsked] = useState(question.current);
  const [file, setFile] = useState<string>();
  const [last, setLast] = useState<{ ok: boolean; text: string; marks: Map<Key, string> }>();
  const [count, setCount] = useState({ right: 0, wrong: 0 });
  const started = useRef(performance.now());
  const shown = useRef(performance.now());
  const answers = useRef<VisionFields[]>([]);
  const over = useRef(false);
  useTick(200);

  const left = seconds - (performance.now() - started.current) / 1000;
  useEffect(() => {
    if (left > 0 || over.current) return;
    over.current = true;
    onDone(answers.current);
  });

  // The mark of a wrong answer fades by itself.
  useEffect(() => {
    if (!last || last.marks.size === 0) return;
    const timer = window.setTimeout(() => setLast((now) => (now === last ? { ...last, marks: new Map() } : now)), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [last]);

  const answer = (given: string) => {
    if (over.current) return;
    const square = question.current!;
    const name = makeSquare(square);
    const right = run.drill === 'colours' ? (isLight(square) ? 'light' : 'dark') : name;
    const ok = given === right;
    const now = performance.now();
    const fields: VisionFields = {
      time: new Date().toISOString(),
      drill: run.drill,
      side: run.side,
      run: String(number),
      gate: gate ? '1' : '',
      asked: name,
      answer: given,
      ok: ok ? '1' : '0',
      ms: String(Math.round(now - shown.current)),
    };
    answers.current.push(fields);
    onAnswer?.(fields);
    const marks = new Map<Key, string>();
    if (!ok && run.drill === 'find') {
      marks.set(name, 'right');
      marks.set(given as Key, 'wrong');
    }
    setLast({ ok, text: ok ? `${name}: right` : run.drill === 'find' ? `${name} was asked, ${given} tapped` : `${name} is ${right}, not ${given}`, marks });
    setCount((now) => (ok ? { ...now, right: now.right + 1 } : { ...now, wrong: now.wrong + 1 }));
    setFile(undefined);
    question.current = pickSquare(random, square, gate ? undefined : weights);
    setAsked(question.current);
    shown.current = now;
  };

  const key = (pressed: string) => {
    const letter = pressed.toLowerCase();
    if (run.drill === 'colours') {
      if (letter === 'l') answer('light');
      else if (letter === 'd') answer('dark');
    } else if (run.drill === 'name') {
      if (FILES.includes(letter)) setFile(letter);
      else if (RANKS.includes(letter) && file) answer(file + letter);
      else if (letter === 'backspace') setFile(undefined);
    }
  };
  useKeys(key);

  const side = run.side === '' ? 'white' : run.side;
  const name = makeSquare(asked);
  const marks = new Map(last?.marks ?? []);
  if (run.drill === 'name') marks.set(name, 'asked');

  const status = (
    <section className="panel">
      <h2>{RUN_NAMES[runKey(run)]}</h2>
      <p className="clock digits">{clockText(left)}</p>
      <p className="digits muted">
        {count.right} right · {count.wrong} wrong{gate ? ' · counts toward the gate' : ''}
      </p>
      <p className={last ? (last.ok ? 'verdict-right' : 'verdict-wrong') : 'muted'}>{last ? last.text : 'Answer as fast as you can be sure.'}</p>
    </section>
  );

  if (run.drill === 'colours') {
    return (
      <div className="page drill-page">
        {head}
        <p className="asked">{name}</p>
        <div className="answers two">
          <button type="button" className="answer-light" onClick={() => answer('light')}>
            Light <kbd>L</kbd>
          </button>
          <button type="button" className="answer-dark" onClick={() => answer('dark')}>
            Dark <kbd>D</kbd>
          </button>
        </div>
        {status}
      </div>
    );
  }

  return (
    <div className="stage">
      <div className="stage-board">
        <Board
          fen={EMPTY_BOARD}
          orientation={side}
          coordinates={false}
          marks={marks}
          onSelect={run.drill === 'find' ? (square) => parseSquare(square) !== undefined && answer(square) : undefined}
        />
      </div>
      <aside className="stage-panel">
        {head}
        <section className="panel">
          {run.drill === 'find' ? (
            <p className="asked">{name}</p>
          ) : (
            <>
              <p className="asked">{file ?? '·'}</p>
              <div className="answers eight">
                {FILES.map((letter) => (
                  <button type="button" key={letter} className={file === letter ? 'chosen' : undefined} onClick={() => setFile(letter)}>
                    {letter}
                  </button>
                ))}
              </div>
              <div className="answers eight">
                {RANKS.map((digit) => (
                  <button type="button" key={digit} onClick={() => file && answer(file + digit)} disabled={!file}>
                    {digit}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
        {status}
      </aside>
    </div>
  );
}
