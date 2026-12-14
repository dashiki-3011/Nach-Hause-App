import { describe, expect, it } from 'vitest';
import { formatAddress } from './geocode';

describe('formatAddress', () => {
  it('builds street, place and country lines', () => {
    expect(
      formatAddress({ address: { road: 'Rue du Soleil', house_number: '12', postcode: '73440', village: 'Val Thorens', country: 'Frankreich' } }),
    ).toBe('Rue du Soleil 12\n73440 Val Thorens\nFrankreich');
  });

  it('works without a house number', () => {
    expect(formatAddress({ address: { road: 'Grande Rue', postcode: '73440', town: 'Les Belleville' } })).toBe('Grande Rue\n73440 Les Belleville');
  });

  it('uses the name of the place when there is no street', () => {
    expect(formatAddress({ name: 'Sport 2000', display_name: 'Sport 2000, Val Thorens, …', address: { postcode: '73440', village: 'Val Thorens', country: 'Frankreich' } })).toBe(
      'Sport 2000\n73440 Val Thorens\nFrankreich',
    );
  });

  it('falls back to the display name when there is no street', () => {
    expect(formatAddress({ display_name: 'Cime Caron, Savoie, Frankreich', address: { country: 'Frankreich' } })).toBe('Cime Caron, Savoie, Frankreich');
  });

  it('returns null for an empty answer', () => {
    expect(formatAddress({})).toBeNull();
  });
});
