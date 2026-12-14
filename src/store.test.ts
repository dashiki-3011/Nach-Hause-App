import { describe, expect, it } from 'vitest';
import { mapsAppFor, mapsUrl } from './store';

describe('maps hand-over', () => {
  it('picks Google Maps on Android and Apple Maps elsewhere', () => {
    expect(mapsAppFor('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')).toBe('google');
    expect(mapsAppFor('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1')).toBe('apple');
    expect(mapsAppFor('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15')).toBe('apple');
  });

  it('builds walking routes, preferring the address', () => {
    const home = { lat: 45.2983, lon: 6.58, address: 'Rue du Soleil 1\n73440 Val Thorens' };
    expect(mapsUrl(home, 'apple')).toBe('https://maps.apple.com/?daddr=Rue%20du%20Soleil%201%2C%2073440%20Val%20Thorens&dirflg=w');
    expect(mapsUrl(home, 'google')).toBe('https://www.google.com/maps/dir/?api=1&destination=Rue%20du%20Soleil%201%2C%2073440%20Val%20Thorens&travelmode=walking');
    expect(mapsUrl({ lat: 45.2983, lon: 6.58 }, 'google')).toBe('https://www.google.com/maps/dir/?api=1&destination=45.2983%2C6.58&travelmode=walking');
    expect(mapsUrl({}, 'apple')).toBeNull();
  });
});
