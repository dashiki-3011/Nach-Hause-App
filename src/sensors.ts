// Compass access. iOS delivers `webkitCompassHeading` after a permission
// request that must come from a tap; Android delivers absolute alpha.

export type CompassPermission = 'granted' | 'denied' | 'unsupported';

export interface CompassReading {
  /** Degrees clockwise from north that the top of the phone points to. */
  heading: number;
  /** Accuracy in degrees, or null when the platform does not report it. */
  accuracy: number | null;
}

interface IOSOrientationEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

/** Must be called synchronously inside a tap handler. */
export async function requestCompass(): Promise<CompassPermission> {
  if (typeof DeviceOrientationEvent === 'undefined') return 'unsupported';
  const ctor = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  if (typeof ctor.requestPermission !== 'function') return 'granted';
  try {
    return (await ctor.requestPermission()) === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Subscribes to compass readings; returns a function that unsubscribes. */
export function watchCompass(cb: (r: CompassReading) => void): () => void {
  let sawAbsolute = false;
  const handler = (ev: Event) => {
    const e = ev as IOSOrientationEvent;
    if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
      const acc = e.webkitCompassAccuracy;
      // iOS reports a negative accuracy while the compass is uncalibrated: unusable.
      if (typeof acc === 'number' && acc < 0) return;
      cb({ heading: e.webkitCompassHeading, accuracy: typeof acc === 'number' ? acc : null });
      return;
    }
    if (e.type === 'deviceorientationabsolute') sawAbsolute = true;
    else if (sawAbsolute || !e.absolute) return;
    if (typeof e.alpha === 'number') cb({ heading: (360 - e.alpha) % 360, accuracy: null });
  };
  window.addEventListener('deviceorientation', handler);
  window.addEventListener('deviceorientationabsolute', handler);
  return () => {
    window.removeEventListener('deviceorientation', handler);
    window.removeEventListener('deviceorientationabsolute', handler);
  };
}
