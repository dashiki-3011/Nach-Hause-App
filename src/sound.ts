// Start sound and German speech output. Both only work on iOS when first
// triggered inside a tap handler, so `unlock` must be called from one.

const synth: SpeechSynthesis | null = 'speechSynthesis' in window ? window.speechSynthesis : null;
let voice: SpeechSynthesisVoice | null = null;

function pickVoice(): void {
  const voices = synth?.getVoices() ?? [];
  voice =
    voices.find((v) => v.lang.replace('_', '-') === 'de-DE' && v.localService) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('de')) ??
    null;
}
pickVoice();
synth?.addEventListener?.('voiceschanged', pickVoice);

const startSound = new Audio(`${import.meta.env.BASE_URL}sounds/start.wav`);
startSound.preload = 'auto';

export const speechAvailable = synth !== null;

/** Call inside a tap handler: plays the start sound and unlocks speech for later announcements. */
export function unlock(muted: boolean): void {
  if (synth) {
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    synth.speak(silent);
  }
  if (!muted) {
    startSound.currentTime = 0;
    void startSound.play().catch(() => {});
  }
}

export function say(text: string): void {
  if (!synth) return;
  if (synth.speaking || synth.pending) synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  if (voice) u.voice = voice;
  u.rate = 0.95;
  synth.speak(u);
}

export function silence(): void {
  synth?.cancel();
  startSound.pause();
}
