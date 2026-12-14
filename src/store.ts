export interface Home {
  lat?: number;
  lon?: number;
  accuracy?: number;
  savedAt?: string;
  address?: string;
}

export interface Settings {
  home: Home;
  muted: boolean;
  view: 'arrow' | 'map';
  /** The guided permission screen has been completed once. */
  setupDone: boolean;
  /** Which way is preselected for routes over pistes and lifts. */
  routeMode: 'short' | 'easy';
}

const KEY = 'nach-hause.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<Settings>;
      return { home: s.home ?? {}, muted: s.muted === true, view: s.view === 'map' ? 'map' : 'arrow', setupDone: s.setupDone === true, routeMode: s.routeMode === 'easy' ? 'easy' : 'short' };
    }
  } catch {
    // unreadable storage: start fresh
  }
  return defaultSettings();
}

/** The state of a freshly installed app. */
export function defaultSettings(): Settings {
  return { home: {}, muted: false, view: 'arrow', setupDone: false, routeMode: 'short' };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // storage full or blocked: settings last only for this session
  }
}

export function hasCoords(h: Home): h is Home & { lat: number; lon: number } {
  return typeof h.lat === 'number' && typeof h.lon === 'number';
}

export function hasHome(h: Home): boolean {
  return hasCoords(h) || !!h.address?.trim();
}

export type MapsApp = 'apple' | 'google';

/** Android phones get Google Maps, everything else Apple Maps. */
export function mapsAppFor(userAgent: string): MapsApp {
  return /android/i.test(userAgent) ? 'google' : 'apple';
}

/** Walking route in the phone's maps app. The address is preferred: bare coordinates resolve unreliably in Apple Maps. */
export function mapsUrl(h: Home, app: MapsApp): string | null {
  const address = h.address?.trim().replace(/\s*\n\s*/g, ', ');
  const dest = address || (hasCoords(h) ? `${h.lat},${h.lon}` : null);
  if (!dest) return null;
  return app === 'google'
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=walking`
    : `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=w`;
}
