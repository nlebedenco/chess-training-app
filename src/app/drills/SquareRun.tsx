// Vision level 1: one timed run of Find square, Name square or Square colors.
// The answers are handed over together when the run is over, so a run that
// was broken off leaves nothing behind. The time never cuts a square off: the
// one on screen when it runs out is still answered, and the run ends with it.

import { makeSquare, parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RUN_NAMES, isLight, pickSquare, runKey } from '../../core/drills/squares.ts';
import type { VisionRun } from '../../core/drills/squares.ts';
import type { VisionFields } from '../../core/training/training.ts';
import { Board, EMPTY_BOARD } from '../Board.tsx';
import type { Key } from '../Board.tsx';
import { Stage, clockText, useKeys, useTick } from './shared.tsx';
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
  head?: ReactNode;
  /** Told each answer as it is given; Practice keeps its own count this way. */
  onAnswer?: (answer: VisionFields) => void;
  onDone: (answers: VisionFields[]) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'];
/** How long a tapped square stays marked. */
const TAPPED_MS = 500;
/** How long a square that was named by mistake stays marked. */
const MISSED_MS = 3000;

export function SquareRun({ run, seconds, number, gate, weights, random, head, onAnswer, onDone }: SquareRunProps) {
  // What is asked is kept where a tap finds it at once, whether or not the screen was drawn again since the last one.
  const question = useRef<number | undefined>(undefined);
  question.current ??= pickSquare(random, undefined, gate ? undefined : weights);
  const [asked, setAsked] = useState(question.current);
  const [file, setFile] = useState<string>();
  /** What the last wrong answer was, in words. */
  const [note, setNote] = useState<string>();
  /** Squares marked for a moment after an answer. */
  const [flash, setFlash] = useState<{ marks: Map<Key, string>; ms: number }>();
  // Name square: a wrong name is a miss, and the right one is wanted before the next square comes.
  const correcting = useRef(false);
  const { settings, changeSettings } = useStore();
  const voice = settings.voice && canSpeak();
  const started = useRef(performance.now());
  const shown = useRef(performance.now());
  const answers = useRef<VisionFields[]>([]);
  const over = useRef(false);
  useTick(200, seconds !== undefined);

  const left = seconds === undefined ? Infinity : seconds - (performance.now() - started.current) / 1000;
  const timeIsUp = () => seconds !== undefined && performance.now() - started.current >= seconds * 1000;

  // A mark fades by itself.
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash((now) => (now === flash ? undefined : now)), flash.ms);
    return () => window.clearTimeout(timer);
  }, [flash]);

  // Find square can say the name as well as show it.
  const speaks = run.drill === 'find' && voice;
  useEffect(() => {
    if (speaks) speakSquare(makeSquare(asked));
    else stopSpeaking();
  }, [speaks, asked]);
  useEffect(() => stopSpeaking, []);

  /** Goes on to the next square, or ends the run if its time ran out while this one was open. */
  const advance = (square: number) => {
    correcting.current = false;
    setFile(undefined);
    if (timeIsUp()) {
      over.current = true;
      onDone(answers.current);
      return;
    }
    question.current = pickSquare(random, square, gate ? undefined : weights);
    setAsked(question.current);
    shown.current = performance.now();
  };

  const answer = (given: string) => {
    if (over.current) return;
    const square = question.current!;
    const name = makeSquare(square);
    if (correcting.current) {
      // The miss is counted already: only the right name moves on.
      if (given === name) {
        setNote(undefined);
        setFlash(undefined);
        advance(square);
      } else {
        setNote(`This is ${name} not ${given}`);
        setFlash({ marks: new Map([[given as Key, 'missed']]), ms: MISSED_MS });
        setFile(undefined);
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
    if (run.drill === 'name' && !ok) {
      correcting.current = true;
      setNote(`This is ${name} not ${given}`);
      setFlash({ marks: new Map([[given as Key, 'missed']]), ms: MISSED_MS });
      setFile(undefined);
      return;
    }
    if (run.drill === 'find') {
      // Every tap shows where it landed: green when right, red beside the square that was asked when not.
      const marks = new Map<Key, string>([[name, 'right']]);
      if (!ok) marks.set(given as Key, 'wrong');
      setFlash({ marks, ms: TAPPED_MS });
    }
    setNote(ok ? undefined : run.drill === 'find' ? `${name} was asked, ${given} tapped` : `${name} is ${right}, not ${given}`);
    advance(square);
  };

  const key = (pressed: string) => {
    const letter = pressed.toLowerCase();
    if (run.drill === 'colors') {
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
  const marks = new Map(flash?.marks ?? []);
  if (run.drill === 'name') marks.set(name, 'asked');

  const status = (
    <section className="panel">
      <h2>{RUN_NAMES[runKey(run)]}</h2>
      {seconds !== undefined && (left > 0 ? <p className="clock digits">{clockText(left)}</p> : <p className="prompt">Time is up: this one is the last.</p>)}
      {gate && <p className="muted small">Counts toward the gate.</p>}
      {note && <p className="verdict-wrong">{note}</p>}
      {run.drill === 'find' && canSpeak() && (
        <label className="check">
          <input
            type="checkbox"
            checked={voice}
            onChange={(event) => changeSettings({ ...settings, voice: event.target.checked })}
          />
          <span>Say the square aloud</span>
        </label>
      )}
    </section>
  );

  if (run.drill === 'colors') {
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
    <Stage
      board={
        <Board
          fen={EMPTY_BOARD}
          orientation={side}
          coordinates={false}
          marks={marks}
          onSelect={run.drill === 'find' ? (square) => parseSquare(square) !== undefined && answer(square) : undefined}
        />
      }
      head={head}
      prompt={run.drill === 'find' ? <p className="asked">{name}</p> : undefined}
    >
      {run.drill === 'name' && (
        <section className="panel">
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
        </section>
      )}
      {status}
    </Stage>
  );
}
