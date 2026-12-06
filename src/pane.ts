import { Plate } from './ui/plate';
import { CITY_NAMES } from './ui/city-marker';
import { Map as MlMap, NavigationControl, type StyleSpecification } from 'maplibre-gl';
import { Rings } from './ui/rings';
import { Ruler } from './ui/ruler';

export const MIN_ZOOM = 2;
export const MAX_ZOOM = 19;

export type Pane = {
  index: number;
  root: HTMLElement;
  /** Overlay slot for per-pane UI (search, labels, notes). */
  overlay: HTMLElement;
  map: MlMap;
  plate: Plate;
  rings: Rings;
};

type PaneOptions = {
  index: number;
  parent: HTMLElement;
  center: [number, number];
  zoom: number;
  style: StyleSpecification | string;
  maxZoom?: number;
};

/** Create one map pane: north-up, flat, with a metric ruler. */
export function createPane({ index, parent, center, zoom, style, maxZoom = MAX_ZOOM }: PaneOptions): Pane {
  const root = document.createElement('section');
  root.className = 'pane';
  root.dataset.pane = String(index);
  root.setAttribute('aria-label', `Map of the ${CITY_NAMES[index]}`);

  const mapEl = document.createElement('div');
  mapEl.className = 'pane-map';
  const overlay = document.createElement('div');
  overlay.className = 'pane-overlay';
  root.append(mapEl, overlay);
  parent.append(root);

  const map = new MlMap({
    container: mapEl,
    style,
    center,
    zoom,
    minZoom: MIN_ZOOM,
    maxZoom,
    // §7: rotation and tilt break the same-scale guarantee.
    bearing: 0,
    pitch: 0,
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    // No on-map credit: personal home-lab use, by the owner's choice. Source credits still
    // live on each style source in styles.ts; if this is ever hosted publicly, add an
    // AttributionControl back (OSM and EOX licences expect visible credit).
    attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();

  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');

  const plate = new Plate(index, map);
  overlay.append(plate.el);
  root.append(new Ruler(map).el);
  const rings = new Rings(map, root);
  // Rings sit above the map canvas but below the card, ruler and controls.
  root.insertBefore(rings.el, overlay);

  return { index, root, overlay, map, plate, rings };
}
