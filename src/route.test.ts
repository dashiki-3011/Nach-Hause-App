import { describe, expect, it } from 'vitest';
import data from './data/valthorens.json';
import { routeSentence, routeToLift } from './route';

const village = { lat: 45.2979, lon: 6.5801 };
const lift = (name: string) => data.lifts.find((l) => l.n === name)!;
const bottom = (name: string) => ({ lat: (lift(name).e as number[])[0], lon: (lift(name).e as number[])[1] });

describe('routeToLift', () => {
  it('reaches Cime Caron from the village via the Caron gondola', () => {
    const r = routeToLift(village, lift('Cime Caron').id)!;
    expect(r.lifts).toEqual(['Gondel Caron']);
    expect(r.steps[r.steps.length - 1]).toEqual({ kind: 'lift', label: 'Gondel Caron', colour: undefined });
    expect(r.line.length).toBeGreaterThan(10);
  });

  it('splits the path into drawable segments that cover the whole line', () => {
    const r = routeToLift(village, lift('Cime Caron').id)!;
    expect(r.segments.filter((s) => s.kind === 'lift').length).toBe(1);
    expect(r.segments.some((s) => s.kind === 'piste' && s.difficulty === 'easy')).toBe(true);
    expect(r.segments[0].line[0]).toEqual(r.line[0]);
    const last = r.segments[r.segments.length - 1].line;
    expect(last[last.length - 1]).toEqual(r.line[r.line.length - 1]);
    for (let i = 1; i < r.segments.length; i++) {
      const before = r.segments[i - 1].line;
      expect(r.segments[i].line[0]).toEqual(before[before.length - 1]);
    }
  });

  it('needs no lift to ski down from the Moraine valley station to Pionniers', () => {
    const r = routeToLift(bottom('Moraine'), lift('Pionniers').id)!;
    expect(r.lifts).toEqual([]);
    expect(r.steps.every((s) => s.kind === 'piste')).toBe(true);
  });

  it('returns an empty route when already at the station', () => {
    const r = routeToLift(bottom('Pionniers'), lift('Pionniers').id)!;
    expect(r.steps).toEqual([]);
  });

  it('takes the shortest way even over a black piste: Rosaël via Cime Caron', () => {
    const r = routeToLift(village, lift('Rosaël').id)!;
    expect(r.lifts).toEqual(['Gondel Caron', 'Seilbahn Cime Caron']);
    expect(r.steps.some((s) => s.colour === 'schwarz')).toBe(true);
  });

  it('returns null far away from any piste', () => {
    expect(routeToLift({ lat: 48.137, lon: 11.575 }, lift('Pionniers').id)).toBeNull();
  });

  it('connects almost every pair of lifts', () => {
    const lifts = data.lifts.filter((l) => l.t !== 'Förderband');
    let found = 0;
    let total = 0;
    for (const a of lifts) {
      for (const b of lifts) {
        if (a === b) continue;
        total++;
        if (routeToLift({ lat: (a.e as number[])[0], lon: (a.e as number[])[1] }, b.id)) found++;
      }
    }
    expect(found / total).toBeGreaterThan(0.95);
  });
});

describe('routeSentence', () => {
  it('names the lifts in order', () => {
    expect(routeSentence({ steps: [], segments: [], line: [], lifts: [] })).toBe('Du kommst ohne weiteren Lift dorthin.');
    expect(routeSentence({ steps: [], segments: [], line: [], lifts: ['Gondel Caron'] })).toBe('Der Weg führt über einen Lift: Gondel Caron.');
    expect(routeSentence({ steps: [], segments: [], line: [], lifts: ['Gondel Cairn', 'Sessellift Plein Sud'] })).toBe(
      'Der Weg führt über 2 Lifte: Gondel Cairn, dann Sessellift Plein Sud.',
    );
  });
});
