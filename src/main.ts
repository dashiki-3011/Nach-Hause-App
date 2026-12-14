import './style.css';
import { Announcer, ARRIVAL_M } from './announcer';
import { bearingDeg, compassPhrase, distanceM, formatDistance, relativeAngle, relativePhrase, type LatLon } from './geo';
import { liftsByDistance, lifts, matchesLift, type Lift } from './lifts';
import { PisteMap } from './map';
import { lookupAddress } from './geocode';
import { installHelp, installState, platformFor, promptInstall, watchInstall } from './install';
import { findRoute, routeSentence, type Route, type RouteMode } from './route';
import { requestCompass, watchCompass, type CompassPermission } from './sensors';
import { say, silence, unlock } from './sound';
import { defaultSettings, hasCoords, hasHome, loadSettings, mapsAppFor, mapsUrl, saveSettings } from './store';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const mapsApp = mapsAppFor(navigator.userAgent);
const mapsName = mapsApp === 'google' ? 'Google Maps' : 'Apple Karten';
const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 };

// ---------- question dialog ----------

/** Asks a yes/no question with two large, clearly labelled buttons. Closing it counts as "no". */
function ask(text: string, yes: string, no: string): Promise<boolean> {
  const dialog = $<HTMLDialogElement>('ask');
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  $('ask-no').textContent = no;
  return new Promise((resolve) => {
    const done = (answer: boolean) => {
      $('ask-yes').onclick = $('ask-no').onclick = dialog.oncancel = null;
      dialog.close();
      resolve(answer);
    };
    $('ask-yes').onclick = () => done(true);
    $('ask-no').onclick = () => done(false);
    dialog.oncancel = () => done(false);
    dialog.showModal();
  });
}

const MODE_NAME: Record<RouteMode, string> = { short: 'Kürzester Weg', easy: 'Leichtester Weg' };

// ---------- screens ----------

type Screen = 'home' | 'nav' | 'settings' | 'lifts' | 'setup';

function show(screen: Screen): void {
  for (const s of ['home', 'nav', 'settings', 'lifts', 'setup'] as const) $(`screen-${s}`).hidden = s !== screen;
  window.scrollTo(0, 0);
}

function renderHome(): void {
  const ready = settings.setupDone && hasHome(settings.home);
  $('go-label').textContent = ready ? 'Nach Hause' : "Los geht's";
  renderPisteSwitch();
  $('home-hint').textContent = ready ? '' : 'Einmal einrichten: Freigaben erteilen und Zuhause festlegen.';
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

// ---------- "Auf der Piste" ----------

const PISTE_MIN_DISTANCE_M = 500;
let onPiste = false;
let pisteChosenByHand = false;

function renderPisteSwitch(): void {
  const b = $('btn-piste');
  b.hidden = !(settings.setupDone && hasCoords(settings.home));
  b.textContent = `⛷ Auf der Piste: ${onPiste ? 'an' : 'aus'}`;
  b.setAttribute('aria-pressed', String(onPiste));
}

/**
 * Sets the switch by itself each time the app is opened: on when home is more
 * than 500 m away and can be reached over pistes and lifts. A tap overrides
 * this until the app is opened again.
 */
function presetPisteSwitch(): void {
  pisteChosenByHand = false;
  onPiste = false;
  renderPisteSwitch();
  const home = settings.home;
  if (!settings.setupDone || !hasCoords(home) || !('geolocation' in navigator)) return;
  navigator.geolocation.getCurrentPosition(
    (p) => {
      if (pisteChosenByHand || navActive) return;
      const here = { lat: p.coords.latitude, lon: p.coords.longitude };
      onPiste = p.coords.accuracy <= 100 && distanceM(here, home) > PISTE_MIN_DISTANCE_M && findRoute(here, { point: home }) !== null;
      renderPisteSwitch();
    },
    () => {},
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
}

// ---------- navigation ----------

interface Target extends LatLon {
  name: string;
  kind: 'home' | 'lift';
  /** Set for lifts: lets the app suggest which lifts lead there. */
  liftId?: number;
  /** Home only: she is on the piste, so suggest the way over pistes and lifts. */
  viaPistes?: boolean;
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
let route: Route | null = null;
let routeFrom: LatLon | null = null;
let routeSpoken = false;
let routeMode: RouteMode = 'short';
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
  // The "nach Hause" clip belongs to the way home only, not to lifts.
  unlock(!settings.muted && (!to || to.kind === 'home'));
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
  route = null;
  routeFrom = null;
  routeSpoken = false;
  routeMode = settings.routeMode; // the saved standard; "Kürzester Weg" unless changed
  renderRoute();

  // Maps apps only know roads: offered for home, not for lifts.
  const url = !to || to.kind === 'home' ? mapsUrl(settings.home, mapsApp) : null;
  const maps = $<HTMLAnchorElement>('btn-maps');
  maps.hidden = !url;
  if (url) maps.href = url;
  maps.textContent = `Route in ${mapsName}`;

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
  updateRoute(here, p.coords.accuracy);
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
    let text = announcer.update(now, distanceM(fix, target), bearing, h ? relativeAngle(bearing, h.heading) : null);
    // The first announcement for a lift also names the lifts on the way.
    if (text && route && !routeSpoken && text !== 'Du bist angekommen.') {
      routeSpoken = true;
      text += ` ${routeSentence(route)}`;
    }
    if (text && !settings.muted) say(text);
  }
  renderNav();
}

const ROUTE_COLOURS: Record<string, string> = { grün: '#2e9d48', blau: '#1f6fe5', rot: '#d92b2b', schwarz: '#111111' };

/** True when the target is reached over pistes and lifts: any lift, or home with "Auf der Piste" on. */
function routed(t: Target | null): t is Target {
  return !!t && (t.liftId !== undefined || t.viaPistes === true);
}

/** Recomputes the way on the first fix and after every 150 m of movement. */
function updateRoute(here: LatLon, accuracy: number): void {
  if (!routed(target) || accuracy > POOR_ACCURACY_M) return;
  if (routeFrom && distanceM(routeFrom, here) < 150) return;
  routeFrom = here;
  route = findRoute(here, target.liftId !== undefined ? { liftId: target.liftId } : { point: target }, routeMode);
  renderRoute();
  if (mapVisible()) pisteMap?.setRoute(route?.segments ?? null);
}

function renderRoute(): void {
  const box = $('route');
  const list = $('route-steps');
  // Always visible at the top which kind of way is active (yellow = shortest, green = easiest).
  const chip = $('mode-chip');
  chip.hidden = !routed(target);
  chip.textContent = MODE_NAME[routeMode];
  chip.classList.toggle('easy', routeMode === 'easy');

  box.hidden = !routed(target) || !routeFrom;
  $('route-title').textContent = target?.kind === 'home' ? 'Weg nach Hause' : 'Weg zum Lift';
  $('btn-mode-short').setAttribute('aria-pressed', String(routeMode === 'short'));
  $('btn-mode-easy').setAttribute('aria-pressed', String(routeMode === 'easy'));
  if (box.hidden) {
    $('route-only-hint').hidden = true;
    return;
  }

  const item = (cls: string, text: string, colour?: string) => {
    const li = document.createElement('li');
    li.className = cls;
    if (colour) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = colour;
      li.append(dot);
    }
    li.append(text);
    return li;
  };

  $('route-only-hint').hidden = !route;
  if (!route) {
    list.replaceChildren(item('piste', 'Von hier ist in den Kartendaten kein Weg über Pisten und Lifte zu finden. Der Pfeil zeigt die Richtung.'));
    return;
  }
  const items = route.steps.map((s) =>
    s.kind === 'lift' ? item('lift', `🚡 ${s.label}`) : item('piste', s.colour ? `${s.label} (${s.colour})` : s.label, s.colour ? ROUTE_COLOURS[s.colour] : '#7a7a7a'),
  );
  items.push(item('lift', `${target!.kind === 'home' ? '🏠' : '🏁'} ${target!.name}`));
  if (!route.lifts.length) items.unshift(item('piste', 'Ohne weiteren Lift erreichbar:'));
  // The shortest way may be a hard one: say so before she sets off.
  const hardest = route.steps.some((s) => s.colour === 'schwarz') ? 'schwarze' : route.steps.some((s) => s.colour === 'rot') ? 'rote' : null;
  if (hardest) items.unshift(item('bad', `⚠️ ${routeMode === 'short' ? 'Kürzester Weg, enthält' : 'Enthält'} ${hardest} Pisten.`));
  list.replaceChildren(...items);
}

/** Switches the way for this navigation and, if it is not the saved standard, offers to make it one. */
async function setRouteMode(mode: RouteMode): Promise<void> {
  if (mode !== routeMode) {
    routeMode = mode;
    routeFrom = null;
    if (fix) updateRoute(fix, fix.accuracy);
    else renderRoute();
  }
  if (mode === settings.routeMode) return;
  const always = await ask(`„${MODE_NAME[mode]}" ab jetzt immer vorwählen?`, 'Ja, immer', 'Nur dieses Mal');
  if (always) {
    settings.routeMode = mode;
    saveSettings(settings);
  }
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
  pisteMap.setRoute(route?.segments ?? null);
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

  $('btn-fix-perm').hidden = !(target && !fix && geoDenied);

  if (!target) {
    warn(null);
    paint('', '', '', `Für den Pfeil fehlt der gespeicherte Standort von Zuhause. Die Route gibt es in ${mapsName}.`);
    return;
  }

  if (!fix) {
    warn(geoDenied ? 'Das iPhone gibt der App den Standort nicht frei.' : null);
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
  if (document.visibilityState !== 'visible') return;
  if (navActive) {
    void keepScreenOn();
    renderNav();
  } else if (!$('screen-home').hidden) presetPisteSwitch();
});

// ---------- lifts ----------

let liftWatchId: number | null = null;
let liftsFrom: LatLon | null = null;

function liftTarget(l: Lift): Target {
  return { name: l.name, kind: 'lift', lat: l.lat, lon: l.lon, liftId: l.id };
}

function openLifts(): void {
  liftsFrom = null;
  $<HTMLInputElement>('lift-search').value = '';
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
  // The search narrows the list only; "Nächster Lift" always means the nearest of all.
  const query = $<HTMLInputElement>('lift-search').value;
  const shown = entries.filter(({ lift }) => matchesLift(lift, query));
  $('lifts-msg').textContent = !shown.length
    ? 'Kein Lift mit diesem Namen gefunden.'
    : liftsFrom && entries[0].distance! > 20_000
      ? 'Du bist weit weg von Val Thorens.'
      : '';

  list.replaceChildren(
    ...shown.map(({ lift, distance }) => {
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

// ---------- permissions ----------

const GEO_DENIED_HELP = `Das iPhone hat den Standort abgelehnt. So erlaubst du ihn:
1. iPhone-Einstellungen öffnen.
2. „Datenschutz & Sicherheit" → „Ortungsdienste".
3. Ortungsdienste einschalten.
4. In der Liste „Safari-Websites" antippen und „Beim Verwenden der App" wählen.
5. Diese App ganz schließen, neu öffnen und hier noch einmal tippen.`;

const COMPASS_DENIED_HELP = `Das iPhone hat den Kompass abgelehnt. Es fragt erst wieder, wenn die App neu gestartet wurde:
1. Diese App ganz schließen (vom unteren Rand hochwischen und die App nach oben wegschieben).
2. App neu öffnen, „Einstellungen" → „Standort und Kompass prüfen".
3. Noch einmal auf „Kompass erlauben" tippen und „Erlauben" wählen.`;

function setPermState(which: 'geo' | 'compass', ok: boolean | null, msg: string): void {
  const state = $(`perm-${which}-state`);
  state.textContent = ok === null ? '' : ok ? '✓ erlaubt' : '✗ fehlt';
  state.className = ok ? 'ok' : 'bad';
  $(`perm-${which}-msg`).textContent = msg;
  if (ok) $(`btn-perm-${which}`).classList.remove('primary');
}

function openSetup(): void {
  setPermState('geo', null, '');
  setPermState('compass', null, '');
  $('btn-perm-geo').classList.add('primary');
  $('btn-perm-compass').classList.add('primary');
  show('setup');
  // Where the browser can tell without asking, show what is already allowed.
  void navigator.permissions
    ?.query({ name: 'geolocation' })
    .then((p) => {
      if (p.state === 'granted') setPermState('geo', true, '');
      else if (p.state === 'denied') setPermState('geo', false, GEO_DENIED_HELP);
    })
    .catch(() => {});
}

/** Asking for a position is what makes iOS show its location dialog. */
function askLocation(): void {
  if (!('geolocation' in navigator)) {
    setPermState('geo', false, 'Dieses Gerät liefert keinen Standort.');
    return;
  }
  const btn = $<HTMLButtonElement>('btn-perm-geo');
  btn.disabled = true;
  setPermState('geo', null, 'Im Fenster des iPhones jetzt „Erlauben" wählen …');
  navigator.geolocation.getCurrentPosition(
    () => {
      btn.disabled = false;
      setPermState('geo', true, '');
    },
    (e) => {
      btn.disabled = false;
      if (e.code === e.PERMISSION_DENIED) setPermState('geo', false, GEO_DENIED_HELP);
      // Allowed, but no fix yet (indoors): the permission itself is fine.
      else setPermState('geo', true, 'Erlaubt. Gerade ist noch kein Standort zu finden; draußen klappt es.');
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
}

/** Must run inside the tap: iOS only shows the motion dialog then. */
function askCompass(): void {
  setPermState('compass', null, 'Im Fenster des iPhones jetzt „Erlauben" wählen …');
  void requestCompass().then((p) => {
    if (p === 'granted') setPermState('compass', true, '');
    else if (p === 'denied') setPermState('compass', false, COMPASS_DENIED_HELP);
    else setPermState('compass', false, 'Dieses Gerät hat keinen Kompass. Der Pfeil erscheint dann, sobald du ein paar Schritte gehst.');
  });
}

function finishSetup(): void {
  settings.setupDone = true;
  saveSettings(settings);
  renderHome();
  if (hasHome(settings.home)) show('home');
  else {
    renderSettings();
    show('settings');
  }
}

// ---------- install ----------

const platform = platformFor(navigator.userAgent, navigator.maxTouchPoints);

function renderInstall(): void {
  const state = installState();
  $('btn-install').hidden = state === 'installed';
  $('install-status').textContent = state === 'installed' ? '✓ Die App ist auf diesem Gerät installiert.' : '';
  $('install-status').className = state === 'installed' ? 'ok' : '';
  if (state === 'installed') $('install-msg').textContent = '';
}

/** Android: opens the browser's install dialog. iPhone and others: shows the steps, there is no dialog to open. */
async function install(): Promise<void> {
  if (installState() === 'prompt') {
    const accepted = await promptInstall();
    $('install-msg').textContent = accepted ? 'Die App wird installiert und erscheint gleich auf dem Home-Bildschirm.' : 'Abgebrochen. Du kannst es jederzeit noch einmal versuchen.';
  } else {
    $('install-msg').textContent = installHelp(platform, navigator.userAgent);
  }
  renderInstall();
}

watchInstall(renderInstall);

// ---------- settings ----------

function renderSettings(): void {
  const h = settings.home;
  $('home-status').textContent = hasCoords(h)
    ? `Standort gespeichert${h.savedAt ? ` am ${new Date(h.savedAt).toLocaleDateString('de-DE')}` : ''}${h.accuracy ? ` (±${Math.round(h.accuracy)} m)` : ''}.`
    : 'Noch kein Standort gespeichert. Am Eingang der Unterkunft unter freiem Himmel auf den Button tippen.';
  $<HTMLTextAreaElement>('address').value = h.address ?? '';
  $('set-home-msg').textContent = '';
  $('address-msg').textContent = '';
  $('reset-msg').textContent = '';
  $('install-msg').textContent = '';
  renderInstall();
  $('defaults-status').textContent = `Weg: ${MODE_NAME[settings.routeMode]} · Ton: ${settings.muted ? 'aus' : 'an'} · Ansicht: ${settings.view === 'map' ? 'Karte' : 'Pfeil'}`;
}

/** Deletes everything the app has stored: home, address and all choices. The app starts over as on first use. */
async function resetDefaults(): Promise<void> {
  const yes = await ask(
    'Wirklich alles löschen?\n\nZuhause, Adresse und alle Einstellungen werden gelöscht. Danach richtest du die App neu ein.',
    'Ja, alles löschen',
    'Abbrechen',
  );
  if (!yes) return;
  Object.assign(settings, defaultSettings());
  saveSettings(settings);
  onPiste = false;
  pisteChosenByHand = false;
  renderMute();
  renderHome();
  show('home');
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
  if (!settings.setupDone) openSetup();
  else if (hasHome(h)) startNav(hasCoords(h) ? { name: 'Zuhause', kind: 'home', lat: h.lat, lon: h.lon, viaPistes: onPiste } : null);
  else {
    renderSettings();
    show('settings');
  }
});
$('btn-settings').addEventListener('click', () => {
  renderSettings();
  show('settings');
});
$('btn-perm-geo').addEventListener('click', askLocation);
$('btn-perm-compass').addEventListener('click', askCompass);
$('btn-setup-done').addEventListener('click', finishSetup);
$('btn-open-setup').addEventListener('click', openSetup);
$('btn-fix-perm').addEventListener('click', () => {
  stopNav();
  openSetup();
});
$('btn-piste').addEventListener('click', () => {
  onPiste = !onPiste;
  pisteChosenByHand = true;
  renderPisteSwitch();
});
$('btn-mode-short').addEventListener('click', () => void setRouteMode('short'));
$('btn-mode-easy').addEventListener('click', () => void setRouteMode('easy'));
$('btn-reset').addEventListener('click', () => void resetDefaults());
$('btn-install').addEventListener('click', () => void install());
$('btn-lift').addEventListener('click', openLifts);
$('lift-search').addEventListener('input', renderLifts);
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

$('address-label').textContent = `Adresse für ${mapsName}`;
renderHome();
renderMute();
presetPisteSwitch();
