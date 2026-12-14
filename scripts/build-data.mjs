// Turns the raw Overpass export (data-raw/overpass.json) into the compact file
// the app bundles: src/data/valthorens.json. Run with: npm run data
//
// To refresh the raw data, run this query on https://overpass-turbo.eu or the
// Overpass API and save the JSON as data-raw/overpass.json:
//   [out:json][timeout:60];
//   (way["piste:type"](45.232,6.535,45.325,6.625);way["aerialway"](45.232,6.535,45.325,6.625););
//   out tags geom;
//
// A lift's entry point is its lower end. OSM ways carry no elevation, so the
// two ends of every lift are looked up once at opentopodata.org (EU-DEM 25 m)
// and cached in data-raw/elevations.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const LIFT_TYPES = {
  cable_car: 'Seilbahn',
  gondola: 'Gondel',
  mixed_lift: 'Gondel',
  chair_lift: 'Sessellift',
  drag_lift: 'Schlepplift',
  't-bar': 'Schlepplift',
  'j-bar': 'Schlepplift',
  platter: 'Tellerlift',
  rope_tow: 'Seillift',
  magic_carpet: 'Förderband',
};
const DIFFICULTIES = { novice: 'novice', easy: 'easy', intermediate: 'intermediate', advanced: 'advanced', expert: 'advanced', freeride: 'advanced' };

const raw = JSON.parse(readFileSync('data-raw/overpass.json', 'utf8'));
const round = (n) => Math.round(n * 1e5) / 1e5;
const coords = (e) => e.geometry.map((p) => [round(p.lat), round(p.lon)]);

const pistes = [];
const lifts = [];
for (const e of raw.elements) {
  if (e.type !== 'way' || !e.geometry?.length) continue;
  const t = e.tags ?? {};
  if (t.aerialway in LIFT_TYPES) {
    if (t.access === 'private' || t.access === 'no') continue;
    lifts.push({ id: e.id, n: t.name ?? null, t: LIFT_TYPES[t.aerialway], c: coords(e) });
  } else if ((t['piste:type'] === 'downhill' || t['piste:type'] === 'connection') && t.area !== 'yes') {
    const piste = { n: t['piste:name'] ?? t.name ?? null, d: DIFFICULTIES[t['piste:difficulty']] ?? 'unknown', c: coords(e) };
    if (t['piste:type'] === 'connection') piste.f = 1; // usable in both directions
    pistes.push(piste);
  }
}

// Elevation of both ends of every lift and every piste.
const cacheFile = 'data-raw/elevations.json';
const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
const key = (p) => `${p[0]},${p[1]}`;
const ends = [...lifts, ...pistes].flatMap((l) => [l.c[0], l.c[l.c.length - 1]]);
const missing = [...new Set(ends.map(key))].filter((k) => !(k in cache));
for (let i = 0; i < missing.length; i += 100) {
  const batch = missing.slice(i, i + 100);
  try {
    const res = await fetch(`https://api.opentopodata.org/v1/eudem25m?locations=${batch.join('|')}`);
    const json = await res.json();
    if (json.status !== 'OK') throw new Error(json.error ?? res.statusText);
    json.results.forEach((r, j) => (cache[batch[j]] = r.elevation));
  } catch (err) {
    console.warn('Elevation lookup failed, falling back to the first node of each way:', err.message);
  }
  await new Promise((r) => setTimeout(r, 1100));
}
writeFileSync(cacheFile, JSON.stringify(cache, null, 1));

let unverified = 0;
for (const l of lifts) {
  const a = l.c[0];
  const b = l.c[l.c.length - 1];
  const ea = cache[key(a)];
  const eb = cache[key(b)];
  if (typeof ea === 'number' && typeof eb === 'number' && Math.abs(ea - eb) >= 5) {
    l.e = ea <= eb ? a : b;
    l.up = Math.round(Math.abs(ea - eb));
  } else {
    l.e = a; // OSM convention: lifts are drawn in the direction of travel
    unverified++;
  }
}

// Pistes are stored running downhill so the app can route along them. Where the
// two ends are at nearly the same height the piste counts as flat (both ways).
const lengthM = (c) => {
  let m = 0;
  for (let i = 1; i < c.length; i++) {
    const dLat = (c[i][0] - c[i - 1][0]) * 111195;
    const dLon = (c[i][1] - c[i - 1][1]) * 111195 * Math.cos((c[i][0] * Math.PI) / 180);
    m += Math.hypot(dLat, dLon);
  }
  return m;
};
let reversed = 0;
let flat = 0;
for (const p of pistes) {
  if (p.f) continue;
  const ea = cache[key(p.c[0])];
  const eb = cache[key(p.c[p.c.length - 1])];
  if (typeof ea !== 'number' || typeof eb !== 'number') continue; // keep OSM direction (downhill by convention)
  const drop = Math.abs(ea - eb);
  if (drop < 8) {
    // Too little height difference to tell from a 25 m elevation grid. Long and
    // nearly level: a traverse, usable both ways. Short: trust the OSM direction.
    if (lengthM(p.c) > 150 && drop / lengthM(p.c) < 0.02) {
      p.f = 1;
      flat++;
    }
  } else if (ea < eb) {
    p.c.reverse();
    reversed++;
  }
}
console.log(`pistes: ${reversed} reversed to run downhill, ${flat} flat`);

lifts.sort((x, y) => (x.n ?? '~').localeCompare(y.n ?? '~', 'fr'));
writeFileSync('src/data/valthorens.json', JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), pistes, lifts }));
console.log(`${pistes.length} pistes, ${lifts.length} lifts (${unverified} entry points from way direction only)`);
for (const l of lifts) console.log(`  ${(l.n ?? '(ohne Namen)').padEnd(34)} ${l.t.padEnd(12)} ${l.up ? `+${l.up} m` : '?'}  ${l.e.join(',')}${l.e === l.c[0] ? '' : '  (reversed)'}`);
