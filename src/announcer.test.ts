import { describe, expect, it } from 'vitest';
import { Announcer, nextBoundaryBelow } from './announcer';

describe('nextBoundaryBelow', () => {
  it('steps by 250 m above 500 m and by 100 m below', () => {
    expect(nextBoundaryBelow(1100)).toBe(1000);
    expect(nextBoundaryBelow(1000)).toBe(750);
    expect(nextBoundaryBelow(620)).toBe(500);
    expect(nextBoundaryBelow(500)).toBe(400);
    expect(nextBoundaryBelow(430)).toBe(400);
    expect(nextBoundaryBelow(400)).toBe(300);
    expect(nextBoundaryBelow(80)).toBe(0);
  });
});

describe('Announcer', () => {
  it('speaks at the start', () => {
    const a = new Announcer();
    expect(a.update(0, 430, 0, 90)).toBe('Dein Ziel liegt rechts von dir, 450 Meter.');
  });

  it('uses compass words when the heading is unknown', () => {
    const a = new Announcer();
    expect(a.update(0, 300, 225, null)).toBe('Dein Ziel liegt im Südwesten, 300 Meter.');
  });

  it('speaks at distance steps, at most every 10 seconds', () => {
    const a = new Announcer();
    a.update(0, 430, 0, 0);
    expect(a.update(5_000, 399, 0, 0)).toBeNull(); // too soon
    expect(a.update(11_000, 399, 0, 0)).toBe('Dein Ziel liegt vor dir, 400 Meter.');
    expect(a.update(30_000, 350, 0, 0)).toBeNull(); // no boundary crossed
    expect(a.update(40_000, 298, 0, 0)).toBe('Dein Ziel liegt vor dir, 300 Meter.');
  });

  it('does not repeat when the position jitters around a boundary', () => {
    const a = new Announcer();
    a.update(0, 430, 0, 0);
    a.update(11_000, 399, 0, 0);
    expect(a.update(22_000, 403, 0, 0)).toBeNull();
    expect(a.update(33_000, 398, 0, 0)).toBeNull();
  });

  it('speaks once when off course and again only after being back on course', () => {
    const a = new Announcer();
    a.update(0, 430, 0, 0);
    expect(a.update(11_000, 425, 0, 80)).toBe('Dein Ziel liegt rechts von dir, 450 Meter.');
    expect(a.update(22_000, 420, 0, 85)).toBeNull();
    expect(a.update(33_000, 415, 0, 5)).toBeNull();
    expect(a.update(44_000, 410, 0, -70)).toBe('Dein Ziel liegt links von dir, 400 Meter.');
  });

  it('warns when moving away', () => {
    const a = new Announcer();
    a.update(0, 300, 0, 0);
    expect(a.update(20_000, 405, 0, 180)).toBe('Du entfernst dich. Dein Ziel liegt hinter dir, 400 Meter.');
  });

  it('announces arrival once, ignoring the gap', () => {
    const a = new Announcer();
    a.update(0, 60, 0, 0);
    expect(a.update(2_000, 25, 0, 0)).toBe('Du bist angekommen.');
    expect(a.update(20_000, 20, 0, 0)).toBeNull();
    expect(a.update(40_000, 40, 0, 0)).toBeNull();
  });
});
