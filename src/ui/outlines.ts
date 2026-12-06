import type { GeoJSONSource, GeoJSONSourceSpecification, Map as MlMap } from 'maplibre-gl';
import { groundSize, type Outline } from '../boundary';
import { metersPerPixel } from '../scale';

const OWN = 'place-own';
const GHOST = 'place-ghost';
/** Layer ids, bottom to top. Other overlays (the satellite scene) go below the first. */
export const OUTLINE_LAYERS = [`${OWN}-fill`, `${OWN}-line`, `${GHOST}-line`] as const;

const FILL_OPACITY = 0.1;
/** The tint fades out between these place-size / view-size ratios: once you're inside a place it's just an edge. */
const FILL_FADE = [1.5, 4] as const;

type Shapes = { own: Outline | null; ghost: Outline | null };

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

  constructor(private map: MlMap) {
    // setStyle drops custom layers; re-add with the new theme's colours.
    map.on('style.load', () => this.mount());
    map.on('zoom', () => this.updateFill());
    if (map.isStyleLoaded()) this.mount();
  }

  set(shapes: Shapes): void {
    this.shapes = shapes;
    const size = shapes.own ? groundSize(shapes.own) : null;
    this.ownSize = size ? Math.max(size.width, size.height) : 0;
    if (!this.map.getSource(OWN)) return this.mount();
    (this.map.getSource(OWN) as GeoJSONSource).setData(toFeature(shapes.own));
    (this.map.getSource(GHOST) as GeoJSONSource).setData(toFeature(shapes.ghost));
    this.updateFill();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const id of OUTLINE_LAYERS)
      if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  private updateFill(): void {
    if (!this.map.getLayer(`${OWN}-fill`)) return;
    const { clientWidth, clientHeight } = this.map.getContainer();
    const view = Math.max(clientWidth, clientHeight) * metersPerPixel(this.map.getZoom(), this.map.getCenter().lat);
    const ratio = this.ownSize / view;
    const [from, to] = FILL_FADE;
    const k = Math.min(1, Math.max(0, (to - ratio) / (to - from)));
    this.map.setPaintProperty(`${OWN}-fill`, 'fill-opacity', FILL_OPACITY * k);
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
