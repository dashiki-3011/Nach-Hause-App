import { describe, expect, it } from 'vitest';
import { lifts, liftsByDistance, matchesLift } from './lifts';

describe('lifts', () => {
  it('offers named lifts without magic carpets', () => {
    expect(lifts.length).toBeGreaterThan(30);
    expect(lifts.every((l) => l.type !== 'Förderband')).toBe(true);
    expect(lifts.some((l) => l.name === 'Funitel Péclet')).toBe(true);
  });

  it('sorts by distance from the village centre', () => {
    const sorted = liftsByDistance({ lat: 45.2975, lon: 6.58 });
    expect(sorted[0].distance).toBeLessThan(500);
    expect(sorted[0].distance).toBeLessThanOrEqual(sorted[1].distance);
  });

  it('filters by name or type, ignoring accents and case', () => {
    const names = (q: string) => lifts.filter((l) => matchesLift(l, q)).map((l) => l.name);
    expect(names('peclet')).toEqual(['Funitel Péclet']);
    expect(names('PÉC')).toEqual(['Funitel Péclet']);
    expect(names('3 vall')).toEqual(expect.arrayContaining(['3 Vallées', 'Funitel 3 Vallées']));
    expect(names('sessel').length).toBeGreaterThan(10);
    expect(names('').length).toBe(lifts.length);
    expect(names('xyz')).toEqual([]);
  });

  it('uses the valley station: Cime Caron starts below 2400 m, south of the village', () => {
    const caron = lifts.find((l) => l.name === 'Cime Caron')!;
    expect(caron.lat).toBeCloseTo(45.2806, 3);
    expect(caron.lon).toBeCloseTo(6.5626, 3);
  });
});
