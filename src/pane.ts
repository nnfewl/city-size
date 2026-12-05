import { Plate } from './ui/plate';
import { Map as MlMap, NavigationControl, ScaleControl, type StyleSpecification } from 'maplibre-gl';

export const MIN_ZOOM = 2;
export const MAX_ZOOM = 19;

export type Pane = {
  index: number;
  root: HTMLElement;
  /** Overlay slot for per-pane UI (search, labels, notes). */
  overlay: HTMLElement;
  map: MlMap;
  plate: Plate;
};

type PaneOptions = {
  index: number;
  parent: HTMLElement;
  center: [number, number];
  zoom: number;
  style: StyleSpecification | string;
};

/** Create one map pane: north-up, flat, metric scale bar. */
export function createPane({ index, parent, center, zoom, style }: PaneOptions): Pane {
  const root = document.createElement('section');
  root.className = 'pane';
  root.dataset.pane = String(index);
  root.setAttribute('aria-label', `Map ${String.fromCharCode(65 + index)}`);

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
    maxZoom: MAX_ZOOM,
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
  map.addControl(new ScaleControl({ unit: 'metric', maxWidth: 120 }), 'bottom-left');

  const plate = new Plate(String.fromCharCode(65 + index), map);
  overlay.append(plate.el);

  return { index, root, overlay, map, plate };
}
