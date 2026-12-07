// Speaking a square's name aloud, where the browser has a voice. Whether it
// is wanted is a setting of the device.

export const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** Says a square such as e4 as its letter and its number, cutting off whatever was still being said. */
export function speakSquare(name: string): void {
  if (!canSpeak()) return;
  const said = new SpeechSynthesisUtterance(`${name[0]!.toUpperCase()} ${name[1]!}`);
  said.lang = 'en';
  said.rate = 1.1;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(said);
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}
