// Adding the app to the home screen. Android browsers based on Chrome offer a
// real install dialog that a button can open. iOS has no such thing: there the
// user must go through the share menu, so the button can only explain how.

export type Platform = 'ios' | 'android' | 'other';

export function platformFor(userAgent: string, maxTouchPoints = 0): Platform {
  if (/android/i.test(userAgent)) return 'android';
  // iPadOS reports itself as a Mac; the touch screen gives it away.
  if (/iphone|ipad|ipod/i.test(userAgent) || (/macintosh/i.test(userAgent) && maxTouchPoints > 1)) return 'ios';
  return 'other';
}

/** What the install button can do right now. */
export type InstallState = 'installed' | 'prompt' | 'manual';

export function installHelp(platform: Platform, userAgent: string): string {
  if (platform === 'ios') {
    const safari = !/crios|fxios|edgios/i.test(userAgent);
    return `Auf dem iPhone geht das nur über das Teilen-Menü:
1. Unten ${safari ? 'in der Leiste' : 'oder oben'} auf das Teilen-Symbol tippen (Quadrat mit Pfeil nach oben).
2. Nach unten wischen und „Zum Home-Bildschirm" wählen.
3. Oben rechts auf „Hinzufügen" tippen.
Danach die App über das neue Symbol auf dem Home-Bildschirm öffnen.`;
  }
  if (platform === 'android') {
    return `So geht es über das Browser-Menü:
1. Oben rechts auf die drei Punkte tippen.
2. „App installieren" oder „Zum Startbildschirm hinzufügen" wählen.
3. Mit „Installieren" bestätigen.`;
  }
  return 'Im Menü des Browsers „App installieren" oder „Zum Startbildschirm hinzufügen" wählen. Am besten auf dem Telefon öffnen.';
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
let justInstalled = false;
let onChange: () => void = () => {};

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // keep it for our own button instead of the browser's banner
  deferred = e as BeforeInstallPromptEvent;
  onChange();
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  justInstalled = true;
  onChange();
});

/** Calls back whenever the install state changes. */
export function watchInstall(cb: () => void): void {
  onChange = cb;
}

export function installState(): InstallState {
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone || justInstalled) return 'installed';
  return deferred ? 'prompt' : 'manual';
}

/** Opens the browser's install dialog. Returns true if the user accepted. Only valid in state 'prompt'. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const event = deferred;
  deferred = null;
  await event.prompt();
  const { outcome } = await event.userChoice;
  onChange();
  return outcome === 'accepted';
}
