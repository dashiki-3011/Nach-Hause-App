// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('window', { addEventListener: () => {} });
const { installHelp, platformFor } = await import('./install');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15';

describe('install', () => {
  it('recognises the platform', () => {
    expect(platformFor(IPHONE)).toBe('ios');
    expect(platformFor(ANDROID)).toBe('android');
    expect(platformFor(MAC, 0)).toBe('other');
    expect(platformFor(MAC, 5)).toBe('ios'); // iPad pretending to be a Mac
  });

  it('explains the right steps per platform', () => {
    expect(installHelp('ios', IPHONE)).toContain('Zum Home-Bildschirm');
    expect(installHelp('ios', IPHONE)).toContain('Teilen-Symbol');
    expect(installHelp('android', ANDROID)).toContain('drei Punkte');
    expect(installHelp('other', MAC)).toContain('Telefon');
  });
});
