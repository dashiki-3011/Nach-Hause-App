import data from './data/valthorens.json';
import { distanceM, type LatLon } from './geo';

export interface Lift extends LatLon {
  id: number;
  name: string;
  type: string;
}

type Pair = [number, number];

/** Lifts offered as destinations. Magic carpets stay on the map but are no way back. */
export const lifts: Lift[] = data.lifts
  .filter((l) => l.t !== 'Förderband')
  .map((l) => ({ id: l.id, name: l.n ?? `${l.t} ohne Namen`, type: l.t, lat: (l.e as Pair)[0], lon: (l.e as Pair)[1] }));

export function liftsByDistance(from: LatLon): { lift: Lift; distance: number }[] {
  return lifts.map((lift) => ({ lift, distance: distanceM(from, lift) })).sort((a, b) => a.distance - b.distance);
}

export const pisteLines = data.pistes.map((p) => ({ difficulty: p.d, line: p.c as Pair[] }));
export const liftLines = data.lifts.map((l) => ({ id: l.id, line: l.c as Pair[] }));
