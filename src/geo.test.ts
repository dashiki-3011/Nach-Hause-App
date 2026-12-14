import { describe, expect, it } from 'vitest';
import { bearingDeg, compassPhrase, distanceM, formatDistance, relativeAngle, relativePhrase, spokenDistance } from './geo';

const valThorens = { lat: 45.2983, lon: 6.58 };

describe('geo', () => {
  it('measures distance', () => {
    // one degree of latitude is about 111.2 km
    expect(distanceM({ lat: 45, lon: 6 }, { lat: 46, lon: 6 })).toBeCloseTo(111195, -2);
    expect(distanceM(valThorens, valThorens)).toBe(0);
  });

  it('computes bearings', () => {
    expect(bearingDeg(valThorens, { lat: 45.31, lon: 6.58 })).toBeCloseTo(0, 0);
    expect(bearingDeg(valThorens, { lat: 45.2983, lon: 6.6 })).toBeCloseTo(90, 0);
    expect(bearingDeg(valThorens, { lat: 45.28, lon: 6.58 })).toBeCloseTo(180, 0);
    expect(bearingDeg(valThorens, { lat: 45.2983, lon: 6.56 })).toBeCloseTo(270, 0);
  });

  it('computes the relative angle across north', () => {
    expect(relativeAngle(10, 350)).toBe(20);
    expect(relativeAngle(350, 10)).toBe(-20);
    expect(relativeAngle(90, 0)).toBe(90);
    expect(relativeAngle(0, 180)).toBe(-180);
  });

  it('phrases directions', () => {
    expect(relativePhrase(0)).toBe('vor dir');
    expect(relativePhrase(45)).toBe('rechts vor dir');
    expect(relativePhrase(-90)).toBe('links von dir');
    expect(relativePhrase(135)).toBe('rechts hinter dir');
    expect(relativePhrase(-175)).toBe('hinter dir');
    expect(compassPhrase(44)).toBe('im Nordosten');
    expect(compassPhrase(350)).toBe('im Norden');
  });

  it('formats distances', () => {
    expect(formatDistance(42.4)).toBe('42 m');
    expect(formatDistance(384)).toBe('380 m');
    expect(formatDistance(1234)).toBe('1,2 km');
    expect(spokenDistance(312)).toBe('300 Meter');
    expect(spokenDistance(48)).toBe('50 Meter');
    expect(spokenDistance(1240)).toBe('1,2 Kilometer');
    expect(spokenDistance(2010)).toBe('2 Kilometer');
  });
});
