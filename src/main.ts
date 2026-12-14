import './style.css';
import { Announcer, ARRIVAL_M } from './announcer';
import { bearingDeg, compassPhrase, distanceM, formatDistance, relativeAngle, relativePhrase, type LatLon } from './geo';
import { liftsByDistance, lifts, type Lift } from './lifts';
import { PisteMap } from './map';
import { lookupAddress } from './geocode';
import { requestCompass, watchCompass, type CompassPermission } from './sensors';
import { say, silence, unlock } from './sound';
import { appleMapsUrl, hasCoords, hasHome, loadSettings, saveSettings } from './store';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 };

// ---------- screens ----------

type Screen = 'home' | 'nav' | 'settings' | 'lifts';

function show(screen: Screen): void {
  for (const s of ['home', 'nav', 'settings', 'lifts'] as const) $(`screen-${s}`).hidden = s !== screen;
  window.scrollTo(0, 0);
}

function renderHome(): void {
  const ready = hasHome(settings.home);
  $('go-label').textContent = ready ? 'Nach Hause' : "Los geht's";
  $('home-hint').textContent = ready ? '' : 'Zuerst festlegen, wo Zuhause ist.';
}

function renderMute(): void {
  for (const id of ['btn-mute-home', 'btn-mute-nav']) {
    const b = $(id);
    b.textContent = settings.muted ? '🔇 Ton aus' : '🔊 Ton an';
    b.setAttribute('aria-pressed', String(settings.muted));
  }
}

function toggleMute(): void {
  settings.muted = !settings.muted;
  saveSettings(settings);
  if (settings.muted) silence();
  renderMute();
}

// ---------- navigation ----------

interface Target extends LatLon {
  name: string;
  kind: 'home' | 'lift';
}

interface Fix extends LatLon {
  accuracy: number;
  at: number;
}

const STALE_FIX_MS = 20_000;
const STALE_COMPASS_MS = 3_000;
const STALE_COURSE_MS = 20_000;
const POOR_ACCURACY_M = 100;

let navActive = false;
let target: Target | null = null;
let pisteMap: PisteMap | null = null;
let navStartedAt = 0;
let fix: Fix | null = null;
let geoDenied = false;
let compass: { heading: number; accuracy: number | null; at: number } | null = null;
let compassPermission: CompassPermission | 'pending' = 'pending';
let course: { heading: number; at: number } | null = null;
let courseAnchor: LatLon | null = null;
let announcer = new Announcer();
let shownAngle = 0;
let watchId: number | null = null;
let stopCompass: (() => void) | null = null;
let ticker: number | null = null;
let wakeLock: WakeLockSentinel | null = null;
let frameQueued = false;

async function keepScreenOn(): Promise<void> {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {
    // not available or refused: the screen follows the phone's auto-lock
  }
}

/** Runs inside the tap on "Nach Hause": sound, speech and compass all need that tap on iOS. */
function startNav(to: Target | null): void {
  unlock(settings.muted);
  target = to;
  compassPermission = 'pending';
  void requestCompass().then((p) => {
    compassPermission = p;
    queueRender();
  });

  navActive = true;
  navStartedAt = Date.now();
  fix = null;
  geoDenied = false;
  compass = null;
  course = null;
  courseAnchor = null;
  announcer = new Announcer();

  // Apple Maps only knows roads: offered for home, not for lifts.
  const url = !to || to.kind === 'home' ? appleMapsUrl(settings.home) : null;
  const maps = $<HTMLAnchorElement>('btn-maps');
  maps.hidden = !url;
  if (url) maps.href = url;

  $('nav-title').textContent = to?.name ?? 'Zuhause';
  $('view-toggle').hidden = !to;
  show('nav');
  applyView();
  renderNav();
  void keepScreenOn();

  if (!to) return;
  stopCompass = watchCompass((r) => {
    compass = { ...r, at: Date.now() };
    queueRender();
  });
  if (!('geolocation' in navigator)) {
    geoDenied = true;
    renderNav();
    return;
  }
  watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, GEO_OPTIONS);
  ticker = window.setInterval(tick, 1000);
}

function stopNav(): void {
  navActive = false;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  stopCompass?.();
  stopCompass = null;
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  silence();
  show('home');
}

function onPosition(p: GeolocationPosition): void {
  const now = Date.now();
  const here = { lat: p.coords.latitude, lon: p.coords.longitude };
  fix = { ...here, accuracy: p.coords.accuracy, at: now };
  geoDenied = false;
  if (mapVisible()) pisteMap?.setPosition(here, p.coords.accuracy);

  // Direction of travel as a second source next to the compass.
  const { heading, speed } = p.coords;
  if (typeof heading === 'number' && !Number.isNaN(heading) && typeof speed === 'number' && speed > 1) {
    course = { heading, at: now };
    courseAnchor = here;
  } else if (!courseAnchor) {
    courseAnchor = here;
  } else if (distanceM(courseAnchor, here) > Math.max(15, p.coords.accuracy)) {
    course = { heading: bearingDeg(courseAnchor, here), at: now };
    courseAnchor = here;
  }
  tick();
}

function onPositionError(e: GeolocationPositionError): void {
  if (e.code === e.PERMISSION_DENIED) {
    geoDenied = true;
    fix = null;
  }
  queueRender();
}

function currentHeading(now: number): { heading: number; source: 'compass' | 'gps'; accuracy: number | null } | null {
  if (compass && now - compass.at < STALE_COMPASS_MS) return { heading: compass.heading, source: 'compass', accuracy: compass.accuracy };
  if (course && now - course.at < STALE_COURSE_MS) return { heading: course.heading, source: 'gps', accuracy: null };
  return null;
}

function tick(): void {
  if (!navActive) return;
  const now = Date.now();
  if (fix && target && now - fix.at < STALE_FIX_MS && fix.accuracy <= POOR_ACCURACY_M) {
    const bearing = bearingDeg(fix, target);
    const h = currentHeading(now);
    // Give the compass a moment so the first announcement can say "rechts von dir" instead of "im Norden".
    if (!h && compassPermission !== 'denied' && now - navStartedAt < 3000) return renderNav();
    const text = announcer.update(now, distanceM(fix, target), bearing, h ? relativeAngle(bearing, h.heading) : null);
    if (text && !settings.muted) say(text);
  }
  renderNav();
}

function mapVisible(): boolean {
  return navActive && !!target && settings.view === 'map';
}

/** Shows arrow or map according to the saved choice. */
function applyView(): void {
  const map = mapVisible();
  $('arrow-wrap').hidden = map;
  $('map-wrap').hidden = !map;
  $('screen-nav').classList.toggle('map-view', map);
  $('btn-view-arrow').setAttribute('aria-pressed', String(!map));
  $('btn-view-map').setAttribute('aria-pressed', String(map));
  if (!map || !target) return;
  pisteMap ??= new PisteMap($('map'));
  pisteMap.setTarget(target, target.kind === 'home' ? '🏠' : '🚡');
  if (fix) pisteMap.setPosition(fix, fix.accuracy);
  pisteMap.shown();
}

function setView(view: 'arrow' | 'map'): void {
  settings.view = view;
  saveSettings(settings);
  applyView();
  renderNav();
}

function queueRender(): void {
  if (frameQueued || !navActive) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    renderNav();
  });
}

function renderNav(): void {
  if (!navActive) return;
  const now = Date.now();
  const arrow = $('arrow');
  const noArrow = $('no-arrow');
  const warning = $('warning');
  const map = mapVisible();

  // `message` replaces the arrow; in the map view it is shown as text instead.
  const paint = (distance: string, direction: string, status: string, message: string | null) => {
    $('distance').textContent = distance;
    $('direction').textContent = map && message && message !== '🏠' && !direction ? message : direction;
    $('status').textContent = status;
    if (message) {
      arrow.setAttribute('hidden', '');
      noArrow.hidden = false;
      noArrow.textContent = message;
    } else {
      arrow.removeAttribute('hidden');
      noArrow.hidden = true;
    }
  };
  const warn = (msg: string | null) => {
    warning.hidden = !msg;
    warning.textContent = msg ?? '';
  };

  if (!target) {
    warn(null);
    paint('', '', '', 'Für den Pfeil fehlt der gespeicherte Standort von Zuhause. Die Route gibt es in Apple Karten.');
    return;
  }

  if (!fix) {
    warn(geoDenied ? 'Standort nicht freigegeben. In den iPhone-Einstellungen unter Datenschutz → Ortungsdienste erlauben.' : null);
    paint('…', '', '', geoDenied ? 'Kein Standort' : 'Standort wird gesucht …');
    return;
  }

  const distance = distanceM(fix, target);
  const bearing = bearingDeg(fix, target);
  const h = currentHeading(now);
  const stale = now - fix.at >= STALE_FIX_MS;
  const poor = fix.accuracy > POOR_ACCURACY_M;

  const parts = [`Standort ±${Math.round(fix.accuracy)} m`];
  if (h?.source === 'compass') parts.push(h.accuracy === null ? 'Kompass' : `Kompass ±${Math.round(h.accuracy)}°`);
  else if (h?.source === 'gps') parts.push('Richtung aus Bewegung');
  const status = parts.join(' · ');

  if (stale) warn('Standort veraltet. Kurz stehen bleiben, am besten unter freiem Himmel.');
  else if (poor) warn(`Standort ungenau (±${Math.round(fix.accuracy)} m). Die Richtung kann falsch sein.`);
  else if (h?.source === 'compass' && h.accuracy !== null && h.accuracy > 30) warn('Kompass ungenau. Telefon in einer Acht bewegen.');
  else warn(null);

  if (distance < ARRIVAL_M && !stale && !poor) {
    paint(formatDistance(distance), 'Du bist angekommen', status, '🏠');
    return;
  }

  if (!h) {
    const hint =
      compassPermission === 'denied'
        ? 'Kompass nicht freigegeben. Geh ein paar Schritte, dann erscheint der Pfeil.'
        : compassPermission === 'pending'
          ? 'Kompass wird gestartet …'
          : 'Kein Kompass. Geh ein paar Schritte, dann erscheint der Pfeil.';
    paint(formatDistance(distance), `Ziel liegt ${compassPhrase(bearing)}`, status, hint);
    return;
  }

  const rel = relativeAngle(bearing, h.heading);
  shownAngle += relativeAngle(rel, shownAngle); // shortest way round, no spinning across 180°
  arrow.style.transform = `rotate(${shownAngle.toFixed(1)}deg)`;
  arrow.classList.toggle('uncertain', stale || poor || h.source === 'gps' || (h.accuracy !== null && h.accuracy > 30));
  paint(formatDistance(distance), `Ziel liegt ${relativePhrase(rel)}`, status, null);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && navActive) {
    void keepScreenOn();
    renderNav();
  }
});

// ---------- lifts ----------

let liftWatchId: number | null = null;
let liftsFrom: LatLon | null = null;

function liftTarget(l: Lift): Target {
  return { name: l.name, kind: 'lift', lat: l.lat, lon: l.lon };
}

function openLifts(): void {
  liftsFrom = null;
  renderLifts();
  show('lifts');
  if (!('geolocation' in navigator)) {
    $('lifts-msg').textContent = 'Dieses Gerät liefert keinen Standort.';
    return;
  }
  liftWatchId = navigator.geolocation.watchPosition(
    (p) => {
      const here = { lat: p.coords.latitude, lon: p.coords.longitude };
      // Re-sort only after real movement so buttons do not jump under the finger.
      if (liftsFrom && distanceM(liftsFrom, here) < 25) return;
      liftsFrom = here;
      renderLifts();
    },
    (e) => {
      if (e.code === e.PERMISSION_DENIED) $('lifts-msg').textContent = 'Standort nicht freigegeben. Die Liste ist nach Namen sortiert.';
    },
    GEO_OPTIONS,
  );
}

function closeLifts(): void {
  if (liftWatchId !== null) navigator.geolocation.clearWatch(liftWatchId);
  liftWatchId = null;
}

function renderLifts(): void {
  const nearest = $<HTMLButtonElement>('btn-nearest');
  const list = $('lift-list');
  const entries = liftsFrom ? liftsByDistance(liftsFrom) : lifts.map((lift) => ({ lift, distance: null as number | null }));

  nearest.disabled = !liftsFrom;
  nearest.textContent = liftsFrom ? `Nächster Lift: ${entries[0].lift.name} · ${formatDistance(entries[0].distance!)}` : 'Standort wird gesucht …';
  nearest.onclick = liftsFrom ? () => chooseLift(entries[0].lift) : null;
  $('lifts-msg').textContent = liftsFrom && entries[0].distance! > 20_000 ? 'Du bist weit weg von Val Thorens.' : '';

  list.replaceChildren(
    ...entries.map(({ lift, distance }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn';
      const name = document.createElement('span');
      name.textContent = lift.name;
      const info = document.createElement('small');
      info.textContent = distance === null ? lift.type : `${lift.type} · ${formatDistance(distance)}`;
      b.append(name, info);
      b.addEventListener('click', () => chooseLift(lift));
      return b;
    }),
  );
}

function chooseLift(l: Lift): void {
  closeLifts();
  startNav(liftTarget(l));
}

// ---------- settings ----------

function renderSettings(): void {
  const h = settings.home;
  $('home-status').textContent = hasCoords(h)
    ? `Standort gespeichert${h.savedAt ? ` am ${new Date(h.savedAt).toLocaleDateString('de-DE')}` : ''}${h.accuracy ? ` (±${Math.round(h.accuracy)} m)` : ''}.`
    : 'Noch kein Standort gespeichert. Am Eingang der Unterkunft unter freiem Himmel auf den Button tippen.';
  $<HTMLTextAreaElement>('address').value = h.address ?? '';
  $('set-home-msg').textContent = '';
  $('address-msg').textContent = '';
}

/** Collects fixes for up to 10 s and keeps the most accurate one. */
function setHomeHere(): void {
  const msg = $('set-home-msg');
  const btn = $<HTMLButtonElement>('btn-set-home');
  if (!('geolocation' in navigator)) {
    msg.textContent = 'Dieses Gerät liefert keinen Standort.';
    return;
  }
  if (hasCoords(settings.home) && !confirm('Zuhause ist schon gespeichert. Mit dem aktuellen Standort überschreiben?')) return;

  btn.disabled = true;
  msg.textContent = 'Standort wird gemessen …';
  let best: GeolocationPosition | null = null;
  let done = false;

  const finish = (error?: string) => {
    if (done) return;
    done = true;
    navigator.geolocation.clearWatch(id);
    clearTimeout(timer);
    btn.disabled = false;
    if (!best) {
      msg.textContent = error ?? 'Kein Standort gefunden. Bitte draußen noch einmal versuchen.';
      return;
    }
    settings.home = {
      ...settings.home,
      lat: best.coords.latitude,
      lon: best.coords.longitude,
      accuracy: best.coords.accuracy,
      savedAt: new Date().toISOString(),
    };
    saveSettings(settings);
    renderSettings();
    renderHome();
    const saved = best.coords.accuracy > 50 ? 'Standort gespeichert, aber ungenau. Am besten draußen wiederholen.' : 'Standort gespeichert.';
    $('set-home-msg').textContent = `${saved} Adresse wird ermittelt …`;

    // Fill in the address for Apple Maps from the saved position (needs a connection).
    const { lat, lon } = settings.home;
    void lookupAddress(lat!, lon!).then((address) => {
      if (settings.home.lat !== lat || settings.home.lon !== lon) return; // home was changed meanwhile
      if (address) {
        settings.home = { ...settings.home, address };
        saveSettings(settings);
        $<HTMLTextAreaElement>('address').value = address;
        $('set-home-msg').textContent = `${saved} Adresse eingetragen, bitte unten prüfen.`;
      } else {
        $('set-home-msg').textContent = settings.home.address
          ? `${saved} Die Adresse ließ sich nicht ermitteln. Bitte unten prüfen, ob sie noch stimmt.`
          : `${saved} Die Adresse ließ sich nicht ermitteln (kein Netz?). Bitte unten eintippen.`;
      }
    });
  };

  const id = navigator.geolocation.watchPosition(
    (p) => {
      if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
      if (p.coords.accuracy <= 15) finish();
    },
    (e) => {
      if (e.code === e.PERMISSION_DENIED) finish('Standort nicht freigegeben. Bitte in den iPhone-Einstellungen erlauben.');
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
  );
  const timer = window.setTimeout(() => finish(), 10000);
}

function saveAddress(): void {
  const address = $<HTMLTextAreaElement>('address').value.trim();
  settings.home = { ...settings.home, address: address || undefined };
  saveSettings(settings);
  renderHome();
  $('address-msg').textContent = address ? 'Gespeichert.' : 'Adresse entfernt.';
}

// ---------- wiring ----------

$('btn-go').addEventListener('click', () => {
  const h = settings.home;
  if (hasHome(h)) startNav(hasCoords(h) ? { name: 'Zuhause', kind: 'home', lat: h.lat, lon: h.lon } : null);
  else {
    renderSettings();
    show('settings');
  }
});
$('btn-settings').addEventListener('click', () => {
  renderSettings();
  show('settings');
});
$('btn-lift').addEventListener('click', openLifts);
$('btn-lifts-back').addEventListener('click', () => {
  closeLifts();
  show('home');
});
$('btn-view-arrow').addEventListener('click', () => setView('arrow'));
$('btn-view-map').addEventListener('click', () => setView('map'));
$('btn-mute-home').addEventListener('click', toggleMute);
$('btn-mute-nav').addEventListener('click', toggleMute);
$('btn-stop').addEventListener('click', stopNav);
$('btn-set-home').addEventListener('click', setHomeHere);
$('btn-save-address').addEventListener('click', saveAddress);
$('btn-test-voice').addEventListener('click', () => say('So klingt die Ansage. Dein Ziel liegt rechts von dir, 300 Meter.'));
$('btn-back').addEventListener('click', () => {
  renderHome();
  show('home');
});

renderHome();
renderMute();
