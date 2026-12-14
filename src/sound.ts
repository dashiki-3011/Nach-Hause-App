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

/** Silence between the start sound and the first announcement. */
const PAUSE_AFTER_SOUND_MS = 800;
let quietUntil = 0;
let pending: number | null = null;

/** Call inside a tap handler: unlocks speech for later announcements and, if wanted, plays the start sound. */
export function unlock(playStartSound: boolean): void {
  if (synth) {
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    synth.speak(silent);
  }
  quietUntil = 0;
  if (playStartSound) {
    const length = Number.isFinite(startSound.duration) ? startSound.duration : 2.5;
    quietUntil = Date.now() + length * 1000 + PAUSE_AFTER_SOUND_MS;
    startSound.currentTime = 0;
    void startSound.play().catch(() => (quietUntil = 0));
  }
}

/** Speaks now, or right after the start sound and its pause. A newer sentence replaces a waiting one. */
export function say(text: string): void {
  if (!synth) return;
  if (pending !== null) clearTimeout(pending);
  pending = null;
  const wait = quietUntil - Date.now();
  if (wait > 0) {
    pending = window.setTimeout(() => {
      pending = null;
      say(text);
    }, wait);
    return;
  }
  if (synth.speaking || synth.pending) synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  if (voice) u.voice = voice;
  u.rate = 0.95;
  synth.speak(u);
}

export function silence(): void {
  if (pending !== null) clearTimeout(pending);
  pending = null;
  quietUntil = 0;
  synth?.cancel();
  startSound.pause();
}
