// Looks up the postal address of a position at OpenStreetMap's Nominatim
// service. This is the only place where the app sends a position to a server,
// and it only happens when the user taps "Hier ist mein Zuhause".

interface NominatimAddress {
  road?: string;
  pedestrian?: string;
  house_number?: string;
  postcode?: string;
  city?: string;
  town?: string;
  village?: string;
  hamlet?: string;
  municipality?: string;
  country?: string;
}

interface NominatimResult {
  display_name?: string;
  name?: string;
  address?: NominatimAddress;
}

/** "Rue du Soleil 12\n73440 Val Thorens\nFrankreich", or null if nothing usable came back. */
export function formatAddress(r: NominatimResult): string | null {
  const a = r.address ?? {};
  const street = [a.road ?? a.pedestrian, a.house_number].filter(Boolean).join(' ');
  const place = [a.postcode, a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality].filter(Boolean).join(' ');
  // Without a street (a square, a building on the slope) the place's own name stands in.
  const lines = [street || r.name, place, a.country].filter(Boolean);
  if (lines.length >= 2 && place) return lines.join('\n');
  return r.display_name?.trim() || (lines.length ? lines.join('\n') : null);
}

/** Returns null when offline, on timeout or when no address is known there. */
export async function lookupAddress(lat: number, lon: number): Promise<string | null> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=de&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return formatAddress((await res.json()) as NominatimResult);
  } catch {
    return null;
  }
}
