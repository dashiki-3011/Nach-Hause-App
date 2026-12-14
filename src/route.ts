// Route finding over pistes and lifts. Pistes are followed downhill (flat
// connections both ways), lifts from the valley to the top station, and short
// walking links join stations and pistes that lie close together.
//
// The result is a suggestion computed from OpenStreetMap data. It knows
// nothing about closed pistes or lifts.
import data from './data/valthorens.json';
import { distanceM, type LatLon } from './geo';

type Pair = [number, number];
type Kind = 'piste' | 'lift' | 'walk';

interface Edge {
  to: number;
  cost: number;
  metres: number;
  kind: Kind;
  /** Index into data.pistes or data.lifts; -1 for walking links. */
  ref: number;
}

export interface RouteStep {
  kind: 'piste' | 'lift';
  /** "Sessellift Cascades" or "Piste Plein Sud". */
  label: string;
  /** Piste colour as on the piste map: grün, blau, rot, schwarz. */
  colour?: string;
}

/** One stretch of the route for drawing: a piste in its difficulty, a lift, or a short walk. */
export interface RouteSegment {
  kind: Kind;
  /** Piste difficulty as in the data: novice, easy, intermediate, advanced, unknown. */
  difficulty?: string;
  line: Pair[];
}

export interface Route {
  steps: RouteStep[];
  /** The path split into pistes, lifts and walks, for drawing. */
  segments: RouteSegment[];
  /** Names of the lifts to take, in order. */
  lifts: string[];
  /** The path as coordinates, for drawing. */
  line: Pair[];
}

const COLOUR: Record<string, string> = { novice: 'grün', easy: 'blau', intermediate: 'rot', advanced: 'schwarz' };
// The route is the shortest one by distance: every piste counts the same,
// whatever its difficulty, so red and black pistes are used when they are shorter.
const EFFORT: Record<string, number> = { novice: 1, easy: 1, intermediate: 1, advanced: 1, unknown: 1 };
const WALK_EFFORT = 3;
// A lift counts with its full length plus a little for getting on and off.
const LIFT_BASE_COST = 100;
const LINK_STATION_M = 120;
const LINK_PISTE_M = 40;
const START_RADIUS_M = [200, 600];
const CELL = 0.002;

interface Graph {
  nodes: Pair[];
  edges: Edge[][];
  pisteNodes: { node: number; piste: number }[];
  liftBottom: Map<number, number>;
  near: (p: Pair, radius: number) => { node: number; piste: number; d: number }[];
}

let graph: Graph | null = null;

const ll = (p: Pair): LatLon => ({ lat: p[0], lon: p[1] });
const dist = (a: Pair, b: Pair) => distanceM(ll(a), ll(b));

function build(): Graph {
  const nodes: Pair[] = [];
  const edges: Edge[][] = [];
  const byKey = new Map<string, number>();
  const pisteNodes: Graph['pisteNodes'] = [];
  const grid = new Map<string, { node: number; piste: number }[]>();

  const addNode = (p: Pair, key?: string): number => {
    const k = key ?? `${p[0]},${p[1]}`;
    let i = byKey.get(k);
    if (i === undefined) {
      i = nodes.length;
      nodes.push(p);
      edges.push([]);
      byKey.set(k, i);
    }
    return i;
  };
  const link = (from: number, to: number, kind: Kind, ref: number, metres: number, cost: number) => {
    if (from !== to) edges[from].push({ to, cost, metres, kind, ref });
  };

  // Pistes: shared OSM nodes have identical coordinates and merge into one graph node.
  data.pistes.forEach((p, pi) => {
    const c = p.c as Pair[];
    const effort = EFFORT[p.d] ?? EFFORT.unknown;
    const flat = 'f' in p && p.f === 1;
    let prev = -1;
    c.forEach((pt, i) => {
      const n = addNode(pt);
      const entry = { node: n, piste: pi };
      pisteNodes.push(entry);
      const cell = `${Math.floor(pt[0] / CELL)},${Math.floor(pt[1] / CELL)}`;
      (grid.get(cell) ?? grid.set(cell, []).get(cell)!).push(entry);
      if (i > 0) {
        const m = dist(c[i - 1], pt);
        link(prev, n, 'piste', pi, m, m * effort);
        if (flat) link(n, prev, 'piste', pi, m, m * effort * 1.5);
      }
      prev = n;
    });
  });

  /** Nearest vertex of every piste within `radius` metres of p. */
  const near: Graph['near'] = (p, radius) => {
    const best = new Map<number, { node: number; piste: number; d: number }>();
    const reach = Math.ceil(radius / 150);
    const cx = Math.floor(p[0] / CELL);
    const cy = Math.floor(p[1] / CELL);
    for (let x = cx - reach; x <= cx + reach; x++) {
      for (let y = cy - reach; y <= cy + reach; y++) {
        for (const e of grid.get(`${x},${y}`) ?? []) {
          const d = dist(p, nodes[e.node]);
          if (d <= radius && d < (best.get(e.piste)?.d ?? Infinity)) best.set(e.piste, { ...e, d });
        }
      }
    }
    return [...best.values()];
  };

  // Lifts: one edge from the valley station up. Magic carpets are left out.
  const liftBottom = new Map<number, number>();
  const stations: { li: number; bottom: number; top: number }[] = [];
  data.lifts.forEach((l, li) => {
    if (l.t === 'Förderband') return;
    const c = l.c as Pair[];
    const e = l.e as Pair;
    const bottomFirst = c[0][0] === e[0] && c[0][1] === e[1];
    const bottom = addNode(bottomFirst ? c[0] : c[c.length - 1], `lift${l.id}b`);
    const top = addNode(bottomFirst ? c[c.length - 1] : c[0], `lift${l.id}t`);
    const m = dist(nodes[bottom], nodes[top]);
    link(bottom, top, 'lift', li, m, LIFT_BASE_COST + m);
    liftBottom.set(l.id, bottom);
    stations.push({ li, bottom, top });
  });

  // Walking links between stations and nearby pistes, and between neighbouring stations.
  for (const s of stations) {
    for (const v of near(nodes[s.top], LINK_STATION_M)) link(s.top, v.node, 'walk', -1, v.d, 20 + v.d * WALK_EFFORT);
    for (const v of near(nodes[s.bottom], LINK_STATION_M)) link(v.node, s.bottom, 'walk', -1, v.d, 20 + v.d * WALK_EFFORT);
    for (const o of stations) {
      const d = dist(nodes[s.top], nodes[o.bottom]);
      if (o !== s && d <= LINK_STATION_M + 30) link(s.top, o.bottom, 'walk', -1, d, 20 + d * WALK_EFFORT);
    }
  }
  // Piste ends that stop just short of another piste without sharing a node.
  data.pistes.forEach((p, pi) => {
    const c = p.c as Pair[];
    const ends = 'f' in p && p.f === 1 ? [c[0], c[c.length - 1]] : [c[c.length - 1]];
    for (const end of ends) {
      const from = byKey.get(`${end[0]},${end[1]}`)!;
      for (const v of near(end, LINK_PISTE_M)) if (v.piste !== pi) link(from, v.node, 'walk', -1, v.d, 10 + v.d * WALK_EFFORT);
    }
  });

  return { nodes, edges, pisteNodes, liftBottom, near };
}

/** Minimal binary heap of [cost, node]. */
class Heap {
  private a: [number, number][] = [];
  get size(): number {
    return this.a.length;
  }
  push(v: [number, number]): void {
    const a = this.a;
    a.push(v);
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function pisteLabel(pi: number): RouteStep {
  const p = data.pistes[pi];
  return { kind: 'piste', label: p.n ? `Piste ${p.n}` : 'Piste', colour: COLOUR[p.d] };
}

/**
 * Suggests how to get from a position to the valley station of a lift.
 * Returns null when the position is not near any piste or lift, or when no
 * connection exists in the data.
 */
export function routeToLift(from: LatLon, liftId: number): Route | null {
  const g = (graph ??= build());
  const goal = g.liftBottom.get(liftId);
  if (goal === undefined) return null;
  const here: Pair = [from.lat, from.lon];

  // Already at the station: nothing to take.
  if (dist(here, g.nodes[goal]) <= 60) {
    const line = [here, g.nodes[goal]];
    return { steps: [], segments: [{ kind: 'walk', line }], lifts: [], line };
  }

  // Start on the nearest pistes or valley stations; widen the search once if needed.
  let starts: { node: number; d: number }[] = [];
  for (const radius of START_RADIUS_M) {
    starts = g.near(here, radius).map((v) => ({ node: v.node, d: v.d }));
    for (const bottom of g.liftBottom.values()) {
      const d = dist(here, g.nodes[bottom]);
      if (d <= radius) starts.push({ node: bottom, d });
    }
    if (starts.length) break;
  }
  if (!starts.length) return null;

  const cost = new Float64Array(g.nodes.length).fill(Infinity);
  const prev = new Int32Array(g.nodes.length).fill(-1);
  const via: (Edge | null)[] = new Array(g.nodes.length).fill(null);
  const heap = new Heap();
  for (const s of starts) {
    const c = s.d * WALK_EFFORT;
    if (c < cost[s.node]) {
      cost[s.node] = c;
      heap.push([c, s.node]);
    }
  }
  while (heap.size) {
    const [c, n] = heap.pop();
    if (c > cost[n]) continue;
    if (n === goal) break;
    for (const e of g.edges[n]) {
      const nc = c + e.cost;
      if (nc < cost[e.to]) {
        cost[e.to] = nc;
        prev[e.to] = n;
        via[e.to] = e;
        heap.push([nc, e.to]);
      }
    }
  }
  if (cost[goal] === Infinity) return null;

  const path: Edge[] = [];
  const line: Pair[] = [g.nodes[goal]];
  for (let n = goal; prev[n] !== -1; n = prev[n]) {
    path.push(via[n]!);
    line.push(g.nodes[prev[n]]);
  }
  path.reverse();
  line.push(here);
  line.reverse();

  // The same path as drawable stretches; line[i + 1] → line[i + 2] belongs to path[i].
  const segments: RouteSegment[] = [{ kind: 'walk', line: [line[0], line[1]] }];
  path.forEach((e, i) => {
    const difficulty = e.kind === 'piste' ? data.pistes[e.ref].d : undefined;
    const last = segments[segments.length - 1];
    if (last.kind === e.kind && last.difficulty === difficulty && e.kind !== 'lift') last.line.push(line[i + 2]);
    else segments.push({ kind: e.kind, difficulty, line: [line[i + 1], line[i + 2]] });
  });

  // Collapse the edges into steps; very short piste bits (crossings) are dropped.
  const raw: (RouteStep & { metres: number })[] = [];
  for (const e of path) {
    if (e.kind === 'walk') continue;
    const step: RouteStep =
      e.kind === 'lift' ? { kind: 'lift', label: `${data.lifts[e.ref].t} ${data.lifts[e.ref].n ?? 'ohne Namen'}` } : pisteLabel(e.ref);
    const last = raw[raw.length - 1];
    if (last && last.kind === step.kind && last.label === step.label && last.colour === step.colour) last.metres += e.metres;
    else raw.push({ ...step, metres: e.metres });
  }
  const steps: RouteStep[] = [];
  for (const s of raw) {
    // Short bits are crossings; unnamed stretches only matter when they are long.
    if (s.kind === 'piste' && s.metres < (s.label === 'Piste' ? 300 : 80)) continue;
    const last = steps[steps.length - 1];
    if (last && last.kind === s.kind && last.label === s.label && last.colour === s.colour) continue;
    steps.push({ kind: s.kind, label: s.label, colour: s.colour });
  }
  return { steps, segments, lifts: steps.filter((s) => s.kind === 'lift').map((s) => s.label), line };
}

/** "Der Weg führt über zwei Lifte: …" for the first announcement. */
export function routeSentence(route: Route): string {
  if (!route.lifts.length) return 'Du kommst ohne weiteren Lift dorthin.';
  if (route.lifts.length === 1) return `Der Weg führt über einen Lift: ${route.lifts[0]}.`;
  return `Der Weg führt über ${route.lifts.length} Lifte: ${route.lifts.join(', dann ')}.`;
}
