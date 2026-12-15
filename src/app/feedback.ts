// The signal that a drill is over: a short sound and a vibration. Both are a
// setting of the device. A drill that ends because its time ran out ends
// while the eyes are on the board, so the end has to be heard or felt.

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

/** Two rising tones, a quarter of a second in all. */
function chime(): void {
  const audio = context;
  if (!audio || audio.state !== 'running') return;
  const tone = (frequency: number, at: number) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.13);
  };
  tone(880, audio.currentTime);
  tone(1320, audio.currentTime + 0.13);
}

/**
 * A vibration. Browsers on Android have one to ask for. Safari on the iPhone has none: there the one thing a
 * page can do is toggle a switch control, which the phone answers with a tap of its own. The switch is made,
 * pressed and removed here, out of view.
 */
function buzz(): void {
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate([60, 50, 60]);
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

/** Says that a drill is over, if the device's settings ask for it. */
export function drillDone(): void {
  if (!deviceSettings().signals) return;
  chime();
  buzz();
}
