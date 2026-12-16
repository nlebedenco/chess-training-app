// The signals: a beep and a vibration when a position is solved, two when a
// drill is complete, three when the routine is. Both are a setting of the
// device. A drill that ends because its time ran out ends while the eyes are
// on the board, so the end has to be heard or felt.

import { addBeeps } from './beeps.ts';
import type { Signal } from './beeps.ts';
import { deviceSettings } from './store/connection.ts';

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

let context: AudioContext | undefined;

/** A browser lets a page make sound only once it was touched or a key was pressed: the first of either wakes the audio. */
function wake(): void {
  try {
    const Make = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
    if (!Make) return;
    context ??= new Make();
    if (context.state === 'suspended') void context.resume();
  } catch {
    // No sound on this device.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', wake, { passive: true });
  window.addEventListener('keydown', wake);
}

/** One short tone, so many milliseconds from now. */
function beep(wait: number): void {
  const audio = context;
  if (!audio || audio.state !== 'running') return;
  const at = audio.currentTime + wait / 1000;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = 988;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.25, at + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(at);
  oscillator.stop(at + 0.13);
}

/**
 * One vibration. Browsers on Android have one to ask for. Safari on the iPhone has none: there the one thing a
 * page can do is toggle a switch control, which the phone answers with a tap of its own. The switch is made,
 * pressed and removed here, out of view.
 */
function buzz(): void {
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(60);
      return;
    }
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.head.appendChild(label);
    label.click();
    document.head.removeChild(label);
  } catch {
    // No vibration on this device.
  }
}

let heard: Signal | undefined;

/** So many beeps, each with a vibration, if the device's settings ask for them. */
function signal(count: number): void {
  if (!deviceSettings().signals) return;
  const { signal: now, waits } = addBeeps(heard, count, performance.now());
  heard = now;
  for (const wait of waits) {
    beep(wait);
    // The first one at once: a phone may refuse a vibration that does not follow a tap directly.
    if (wait <= 0) buzz();
    else window.setTimeout(buzz, wait);
  }
}

/** Says that a position is solved. */
export const positionSolved = (): void => signal(1);
/** Says that a drill is complete. */
export const drillDone = (): void => signal(2);
/** Says that the whole routine is complete. */
export const routineDone = (): void => signal(3);
