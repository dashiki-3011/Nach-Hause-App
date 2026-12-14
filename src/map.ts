import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLon } from './geo';
import { liftLines, pisteLines } from './lifts';

const PISTE_COLORS: Record<string, string> = {
  novice: '#2e9d48',
  easy: '#1f6fe5',
  intermediate: '#d92b2b',
  advanced: '#111111',
  unknown: '#7a7a7a',
};

const FOLLOW_PAUSE_MS = 20_000;

/** Piste map: pistes by difficulty, lifts dashed, own position and target. */
export class PisteMap {
  private readonly map: L.Map;
  private readonly here: L.CircleMarker;
  private readonly accuracy: L.Circle;
  private readonly targetLayer = L.layerGroup();
  private readonly routeLayer = L.layerGroup();
  private target: LatLon | null = null;
  private position: LatLon | null = null;
  private touchedAt = 0;

  constructor(el: HTMLElement) {
    this.map = L.map(el, { preferCanvas: true, zoomControl: true, attributionControl: true }).setView([45.2975, 6.58], 14);
    this.map.attributionControl.setPrefix(false);

    // Background only when online; offline the pistes sit on a neutral surface.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap-Mitwirkende',
    }).addTo(this.map);

    for (const p of pisteLines) {
      L.polyline(p.line, { color: '#ffffff', weight: 6, opacity: 0.8, interactive: false }).addTo(this.map);
    }
    for (const p of pisteLines) {
      L.polyline(p.line, { color: PISTE_COLORS[p.difficulty] ?? PISTE_COLORS.unknown, weight: 3.5, interactive: false }).addTo(this.map);
    }
    for (const l of liftLines) {
      L.polyline(l.line, { color: '#222222', weight: 2.5, dashArray: '8 6', interactive: false }).addTo(this.map);
    }

    this.routeLayer.addTo(this.map);
    this.targetLayer.addTo(this.map);
    this.accuracy = L.circle([0, 0], { radius: 0, color: '#1f6fe5', weight: 1, fillOpacity: 0.12, interactive: false });
    this.here = L.circleMarker([0, 0], { radius: 10, color: '#ffffff', weight: 3, fillColor: '#1f6fe5', fillOpacity: 1, interactive: false });

    // The map shrinks or grows when other parts of the screen appear (e.g. the route list).
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        if (!el.offsetWidth) return;
        this.map.invalidateSize();
        if (Date.now() - this.touchedAt > FOLLOW_PAUSE_MS) this.fit();
      }).observe(el);
    }

    const touched = () => (this.touchedAt = Date.now());
    this.map.on('dragstart', touched);
    el.addEventListener('wheel', touched, { passive: true });
    el.addEventListener('touchstart', touched, { passive: true });
    el.querySelector('.leaflet-control-zoom')?.addEventListener('click', touched);
  }

  setTarget(target: LatLon, symbol: string): void {
    this.target = target;
    this.position = null;
    this.touchedAt = 0;
    this.targetLayer.clearLayers();
    this.routeLayer.clearLayers();
    this.here.remove();
    this.accuracy.remove();
    L.marker([target.lat, target.lon], {
      icon: L.divIcon({ className: 'target-pin', html: symbol, iconSize: [36, 36], iconAnchor: [18, 18] }),
      interactive: false,
    }).addTo(this.targetLayer);
    this.fit();
  }

  setPosition(pos: LatLon, accuracyM: number): void {
    const first = !this.position;
    this.position = pos;
    this.here.setLatLng([pos.lat, pos.lon]).addTo(this.map);
    this.accuracy.setLatLng([pos.lat, pos.lon]).setRadius(accuracyM).addTo(this.map);
    this.here.bringToFront();
    // Keep both in view unless the user just moved the map themselves.
    if (first || Date.now() - this.touchedAt > FOLLOW_PAUSE_MS) this.fit();
  }

  /** Highlights the suggested way to the target, or removes it with null. */
  setRoute(line: [number, number][] | null): void {
    this.routeLayer.clearLayers();
    if (!line || line.length < 2) return;
    L.polyline(line, { color: '#111111', weight: 11, opacity: 0.55, interactive: false }).addTo(this.routeLayer);
    L.polyline(line, { color: '#ffd166', weight: 6, interactive: false }).addTo(this.routeLayer);
    this.here.bringToFront();
  }

  /** Call after the map container became visible or changed size. */
  shown(): void {
    this.map.invalidateSize();
    this.fit();
  }

  private fit(): void {
    if (!this.target) return;
    const t: L.LatLngTuple = [this.target.lat, this.target.lon];
    if (!this.position) {
      this.map.setView(t, 15, { animate: false });
      return;
    }
    this.map.fitBounds(L.latLngBounds([t, [this.position.lat, this.position.lon]]), { padding: [36, 36], maxZoom: 17, animate: false });
  }
}
