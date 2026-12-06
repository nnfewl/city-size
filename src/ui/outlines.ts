import type { GeoJSONSource, GeoJSONSourceSpecification, Map as MlMap } from 'maplibre-gl';
import type { Outline } from '../boundary';

const OWN = 'place-own';
const GHOST = 'place-ghost';
/** Layer ids, bottom to top. Other overlays (the satellite scene) go below the first. */
export const OUTLINE_LAYERS = [`${OWN}-fill`, `${GHOST}-fill`, `${OWN}-line`, `${GHOST}-line`] as const;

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

  constructor(private map: MlMap) {
    // setStyle drops custom layers; re-add with the new theme's colours.
    map.on('style.load', () => this.mount());
    if (map.isStyleLoaded()) this.mount();
  }

  set(shapes: Shapes): void {
    this.shapes = shapes;
    if (!this.map.getSource(OWN)) return this.mount();
    (this.map.getSource(OWN) as GeoJSONSource).setData(toFeature(shapes.own));
    (this.map.getSource(GHOST) as GeoJSONSource).setData(toFeature(shapes.ghost));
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
    map.addLayer({ id: `${OWN}-fill`, type: 'fill', source: OWN, paint: { 'fill-color': accent, 'fill-opacity': 0.1 } }, before);
    map.addLayer({ id: `${GHOST}-fill`, type: 'fill', source: GHOST, paint: { 'fill-color': fg, 'fill-opacity': 0.06 } }, before);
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
  }
}
