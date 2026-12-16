// Vision level 1: one timed run of Find square, Name square or Square colors.
// The answers are handed over together when the run is over, so a run that
// was broken off leaves nothing behind. The time cuts the run off: the square
// on screen when it runs out is dropped unanswered, and a sound and a
// vibration say that the run is over.
//
// A run that waits to be started is drawn by the same component, with every
// part in its place and nothing yet where the square's name will be, so that
// nothing on the screen moves when one run ends and the next waits. The line
// above the run holds its name with the side and its time, and Start stands
// under everything else, so nothing stands under the board during a run but
// the last wrong answer, in words. Square colors has no board, and keeps the
// square's name and Start where the other two drills have them.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { isLight, pickSquare } from '../../core/drills/squares.ts';
import type { VisionRun } from '../../core/drills/squares.ts';
import { runTitle } from '../../core/drills/vision.ts';
import type { VisionFields } from '../../core/training/training.ts';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { drillDone } from '../feedback.ts';
import { Stage, clockText, useKeys, useTick } from './shared.tsx';
import type { RunHead } from './shared.tsx';
import { useStore } from '../store/StoreContext.tsx';
import { canSpeak, speakSquare, stopSpeaking } from './voice.ts';

export interface SquareRunProps {
  run: VisionRun;
  /** How long the run lasts. Left out, it has no time limit and goes on until it is stopped. */
  seconds?: number | undefined;
  /** The number of this run in today's block. */
  number: number;
  /** Whether this is the first run of its drill today, which draws evenly and counts toward the gate. */
  gate: boolean;
  /** How often each square should come; left out, all come equally often. */
  weights?: readonly number[];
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

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];
/** How long a square that was tapped rightly stays marked. */
const TAPPED_MS = 500;
/** How long a square that was tapped or named by mistake stays marked. */
const MISSED_MS = 3000;

export function SquareRun({ run, seconds, number, gate, weights, random, head, onAnswer, onDone, preview }: SquareRunProps) {
  const ready = preview !== undefined;
  // What is asked is kept where a tap finds it at once, whether or not the screen was drawn again since the last one.
  const question = useRef<number | undefined>(undefined);
  question.current ??= pickSquare(random, undefined, gate ? undefined : weights);
  const [asked, setAsked] = useState(question.current);
  const [file, setFile] = useState<string>();
  /** What the last wrong answer was, in words. */
  const [note, setNote] = useState<string>();
  /** Squares marked for a moment after an answer. */
  const [flash, setFlash] = useState<{ marks: Map<Key, string>; ms: number }>();
  // Find square and Name square: a wrong answer is a miss, and the right one is wanted before the next square comes.
  const correcting = useRef(false);
  const { settings } = useStore();
  const voice = settings.voice && canSpeak();
  const started = useRef(performance.now());
  const shown = useRef(performance.now());
  const answers = useRef<VisionFields[]>([]);
  const over = useRef(false);
  /** The run is over: nothing more is asked. */
  const [ended, setEnded] = useState(false);
  /** Whether a square is being asked now. */
  const live = !ready && !ended;
  useTick(200, seconds !== undefined && live);

  const left = seconds === undefined ? Infinity : seconds - (performance.now() - started.current) / 1000;

  // The time cuts the run off, whatever is on screen.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (seconds === undefined || ready) return;
    const timer = window.setTimeout(() => {
      if (over.current) return;
      over.current = true;
      setEnded(true);
      // What was being keyed in goes with the run: no key stays marked.
      setFile(undefined);
      drillDone();
      done.current(answers.current);
    }, Math.max(0, seconds * 1000 - (performance.now() - started.current)));
    return () => window.clearTimeout(timer);
  }, [seconds, ready]);

  // A mark fades by itself.
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash((now) => (now === flash ? undefined : now)), flash.ms);
    return () => window.clearTimeout(timer);
  }, [flash]);

  // Find square can say the name as well as show it.
  const speaks = run.drill === 'find' && voice && !ready;
  useEffect(() => {
    if (speaks) speakSquare(makeSquare(asked));
    else stopSpeaking();
  }, [speaks, asked]);
  useEffect(() => stopSpeaking, []);

  /** Goes on to the next square. */
  const advance = (square: number) => {
    correcting.current = false;
    setFile(undefined);
    question.current = pickSquare(random, square, gate ? undefined : weights);
    setAsked(question.current);
    shown.current = performance.now();
  };

  const answer = (given: string) => {
    if (over.current || ready) return;
    const square = question.current!;
    const name = makeSquare(square);
    /** Marks a wrong answer and says what it was; the square asked stays. */
    const missed = () => {
      // The words are red like the square marked, so they speak of that square.
      setNote(`That is ${given}, not ${name}`);
      setFlash({ marks: new Map([[given as Key, run.drill === 'find' ? 'wrong' : 'missed']]), ms: MISSED_MS });
      setFile(undefined);
    };
    /** Find square: a tap on the square asked shows green for a moment. */
    const found = () => setFlash(run.drill === 'find' ? { marks: new Map([[name, 'right']]), ms: TAPPED_MS } : undefined);
    if (correcting.current) {
      // The miss is counted already: only the right answer moves on.
      if (given === name) {
        setNote(undefined);
        found();
        advance(square);
      } else {
        missed();
      }
      return;
    }
    const right = run.drill === 'colors' ? (isLight(square) ? 'light' : 'dark') : name;
    const ok = given === right;
    const fields: VisionFields = {
      time: new Date().toISOString(),
      drill: run.drill,
      side: run.side,
      run: String(number),
      gate: gate ? '1' : '',
      asked: name,
      answer: given,
      ok: ok ? '1' : '0',
      ms: String(Math.round(performance.now() - shown.current)),
    };
    answers.current.push(fields);
    onAnswer?.(fields);
    if (run.drill !== 'colors' && !ok) {
      correcting.current = true;
      missed();
      return;
    }
    found();
    setNote(ok ? undefined : `${name} is ${right}, not ${given}`);
    advance(square);
  };

  const key = (pressed: string) => {
    if (ready) {
      if (pressed === 'Enter') preview.onStart();
      return;
    }
    if (over.current) return;
    const letter = pressed.toLowerCase();
    // Only Name square is answered with keys.
    if (run.drill === 'name') {
      if (FILES.includes(letter)) setFile(letter);
      else if (RANKS.includes(letter) && file) answer(file + letter);
      else if (letter === 'backspace') setFile(undefined);
    }
  };
  useKeys(key);

  const side = run.side === '' ? 'white' : run.side;
  const name = makeSquare(asked);
  const marks = new Map(flash?.marks ?? []);
  if (run.drill === 'name' && live) marks.set(name, 'asked');
  /** What stands where nothing is asked, before Start and once the run is over: nothing. The place keeps its size. */
  const idle = '\u00a0';
  /** The square's name while one is asked. */
  const shownName = live ? name : idle;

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

  if (run.drill === 'colors') {
    return (
      <Stage head={top} prompt={<p className="asked square-name">{shownName}</p>}>
        <div className="answers two">
          <button type="button" className="answer-light" onClick={() => answer('light')} disabled={!live}>
            Light
          </button>
          <button type="button" className="answer-dark" onClick={() => answer('dark')} disabled={!live}>
            Dark
          </button>
        </div>
        {/* One part under the keys, so that the keys keep their place whatever stands in it. */}
        <div className="after-answers">
          {status}
          {start}
        </div>
      </Stage>
    );
  }

  return (
    <Stage
      board={
        <Board
          fen={EMPTY_BOARD}
          orientation={side}
          coordinates={false}
          marks={marks}
          onSelect={run.drill === 'find' && live ? (square) => parseSquare(square) !== undefined && answer(square) : undefined}
        />
      }
      head={top}
      // The same place above the board in both drills, and of the same height whatever stands in it, so that the
      // board is where it was when one drill follows the other: the square asked in Find square, and in Name
      // square the file typed so far, or what the last wrong answer was.
      prompt={
        run.drill === 'find' ? (
          <p className="asked square-name">{shownName}</p>
        ) : (
          <p className="asked square-name">{live && file ? file : live && note ? <span className="square-note verdict-wrong">{note}</span> : live ? '–' : idle}</p>
        )
      }
    >
      {run.drill === 'name' && (
        <section className="panel keys">
          <div className="answers eight">
            {FILES.map((letter) => (
              <button type="button" key={letter} className={file === letter ? 'chosen' : undefined} onClick={() => !over.current && setFile(letter)} disabled={!live}>
                {letter}
              </button>
            ))}
          </div>
          <div className="answers eight">
            {RANKS.map((digit) => (
              <button type="button" key={digit} onClick={() => file && answer(file + digit)} disabled={!live || !file}>
                {digit}
              </button>
            ))}
          </div>
        </section>
      )}
      {run.drill !== 'name' && status}
      {start}
    </Stage>
  );
}
