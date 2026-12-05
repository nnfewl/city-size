import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './maplibre-setup';
import { createPane } from './pane';
import { metersPerPixel, zoomFor } from './scale';
import { bindUrl, parseHash, Store, type ViewState } from './state';
import { DEFAULT_STYLE, isStyleId, styleUrl } from './styles';
import { fitScale, Sync } from './sync';
import { Dock } from './ui/dock';
import { Hinge } from './ui/hinge';
import { toast } from './ui/toast';

const DEFAULT_STATE: ViewState = {
  metersPerPixel: metersPerPixel(9, -33.8688), // Sydney at zoom 9 (~127 m/px)
  linked: true,
  styleId: DEFAULT_STYLE,
  panes: [
    { center: [151.2093, -33.8688], label: { name: 'Sydney', detail: 'New South Wales, Australia' } },
    { center: [-123.1207, 49.2827], label: { name: 'Vancouver', detail: 'British Columbia, Canada' } },
  ],
};

const parsed = parseHash(location.hash, DEFAULT_STATE, isStyleId);
const store = new Store({
  ...parsed,
  metersPerPixel: fitScale(parsed.metersPerPixel, parsed.panes.map((p) => p.center[1])),
});
bindUrl(store);
const appEl = document.getElementById('app')!;
const panesEl = document.getElementById('panes')!;

const panes = store.state.panes.map(({ center }, index) =>
  createPane({
    index,
    parent: panesEl,
    center,
    zoom: zoomFor(store.state.metersPerPixel, center[1]),
    style: styleUrl(store.state.styleId),
  }),
);
const sync = new Sync(panes, store);

// Pane cards follow the store.
const renderLabels = () => panes.forEach((p, i) => p.plate.setLabel(store.state.panes[i].label));
store.subscribe((s, prev) => s.panes.some((p, i) => p.label !== prev.panes[i].label) && renderLabels());
renderLabels();

// Dock: shared scale readout.
const dock = new Dock();
dock.setScale(store.state.metersPerPixel);
store.subscribe((s) => dock.setScale(s.metersPerPixel));

// Hinge: link + swap.
const actions = {
  toggleLink() {
    store.update((s) => ({ linked: !s.linked }));
    toast(store.state.linked ? 'Panning linked' : 'Panning unlinked: scale still synced');
  },
  swap() {
    const [a, b] = store.state.panes;
    store.update({ panes: [{ ...a, label: b.label }, { ...b, label: a.label }] });
    sync.reposition([
      { index: 0, center: b.center },
      { index: 1, center: a.center },
    ]);
  },
};
const hinge = new Hinge(store, actions);
appEl.append(hinge.el, dock.el);

// Keyboard shortcuts (ignored while typing).
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest('input, textarea, [contenteditable]')) return;
  if (e.key === 'l' || e.key === 'L') actions.toggleLink();
  else if (e.key === 'x' || e.key === 'X') actions.swap();
  else return;
  e.preventDefault();
});

if (import.meta.env.DEV) {
  // Debug handle for manual and scripted checks; stripped from production builds.
  (window as unknown as { __cs: unknown }).__cs = { panes, store, sync };
}
