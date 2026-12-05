import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './maplibre-setup';
import { createPane } from './pane';
import { metersPerPixel, zoomFor } from './scale';
import { DEFAULT_STYLE, styleUrl } from './styles';
import { Dock } from './ui/dock';
import type { PlaceLabel } from './ui/plate';

const DEFAULTS: { center: [number, number]; label: PlaceLabel }[] = [
  { center: [151.2093, -33.8688], label: { name: 'Sydney', detail: 'New South Wales, Australia' } },
  { center: [-123.1207, 49.2827], label: { name: 'Vancouver', detail: 'British Columbia, Canada' } },
];
const DEFAULT_MPP = metersPerPixel(9, DEFAULTS[0].center[1]);

const appEl = document.getElementById('app')!;
const panesEl = document.getElementById('panes')!;

const panes = DEFAULTS.map(({ center, label }, index) => {
  const pane = createPane({
    index,
    parent: panesEl,
    center,
    zoom: zoomFor(DEFAULT_MPP, center[1]),
    style: styleUrl(DEFAULT_STYLE),
  });
  pane.plate.setLabel(label);
  return pane;
});

const dock = new Dock();
dock.setScale(DEFAULT_MPP);
appEl.append(dock.el);

if (import.meta.env.DEV) {
  // Debug handle for manual and scripted checks; stripped from production builds.
  (window as unknown as { __cs: unknown }).__cs = { panes };
}
