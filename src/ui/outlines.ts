import { Marker, type GeoJSONSource, type GeoJSONSourceSpecification, type MapLayerMouseEvent, type MapLayerTouchEvent, type Map as MlMap } from 'maplibre-gl';
import { groundSize, type Outline } from '../boundary';
import { EARTH_RADIUS, metersPerPixel } from '../scale';
import type { LngLat } from '../state';

const OWN = 'place-own';
const GHOST = 'place-ghost';
/** Layer ids, bottom to top. Other overlays (the satellite scene) go below the first. */
export const OUTLINE_LAYERS = [`${OWN}-fill`, `${OWN}-line`, `${GHOST}-fill`, `${GHOST}-line`] as const;

const FILL_OPACITY = 0.1;
/** The tint fades out between these place-size / view-size ratios: once you're inside a place it's just an edge. */
const FILL_FADE = [1.5, 4] as const;

/** The ghost tint: faint, so the map reads through it; stronger while it's held. */
const GHOST_FILL = [0.05, 0.14] as const;
/** The ghost can be grabbed while it's at most this many times the view's size; past that, dragging pans. */
const GRAB_MAX = 1.6;

type Shapes = { own: Outline | null; ghost: Outline | null; ghostCentre?: LngLat | null; ghostName?: string | null };

/** The shape's top: its northernmost point (where its name tag sits). */
const topOf = (o: Outline): LngLat => {
  let top = o[0][0][0];
  for (const poly of o) for (const p of poly[0]) if (p[1] > top[1]) top = p;
  return top;
};

/** A drag of the other place, in this pane: metres east and north, and a turn in degrees (anticlockwise). */
export type GhostDrag = { east: number; north: number; turn: number };
export type GhostDragHandler = (d: GhostDrag, phase: 'start' | 'move' | 'end') => void;

const toRad = (d: number) => (d * Math.PI) / 180;

type Data = Exclude<GeoJSONSourceSpecification['data'], string>;

const toFeature = (o: Outline | null): Data =>
  o
    ? { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: o } }
    : { type: 'FeatureCollection', features: [] };

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * A pane's outlines: its own place (solid, accent) and the other pane's place moved here at
 * true ground size (dashed, in the chrome's foreground colour so it reads on every style).
 */
export class OutlineLayer {
  private shapes: Shapes = { own: null, ghost: null };
  private visible = true;
  /** Larger side of the own place, metres (for the fill fade). */
  private ownSize = 0;
  private ghostSize = 0;
  private held = false;
  /** The other place's name, just above its dashed shape, so it isn't mistaken for this place. */
  private tag = new Marker({ element: Object.assign(document.createElement('div'), { className: 'ghost-tag' }), anchor: 'bottom', offset: [0, -6] });

  constructor(
    private map: MlMap,
    onDrag?: GhostDragHandler,
  ) {
    // setStyle drops custom layers; re-add with the new theme's colours.
    map.on('style.load', () => this.mount());
    map.on('zoom', () => this.updateFill());
    if (map.isStyleLoaded()) this.mount();
    if (onDrag) this.bindDrag(onDrag);
  }

  private updateTag(): void {
    const { ghost, ghostName } = this.shapes;
    if (!ghost || !ghostName || !this.visible) return void this.tag.remove();
    const el = this.tag.getElement();
    el.textContent = ghostName;
    el.title = `${ghostName}, moved here at its true size`;
    this.tag.setLngLat(topOf(ghost));
    if (!el.isConnected) this.tag.addTo(this.map);
  }

  /** The view's larger side, metres. */
  private viewSize(): number {
    const { clientWidth, clientHeight } = this.map.getContainer();
    return Math.max(clientWidth, clientHeight) * metersPerPixel(this.map.getZoom(), this.map.getCenter().lat);
  }

  private grabbable(): boolean {
    return this.visible && !!this.shapes.ghost && this.ghostSize <= GRAB_MAX * this.viewSize();
  }

  /**
   * Drag the other place: press on its tint and move; Shift-drag turns it about its centre (a
   * second finger stays the map's, for pinch zoom). While the shape is too big to see whole,
   * pressing on it pans the map as usual.
   */
  private bindDrag(onDrag: GhostDragHandler): void {
    const map = this.map;
    const layer = `${GHOST}-fill`;
    const canvas = map.getCanvasContainer();
    let last: LngLat | null = null;
    let turning = false;
    const local = (from: LngLat, to: LngLat) => ({
      east: toRad(to[0] - from[0]) * EARTH_RADIUS * Math.cos(toRad((from[1] + to[1]) / 2)),
      north: toRad(to[1] - from[1]) * EARTH_RADIUS,
    });
    const angle = (p: LngLat) => {
      const c = this.shapes.ghostCentre;
      if (!c) return 0;
      const { east, north } = local(c, p);
      return (Math.atan2(north, east) * 180) / Math.PI;
    };
    const move = (p: LngLat) => {
      if (!last) return;
      if (turning) {
        let turn = angle(p) - angle(last);
        turn = ((turn + 540) % 360) - 180;
        onDrag({ east: 0, north: 0, turn }, 'move');
      } else onDrag({ ...local(last, p), turn: 0 }, 'move');
      last = p;
    };
    const end = () => {
      if (!last) return;
      last = null;
      this.held = false;
      canvas.style.cursor = '';
      this.updateFill();
      onDrag({ east: 0, north: 0, turn: 0 }, 'end');
      map.off('mousemove', onMouseMove);
      map.off('touchmove', onTouchMove);
      window.removeEventListener('mouseup', end);
      map.off('touchend', end);
      map.off('touchcancel', end);
    };
    const onMouseMove = (e: MapLayerMouseEvent) => move([e.lngLat.lng, e.lngLat.lat]);
    const onTouchMove = (e: MapLayerTouchEvent) => {
      if (e.points.length !== 1) return end();
      e.preventDefault();
      move([e.lngLat.lng, e.lngLat.lat]);
    };
    const start = (p: LngLat, shift: boolean) => {
      last = p;
      turning = shift;
      this.held = true;
      canvas.style.cursor = 'grabbing';
      this.updateFill();
      onDrag({ east: 0, north: 0, turn: 0 }, 'start');
    };
    map.on('mousedown', layer, (e) => {
      if (e.originalEvent.button !== 0 || !this.grabbable()) return;
      e.preventDefault(); // no map pan for this press
      start([e.lngLat.lng, e.lngLat.lat], e.originalEvent.shiftKey);
      map.on('mousemove', onMouseMove);
      window.addEventListener('mouseup', end);
    });
    map.on('touchstart', layer, (e) => {
      if (e.points.length !== 1 || !this.grabbable()) return;
      e.preventDefault();
      start([e.lngLat.lng, e.lngLat.lat], false);
      map.on('touchmove', onTouchMove);
      map.on('touchend', end);
      map.on('touchcancel', end);
    });
    map.on('mousemove', layer, () => {
      if (!this.held) canvas.style.cursor = this.grabbable() ? 'grab' : '';
    });
    map.on('mouseleave', layer, () => {
      if (!this.held) canvas.style.cursor = '';
    });
  }

  set(shapes: Shapes): void {
    this.shapes = shapes;
    const size = shapes.own ? groundSize(shapes.own) : null;
    this.ownSize = size ? Math.max(size.width, size.height) : 0;
    const g = shapes.ghost ? groundSize(shapes.ghost) : null;
    this.ghostSize = g ? Math.max(g.width, g.height) : 0;
    this.updateTag();
    if (!this.map.getSource(OWN)) return this.mount();
    (this.map.getSource(OWN) as GeoJSONSource).setData(toFeature(shapes.own));
    (this.map.getSource(GHOST) as GeoJSONSource).setData(toFeature(shapes.ghost));
    this.updateFill();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.updateTag();
    for (const id of OUTLINE_LAYERS)
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  private updateFill(): void {
    if (!this.map.getLayer(`${OWN}-fill`)) return;
    const view = this.viewSize();
    const [from, to] = FILL_FADE;
    const fade = (size: number) => Math.min(1, Math.max(0, (to - size / view) / (to - from)));
    this.map.setPaintProperty(`${OWN}-fill`, 'fill-opacity', FILL_OPACITY * fade(this.ownSize));
    // Grabbable shapes get a faint tint (and the hand cursor); too big to grab, just the dashed edge.
    const ghost = this.held ? GHOST_FILL[1] : this.grabbable() ? GHOST_FILL[0] : 0;
    this.map.setPaintProperty(`${GHOST}-fill`, 'fill-opacity', ghost);
  }

  private mount(): void {
    const map = this.map;
    try {
      for (const id of [...OUTLINE_LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of [OWN, GHOST]) if (map.getSource(id)) map.removeSource(id);
      map.addSource(OWN, { type: 'geojson', data: toFeature(this.shapes.own) });
      map.addSource(GHOST, { type: 'geojson', data: toFeature(this.shapes.ghost) });
    } catch {
      return; // style not ready yet: style.load mounts it
    }
    const accent = cssVar('--accent') || '#ff7a1a';
    const fg = cssVar('--fg') || '#0a0a0a';
    const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
    map.addLayer({ id: `${OWN}-fill`, type: 'fill', source: OWN, paint: { 'fill-color': accent, 'fill-opacity': FILL_OPACITY } }, before);
    map.addLayer(
      {
        id: `${OWN}-line`,
        type: 'line',
        source: OWN,
        layout: { 'line-join': 'round' },
        paint: { 'line-color': accent, 'line-width': 2 },
      },
      before,
    );
    // The ghost's fill is also what you grab; at opacity 0 MapLibre still finds it under the pointer.
    map.addLayer({ id: `${GHOST}-fill`, type: 'fill', source: GHOST, paint: { 'fill-color': fg, 'fill-opacity': 0 } }, before);
    map.addLayer(
      {
        id: `${GHOST}-line`,
        type: 'line',
        source: GHOST,
        layout: { 'line-join': 'round' },
        paint: { 'line-color': fg, 'line-width': 1.75, 'line-dasharray': [2, 1.5], 'line-opacity': 0.9 },
      },
      before,
    );
    this.setVisible(this.visible);
    this.updateFill();
  }
}
