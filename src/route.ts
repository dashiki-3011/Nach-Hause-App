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
  /** Cost per routing mode: [shortest, easiest]. */
  cost: [number, number];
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
/** 'short': least distance, whatever the difficulty. 'easy': prefers easy pistes, black only as a last resort. */
export type RouteMode = 'short' | 'easy';
const MODE_INDEX: Record<RouteMode, 0 | 1> = { short: 0, easy: 1 };
// Easiest mode: harder pistes cost more per metre. Shortest mode: every metre counts the same.
const EASY_EFFORT: Record<string, number> = { novice: 1, easy: 1, intermediate: 1.6, advanced: 6, unknown: 2 };
const WALK_EFFORT = 3;
const HOME_RADIUS_M = 400;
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
  const link = (from: number, to: number, kind: Kind, ref: number, metres: number, cost: number | [number, number]) => {
    if (from !== to) edges[from].push({ to, cost: typeof cost === 'number' ? [cost, cost] : cost, metres, kind, ref });
  };

  // Pistes: shared OSM nodes have identical coordinates and merge into one graph node.
  data.pistes.forEach((p, pi) => {
    const c = p.c as Pair[];
    const easy = EASY_EFFORT[p.d] ?? EASY_EFFORT.unknown;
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
        link(prev, n, 'piste', pi, m, [m, m * easy]);
        if (flat) link(n, prev, 'piste', pi, m, [m * 1.5, m * easy * 1.5]);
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
    // Shortest: the lift's length plus a little for getting on and off. Easiest: lifts are cheap.
    link(bottom, top, 'lift', li, m, [100 + m, 250 + m * 0.3]);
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

/** Where a route leads: the valley station of a lift, or any point (home) near the piste network. */
export type RouteGoal = { liftId: number } | { point: LatLon };

/** Suggests how to get from a position to the valley station of a lift (shortest way). */
export function routeToLift(from: LatLon, liftId: number, mode: RouteMode = 'short'): Route | null {
  return findRoute(from, { liftId }, mode);
}

/**
 * Suggests how to get from a position to a goal over pistes and lifts.
 * Returns null when the position or the goal is not near any piste or lift,
 * or when no connection exists in the data.
 */
export function findRoute(from: LatLon, goal: RouteGoal, mode: RouteMode = 'short'): Route | null {
  const g = (graph ??= build());
  const mi = MODE_INDEX[mode];
  const here: Pair = [from.lat, from.lon];

  // Goal nodes with the cost of the last bit on foot: one station, or the pistes around the point.
  const goals = new Map<number, number>();
  let end: Pair;
  if ('liftId' in goal) {
    const bottom = g.liftBottom.get(goal.liftId);
    if (bottom === undefined) return null;
    goals.set(bottom, 0);
    end = g.nodes[bottom];
  } else {
    end = [goal.point.lat, goal.point.lon];
    for (const v of g.near(end, HOME_RADIUS_M)) goals.set(v.node, v.d * WALK_EFFORT);
    if (!goals.size) return null;
  }

  // Already there: nothing to take.
  if (dist(here, end) <= ('liftId' in goal ? 60 : 150)) {
    const line = [here, end];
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
  let reached = -1;
  let best = Infinity;
  while (heap.size) {
    const [c, n] = heap.pop();
    if (c > cost[n]) continue;
    if (c >= best) break; // nothing cheaper can follow
    const last = goals.get(n);
    if (last !== undefined && c + last < best) {
      best = c + last;
      reached = n;
    }
    for (const e of g.edges[n]) {
      const nc = c + e.cost[mi];
      if (nc < cost[e.to]) {
        cost[e.to] = nc;
        prev[e.to] = n;
        via[e.to] = e;
        heap.push([nc, e.to]);
      }
    }
  }
  if (reached === -1) return null;

  const path: Edge[] = [];
  const line: Pair[] = [g.nodes[reached]];
  for (let n = reached; prev[n] !== -1; n = prev[n]) {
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
  // Last bit on foot from the piste to the goal point (home).
  if (!('liftId' in goal)) {
    segments.push({ kind: 'walk', line: [g.nodes[reached], end] });
    line.push(end);
  }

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
