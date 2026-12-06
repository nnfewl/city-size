import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './maplibre-setup';
import { createPane, MAX_ZOOM, MIN_ZOOM } from './pane';
import { metersPerPixel, zoomFor } from './scale';
import { bindUrl, parseHash, Store, type ViewState } from './state';
import { DEFAULT_STYLE, isStyleId, resolveStyle, STYLES, styleMeta, type StyleId } from './styles';
import { assignHomes, HomeStore } from './homes';
import { SceneClient } from './scene';
import { NominatimClient } from './search';
import { fitScale, Sync } from './sync';
import { Dock } from './ui/dock';
import { h, svg } from './ui/dom';
import { icons } from './ui/icons';
import { Hinge } from './ui/hinge';
import { HomeMenu } from './ui/home-menu';
import { bindHomeMarkers } from './ui/home-markers';
import { SceneLayer } from './ui/scene-layer';
import { SearchBox } from './ui/search-box';
import { StyleSwitcher } from './ui/style-switcher';
import { toast } from './ui/toast';

const DEFAULT_STATE: ViewState = {
  metersPerPixel: metersPerPixel(9, -33.8688), // Sydney at zoom 9 (~127 m/px)
  linked: true,
  styleId: DEFAULT_STYLE,
  rings: true,
  panes: [
    { center: [151.2093, -33.8688], label: { name: 'Sydney', detail: 'New South Wales, Australia', anchor: [151.2093, -33.8688] } },
    { center: [-123.1207, 49.2827], label: { name: 'Vancouver', detail: 'British Columbia, Canada', anchor: [-123.1207, 49.2827] } },
  ],
};

const maxZoomFor = (id: StyleId) => styleMeta(id).maxZoom ?? MAX_ZOOM;

const parsed = parseHash(location.hash, DEFAULT_STATE, isStyleId);
const store = new Store({
  ...parsed,
  metersPerPixel: fitScale(parsed.metersPerPixel, parsed.panes.map((p) => p.center[1]), MIN_ZOOM, maxZoomFor(parsed.styleId)),
});
bindUrl(store);
const appEl = document.getElementById('app')!;
const panesEl = document.getElementById('panes')!;

const applyTheme = (id: StyleId) => {
  const theme = styleMeta(id).theme;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0a0a0a' : '#ffffff');
};
applyTheme(store.state.styleId);

const initialStyle = await resolveStyle(store.state.styleId).catch(() => resolveStyle(DEFAULT_STYLE));
const panes = store.state.panes.map(({ center }, index) =>
  createPane({
    index,
    parent: panesEl,
    center,
    zoom: zoomFor(store.state.metersPerPixel, center[1]),
    style: initialStyle,
    maxZoom: maxZoomFor(store.state.styleId),
  }),
);
const sync = new Sync(panes, store);
sync.setMaxZoom(maxZoomFor(store.state.styleId));

// Pane cards follow the store. Recentre jumps a pane back to its named place (that pane only).
panes.forEach((p, i) => (p.plate.onRecentre = (anchor) => sync.reposition([{ index: i, center: anchor }])));
const renderLabels = () => panes.forEach((p, i) => p.plate.setLabel(store.state.panes[i].label));
store.subscribe((s, prev) => s.panes.some((p, i) => p.label !== prev.panes[i].label) && renderLabels());
renderLabels();

// Search: moves only that pane's centre; never the scale, never the other pane.
const nominatim = new NominatimClient();
const SEARCH_SHORTCUTS = ['/', '⇧/'];
const searches = panes.map((p, i) => {
  const box = new SearchBox({
    paneLetter: String.fromCharCode(65 + i),
    shortcut: SEARCH_SHORTCUTS[i],
    client: nominatim,
    onPick: (r) => {
      store.update((s) => ({ panes: s.panes.map((ps, j) => (j === i ? { ...ps, label: r.label } : ps)) }));
      sync.reposition([{ index: i, center: r.center }]);
    },
  });
  p.plate.searchSlot.append(box.el);
  return box;
});

// Home pins: personal, saved in localStorage; markers on both maps.
const homes = new HomeStore();
const homeLabel = (home: { place: string; center: [number, number] }) => ({ name: 'Home', detail: home.place, anchor: home.center });
const sendHome = (moves: { index: number; home: { place: string; center: [number, number] } }[]) => {
  if (!moves.length) return;
  store.update((s) => ({
    panes: s.panes.map((ps, j) => {
      const m = moves.find((x) => x.index === j);
      return m ? { ...ps, label: homeLabel(m.home) } : ps;
    }),
  }));
  sync.reposition(moves.map((m) => ({ index: m.index, center: m.home.center })));
};
panes.forEach((p, i) => {
  bindHomeMarkers(p.map, homes);
  const menu = new HomeMenu(p.map, homes, {
    placeName: () => p.plate.currentPlaceName ?? 'Home',
    goHome: (home) => sendHome([{ index: i, home }]),
  });
  p.plate.actionsSlot.append(menu.el);
});
const goHomeAll = () => {
  if (!homes.all.length) return toast('No home set yet. Use the house button on a card.', 2400);
  const assigned = assignHomes(store.state.panes.map((p) => p.center), homes.all);
  sendHome(assigned.flatMap((home, index) => (home ? [{ index, home }] : [])));
};

// Satellite: the newest clear Sentinel-2 scene over each pane, with its date.
const sceneClient = new SceneClient();
const scenes = panes.map((p) => {
  const layer = new SceneLayer(p.map, sceneClient);
  p.overlay.append(layer.note);
  return layer;
});
const renderNotes = () => scenes.forEach((s) => s.setActive(store.state.styleId === 'satellite'));
renderNotes();

// Style switching: both panes, camera untouched.
let styleRequest = 0;
let pendingStyle: StyleId | null = null;
async function pickStyle(id: StyleId) {
  if (id === (pendingStyle ?? store.state.styleId)) return;
  const req = ++styleRequest;
  if (id === store.state.styleId) {
    // Picking the current style again cancels a pending switch.
    pendingStyle = null;
    switcher.setBusy(null);
    return;
  }
  pendingStyle = id;
  switcher.setBusy(id);
  try {
    const style = await resolveStyle(id);
    if (req !== styleRequest) return; // a newer pick won
    panes.forEach((p) => p.map.setStyle(style, { diff: false }));
    store.update({ styleId: id });
    if (sync.setMaxZoom(maxZoomFor(id))) toast(`${styleMeta(id).label} imagery stops at 10 m a pixel: zoomed out to its limit`, 2600);
    applyTheme(id);
    renderNotes();
  } catch {
    if (req === styleRequest) toast(`Couldn't load ${styleMeta(id).label} style. Check your connection.`, 2600);
  } finally {
    if (req === styleRequest) {
      pendingStyle = null;
      switcher.setBusy(null);
    }
  }
}

// Dock: style switcher + shared scale readout.
const dock = new Dock();
const switcher = new StyleSwitcher(store, pickStyle);
dock.styleSlot.append(switcher.el);

// Distance rings toggle.
const ringsBtn = h('button.dock-btn', { type: 'button', 'data-tip': 'Distance rings  R', 'data-tip-pos': 'top' }, svg(icons.rings));
const renderRings = () => {
  const on = store.state.rings;
  ringsBtn.setAttribute('aria-pressed', String(on));
  ringsBtn.setAttribute('aria-label', on ? 'Hide distance rings' : 'Show distance rings');
  panes.forEach((p) => p.rings.setVisible(on));
};
const toggleRings = () => store.update((s) => ({ rings: !s.rings }));
ringsBtn.addEventListener('click', toggleRings);
store.subscribe((s, prev) => s.rings !== prev.rings && renderRings());
renderRings();
dock.toggleSlot.append(ringsBtn);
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
  if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
  const n = Number(e.key);
  if (e.key === '/' || e.key === '?') searches[e.shiftKey || e.key === '?' ? 1 : 0].focus();
  else if (e.key === 'l' || e.key === 'L') actions.toggleLink();
  else if (e.key === 'x' || e.key === 'X') actions.swap();
  else if (e.key === 'r' || e.key === 'R') toggleRings();
  else if (e.key === 'h' || e.key === 'H') goHomeAll();
  else if (n >= 1 && n <= STYLES.length) void pickStyle(STYLES[n - 1].id);
  else return;
  e.preventDefault();
});

if (import.meta.env.DEV) {
  // Debug handle for manual and scripted checks; stripped from production builds.
  (window as unknown as { __cs: unknown }).__cs = { panes, store, sync, searches, homes, scenes };
}
