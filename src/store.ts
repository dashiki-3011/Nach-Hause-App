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
}

const KEY = 'nach-hause.v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<Settings>;
      return { home: s.home ?? {}, muted: s.muted === true, view: s.view === 'map' ? 'map' : 'arrow', setupDone: s.setupDone === true };
    }
  } catch {
    // unreadable storage: start fresh
  }
  return { home: {}, muted: false, view: 'arrow', setupDone: false };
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

/** Apple Maps walking route. The address is preferred: bare coordinates resolve unreliably. */
export function appleMapsUrl(h: Home): string | null {
  const address = h.address?.trim().replace(/\s*\n\s*/g, ', ');
  const dest = address || (hasCoords(h) ? `${h.lat},${h.lon}` : null);
  return dest ? `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=w` : null;
}
