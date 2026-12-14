export interface LatLon {
  lat: number;
  lon: number;
}

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres (haversine). */
export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, 0 = north, clockwise, 0..360. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Angle of the target relative to where the phone points: -180..180, positive = right. */
export function relativeAngle(bearing: number, heading: number): number {
  return ((((bearing - heading) % 360) + 540) % 360) - 180;
}

/** "vor dir", "rechts von dir", ... for a relative angle. */
export function relativePhrase(rel: number): string {
  const a = Math.abs(rel);
  const side = rel > 0 ? 'rechts' : 'links';
  if (a <= 30) return 'vor dir';
  if (a <= 60) return `${side} vor dir`;
  if (a <= 120) return `${side} von dir`;
  if (a <= 150) return `${side} hinter dir`;
  return 'hinter dir';
}

const COMPASS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];

/** "im Nordosten" for an absolute bearing; used when the phone's heading is unknown. */
export function compassPhrase(bearing: number): string {
  return `im ${COMPASS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8]}`;
}

function roundedMetres(m: number): number {
  if (m < 200) return Math.max(10, Math.round(m / 10) * 10);
  return Math.round(m / 50) * 50;
}

/** Display text: "380 m" or "1,2 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m < 100 ? m : m / 10) * (m < 100 ? 1 : 10)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Spoken text: "300 Meter" or "1,2 Kilometer". */
export function spokenDistance(m: number): string {
  const r = roundedMetres(m);
  if (r < 1000) return `${r} Meter`;
  const km = (m / 1000).toFixed(1).replace('.', ',').replace(/,0$/, '');
  return `${km} Kilometer`;
}
