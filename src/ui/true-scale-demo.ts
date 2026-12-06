import { Map as MlMap, type GeoJSONSource, type GeoJSONSourceSpecification, type StyleSpecification } from 'maplibre-gl';
import { boundsOf, focusOf, formatArea, formatRatio, ringArea, translateOutline, type Outline } from '../boundary';
import type { DemoCity } from '../data/demo-outlines';
import type { LngLat } from '../state';
import { h } from './dom';

/*
 * The landing's live demo, a different pair of cities each loop. A far-north city is drawn beside
 * one near the equator the way a flat web map shows it at the same zoom (Mercator inflates lengths
 * by 1/cos(latitude)), then it shrinks, point by point, to its true size: what the app's panes do
 * (translateOutline keeps every point's ground offset).
 */

const R = 6378137;
const toRad = (d: number) => (d * Math.PI) / 180;
const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + toRad(lat) / 2));
const latOf = (y: number) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI);
/** Mercator's area inflation at a latitude. */
const inflation = (lat: number) => 1 / Math.cos(toRad(lat)) ** 2;

/** Move a shape keeping its Mercator (on-screen) offsets: how a flat map would draw it elsewhere. */
function translateAsDrawn(o: Outline, from: LngLat, to: LngLat): Outline {
  const y0 = mercY(from[1]);
  const y1 = mercY(to[1]);
  return o.map((poly) => poly.map((ring) => ring.map(([lng, lat]): LngLat => [to[0] + (lng - from[0]), latOf(y1 + mercY(lat) - y0)])));
}

/** Point-by-point blend of two copies of the same shape. */
const blend = (a: Outline, b: Outline, t: number): Outline =>
  a.map((poly, i) => poly.map((ring, j) => ring.map(([x, y], n): LngLat => [x + (b[i][j][n][0] - x) * t, y + (b[i][j][n][1] - y) * t])));

type Scene = {
  north: DemoCity;
  south: DemoCity;
  northLat: number;
  fixed: Outline;
  asDrawn: Outline;
  trueSize: Outline;
  view: [LngLat, LngLat];
  /** m², measured from the outlines drawn. */
  northArea: number;
  southArea: number;
  /** north / south area, as a flat map shows them and as they are. */
  flatRatio: number;
  trueRatio: number;
};

/** Lay out a pair: the north city goes just east of the south one, at the south one's latitude. */
function sceneFor([north, south]: readonly [DemoCity, DemoCity]): Scene {
  const own: Outline = [[north.outline]];
  const fixed: Outline = [[south.outline]];
  const home = focusOf(own);
  const fixedFocus = focusOf(fixed);
  const fixedBox = boundsOf(fixed[0]);
  const ownBox = boundsOf(own[0]);
  // Longitude offsets are the same on screen at any latitude, so this gap holds for the inflated copy.
  const gap = (fixedBox.east - fixedBox.west) * 0.25;
  const beside: LngLat = [fixedBox.east + gap + (home[0] - ownBox.west), fixedFocus[1]];
  const asDrawn = translateAsDrawn(own, home, beside);
  const a = boundsOf(asDrawn[0]);
  return {
    north,
    south,
    northLat: home[1],
    fixed,
    asDrawn,
    trueSize: translateOutline(own, home, beside),
    view: [
      [Math.min(a.west, fixedBox.west), Math.min(a.south, fixedBox.south)],
      [Math.max(a.east, fixedBox.east), Math.max(a.north, fixedBox.north)],
    ],
    northArea: ringArea(north.outline),
    southArea: ringArea(south.outline),
    flatRatio: (ringArea(north.outline) * inflation(home[1])) / (ringArea(south.outline) * inflation(fixedFocus[1])),
    trueRatio: ringArea(north.outline) / ringArea(south.outline),
  };
}

/** "Calgary looks 1.3× the size of Mexico City", turned round when the second is bigger. */
function compare(a: string, b: string, ratio: number, look: boolean): string {
  if (ratio < 1.05 && ratio > 1 / 1.05) return `${a} and ${b} ${look ? 'look' : 'are'} about the same size`;
  const [big, small, r] = ratio >= 1 ? [a, b, ratio] : [b, a, 1 / ratio];
  return `${big} ${look ? 'looks' : 'is'} ${formatRatio(r)} the size of ${small}`;
}

/**
 * Every item once per round, in a random order. Never the same item twice in a row, and, where
 * the round allows, never one `similar` to the last (e.g. two pairs that share a city).
 */
export function shuffleBag<T>(items: readonly T[], rand: () => number = Math.random, similar: (a: T, b: T) => boolean = () => false): () => T {
  let bag: T[] = [];
  let last: T | undefined;
  return () => {
    if (!bag.length) {
      bag = [...items];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    const ok = (x: T) => last === undefined || (x !== last && !similar(x, last));
    let i = bag.length - 1;
    while (i > 0 && !ok(bag[i])) i--;
    if (!ok(bag[i])) i = bag.findLastIndex((x) => x !== last);
    if (i < 0) i = bag.length - 1;
    last = bag.splice(i, 1)[0];
    return last;
  };
}

/** Room at the bottom for the caption bar. */
const PADDING = { top: 48, left: 40, right: 40, bottom: 104 };
/** Seconds from the start of each loop. */
const T = { fadeIn: 0.5, shrink: 2.8, settle: 4.8, fadeOut: 9.2, end: 10 };

type Phase = 'flat' | 'shrinking' | 'true';
type Data = Exclude<GeoJSONSourceSpecification['data'], string>;

const feature = (o: Outline): Data => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: o } });
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class TrueScaleDemo {
  readonly el: HTMLElement;
  private mapEl: HTMLElement;
  private step: HTMLElement;
  private caption: HTMLElement;
  private movingLabel: HTMLElement;
  private fixedLabel: HTMLElement;
  private map: MlMap | null = null;
  private raf = 0;
  private t0 = 0;
  private cycle = -1;
  private phase: Phase | null = null;
  private next: (() => Scene) | null = null;
  private scene: Scene | null = null;
  private moving: Outline | null = null;
  private opacity = 1;
  /** Bumped by stop(), so a start() still loading its data doesn't build a map afterwards. */
  private run = 0;

  constructor() {
    this.mapEl = h('div.demo-map', { 'aria-hidden': 'true' });
    this.step = h('span.demo-step.mono');
    this.caption = h('span.demo-caption', { 'aria-live': 'off' });
    this.movingLabel = h('span.demo-label.is-moving');
    this.fixedLabel = h('span.demo-label');
    this.el = h(
      'figure.demo',
      { role: 'img', 'aria-label': 'Pairs of cities shown first as a flat map draws them, then at their true size.' },
      this.mapEl,
      this.movingLabel,
      this.fixedLabel,
      h('figcaption.demo-bar', {}, this.step, this.caption),
    );
  }

  async start(style: StyleSpecification): Promise<void> {
    this.stop();
    const run = this.run;
    // The outlines load with the landing, not with the app.
    const { DEMO_PAIRS } = await import('../data/demo-outlines');
    if (run !== this.run) return;
    const draw = shuffleBag(DEMO_PAIRS, Math.random, (a, b) => a.some((city) => b.includes(city)));
    this.next = () => sceneFor(draw());
    const first = this.next();
    const map = new MlMap({
      container: this.mapEl,
      style,
      bounds: first.view,
      fitBoundsOptions: { padding: PADDING },
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
    });
    this.map = map;
    map.on('load', () => {
      const accent = cssVar('--accent') || '#ff7a1a';
      const fg = cssVar('--fg') || '#0a0a0a';
      const empty = feature([]);
      for (const id of ['demo-drawn', 'demo-moving', 'demo-fixed']) map.addSource(id, { type: 'geojson', data: empty });
      map.addLayer({ id: 'demo-fixed-fill', type: 'fill', source: 'demo-fixed', paint: { 'fill-color': fg, 'fill-opacity': 0.08 } });
      map.addLayer({ id: 'demo-fixed-line', type: 'line', source: 'demo-fixed', paint: { 'line-color': fg, 'line-width': 1.5 } });
      map.addLayer({
        id: 'demo-drawn-line',
        type: 'line',
        source: 'demo-drawn',
        paint: { 'line-color': fg, 'line-width': 1.25, 'line-dasharray': [2, 2], 'line-opacity': 0 },
      });
      map.addLayer({ id: 'demo-moving-fill', type: 'fill', source: 'demo-moving', paint: { 'fill-color': accent, 'fill-opacity': 0.2 } });
      map.addLayer({ id: 'demo-moving-line', type: 'line', source: 'demo-moving', paint: { 'line-color': accent, 'line-width': 2 } });
      this.show(first);
      this.t0 = performance.now();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.render(T.settle + 0.5);
      else this.loop();
    });
    map.on('resize', () => {
      if (this.scene) map.fitBounds(this.scene.view, { padding: PADDING, animate: false });
      this.placeLabels();
    });
  }

  stop(): void {
    this.run++;
    cancelAnimationFrame(this.raf);
    this.map?.remove();
    this.map = null;
    this.scene = null;
    this.phase = null;
    this.cycle = -1;
  }

  private show(scene: Scene): void {
    const map = this.map!;
    this.scene = scene;
    this.phase = null;
    map.fitBounds(scene.view, { padding: PADDING, animate: false });
    (map.getSource('demo-fixed') as GeoJSONSource).setData(feature(scene.fixed));
    (map.getSource('demo-drawn') as GeoJSONSource).setData(feature(scene.asDrawn));
    this.movingLabel.textContent = scene.north.name;
    this.fixedLabel.textContent = scene.south.name;
  }

  private loop = (): void => {
    const elapsed = (performance.now() - this.t0) / 1000;
    const cycle = Math.floor(elapsed / T.end);
    // A new loop, a new pair (the first loop already has one).
    if (cycle !== this.cycle) {
      if (this.cycle >= 0 && this.next) this.show(this.next());
      this.cycle = cycle;
    }
    this.render(elapsed % T.end);
    this.raf = requestAnimationFrame(this.loop);
  };

  private render(t: number): void {
    const map = this.map;
    const scene = this.scene;
    if (!map || !scene) return;
    const k = t < T.shrink ? 0 : t < T.settle ? ease((t - T.shrink) / (T.settle - T.shrink)) : 1;
    this.moving = blend(scene.asDrawn, scene.trueSize, k);
    (map.getSource('demo-moving') as GeoJSONSource | undefined)?.setData(feature(this.moving));

    // Fade the whole frame in and out around each pair, so the jump to the next one isn't seen.
    this.opacity = Math.max(0, Math.min(1, t / T.fadeIn, (T.end - t) / (T.end - T.fadeOut)));
    this.mapEl.style.opacity = String(this.opacity);
    // The dashed "as drawn" outline stays behind once the city shrinks.
    map.setPaintProperty('demo-drawn-line', 'line-opacity', k > 0 ? 0.6 : 0);
    this.placeLabels();
    this.setPhase(k === 0 ? 'flat' : k < 1 ? 'shrinking' : 'true');
  }

  /** Labels above their shapes, never on them. */
  private placeLabels(): void {
    const map = this.map;
    if (!map || !this.scene || !this.moving) return;
    const above = (el: HTMLElement, o: Outline) => {
      const b = boundsOf(o[0]);
      const p = map.project([(b.west + b.east) / 2, b.north]);
      el.style.transform = `translate(${p.x}px, ${p.y - 6}px) translate(-50%, -100%)`;
      el.style.opacity = String(this.opacity);
    };
    above(this.movingLabel, this.moving);
    above(this.fixedLabel, this.scene.fixed);
  }

  private setPhase(phase: Phase): void {
    const s = this.scene;
    if (!s || phase === this.phase) return;
    this.phase = phase;
    this.el.dataset.phase = phase;
    const lat = `${Math.round(Math.abs(s.northLat))}°${s.northLat >= 0 ? 'N' : 'S'}`;
    const [step, text] =
      phase === 'flat'
        ? ['Flat map', `On a normal web map, ${compare(s.north.name, s.south.name, s.flatRatio, true)}`]
        : phase === 'shrinking'
          ? ['True scale', `Taking out the stretch Mercator adds at ${lat}…`]
          : [
              'True size',
              `${compare(s.north.name, s.south.name, s.trueRatio, false)} · ${formatArea(s.northArea)} vs ${formatArea(s.southArea)}`,
            ];
    this.step.textContent = step;
    this.caption.textContent = text;
  }
}
