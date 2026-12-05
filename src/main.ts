import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './maplibre-setup';
import { createPane } from './pane';
import { metersPerPixel, zoomFor } from './scale';
import { DEFAULT_STYLE, styleUrl } from './styles';

const DEFAULT_CENTERS: [number, number][] = [
  [151.2093, -33.8688], // Sydney CBD
  [-123.1207, 49.2827], // Vancouver downtown
];
const DEFAULT_MPP = metersPerPixel(9, DEFAULT_CENTERS[0][1]);

const panesEl = document.getElementById('panes')!;

const panes = DEFAULT_CENTERS.map((center, index) =>
  createPane({
    index,
    parent: panesEl,
    center,
    zoom: zoomFor(DEFAULT_MPP, center[1]),
    style: styleUrl(DEFAULT_STYLE),
  }),
);

if (import.meta.env.DEV) {
  // Debug handle for manual and scripted checks; stripped from production builds.
  (window as unknown as { __cs: unknown }).__cs = { panes };
}
