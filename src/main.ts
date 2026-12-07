import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource/instrument-serif/latin-400-italic.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './maplibre-setup';
import { boundsOf, extentAround, fitScale as fitToShapes, focusOf, mainPolygon, outlineArea, type Outline } from './boundary';
import { centredShape, fromLocal, invert, LAYOUT_LABEL, LAYOUT_MODES, placementFor, placeOther, type LayoutMode, type Placement } from './layout';
import { pairKey, randomPair, type Pair } from './pairs';
import { createPane, MAX_ZOOM, MIN_ZOOM } from './pane';
import { metersPerPixel, zoomFor } from './scale';
import { bindUrl, formatHash, parseHash, Store, type LngLat, type ViewState } from './state';
import { DEFAULT_STYLE, isStyleId, resolveStyle, STYLES, styleMeta, type StyleId } from './styles';
import { assignHomes, HomeStore } from './homes';
import { SceneClient } from './scene';
import { NominatimClient, type Boundary, type SearchResult } from './search';
import { CITY_NAMES } from './ui/city-marker';
import { PlaceSearch } from './photon';
import { loadPlaceIndex } from './place-index';
import { fitScale, Sync } from './sync';
import { Dock } from './ui/dock';
import { h, svg } from './ui/dom';
import { icons } from './ui/icons';
import { Hinge } from './ui/hinge';
import { Landing } from './ui/landing';
import { HomeMenu } from './ui/home-menu';
import { bindHomeMarkers } from './ui/home-markers';
import { tourSteps } from './tour-steps';
import { LayoutMenu } from './ui/layout-menu';
import { Tour, tourSeen } from './ui/tour';
import { OutlineLayer, type GhostDrag } from './ui/outlines';
import { ResultBar } from './ui/result';
import { SceneLayer } from './ui/scene-layer';
import { SearchBox } from './ui/search-box';
import { StyleSwitcher } from './ui/style-switcher';
import { toast } from './ui/toast';
import { isUrbanId, urbanArea, urbanFine } from './urban';

// A like-for-like pair: both are metropolitan areas. (Nominatim's plain "Vancouver" is the
// 115 km² city proper, which would make Sydney look ~100× bigger.)
const DEFAULT_STATE: ViewState = {
  metersPerPixel: metersPerPixel(8.2, -33.8688), // Sydney at zoom 8.2 (~220 m/px): both metros fit
  linked: true,
  styleId: DEFAULT_STYLE,
  rings: true,
  outlines: true,
  layout: 'overlap',
  free: { dx: 0, dy: 0, rot: 0 },
  panes: [
    {
      center: [151.2093, -33.8688],
      label: { name: 'Greater Sydney', detail: 'New South Wales, Australia', anchor: [151.2093, -33.8688], osm: 'M90001' },
    },
    {
      center: [-123.1207, 49.2827],
      label: { name: 'Metro Vancouver', detail: 'British Columbia, Canada', anchor: [-123.1207, 49.2827], osm: 'R2218280' },
    },
  ],
};

const maxZoomFor = (id: StyleId) => styleMeta(id).maxZoom ?? MAX_ZOOM;

const parsed = parseHash(location.hash, DEFAULT_STATE, isStyleId);
const store = new Store({
  ...parsed,
  metersPerPixel: fitScale(parsed.metersPerPixel, parsed.panes.map((p) => p.center[1]), MIN_ZOOM, maxZoomFor(parsed.styleId)),
});
/** Bare URL: start on the landing page. The hash is only written once you're in the app. */
let view: 'landing' | 'app' = location.hash ? 'app' : 'landing';
bindUrl(store, 300, () => view === 'app');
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
// Typing: the in-memory index answers instantly, Photon fills in the rest (Nominatim on Enter if it fails).
const placeSearch = new PlaceSearch(nominatim);
const SEARCH_SHORTCUTS = ['/', '⇧/'];
/** Which panes hold a place the visitor chose (a search pick, a pair, or a shared link), not a default. */
const chosen = [!!location.hash, !!location.hash];
const chosenNames = () => store.state.panes.map((p, i) => (chosen[i] ? p.label?.name : undefined)) as [string | undefined, string | undefined];
const pickPlace = (i: number, r: SearchResult) => {
  chosen[i] = true;
  store.update((s) => ({ panes: s.panes.map((ps, j) => (j === i ? { ...ps, label: r.label } : ps)) }));
  sync.reposition([{ index: i, center: r.center }]);
};
const searches = panes.map((p, i) => {
  const box = new SearchBox({
    cityName: CITY_NAMES[i],
    shortcut: SEARCH_SHORTCUTS[i],
    search: placeSearch,
    index: loadPlaceIndex,
    near: () => store.state.panes[i].center,
    onPick: (r) => pickPlace(i, r),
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

// Place outlines and the size comparison. Each pane draws its own place, plus the other pane's
// place at true ground size, laid over it by the layout (best overlap, centres, side by side, or
// where the user dragged it). Areas: measured from the outlines we draw.
/** area: measured from the outline we draw, so the numbers always match the shapes. */
type Place = { boundary: Boundary; area: number; anchor: LngLat };
const outlines = panes.map((p, i) => new OutlineLayer(p.map, (d, phase) => dragGhost(i, d, phase)));
let places: (Place | null)[] = panes.map(() => null);
let placeRequest = 0;

async function loadPlaces(): Promise<void> {
  const req = ++placeRequest;
  const labels = store.state.panes.map((p) => p.label);
  const ids = labels.flatMap((l) => (l?.osm ? [l.osm] : []));
  const osmIds = ids.filter((id) => !isUrbanId(id));
  let found = new Map<string, Boundary | null>();
  if (ids.length === labels.length && store.state.outlines) result.loading(labels.map((l) => l!.name));
  try {
    if (osmIds.length) found = await nominatim.lookup(osmIds);
  } catch {
    // Offline or rate-limited: no outlines this time; the maps still work.
  }
  const next = await Promise.all(
    labels.map(async (l): Promise<Place | null> => {
      if (l && isUrbanId(l.osm)) {
        // A metro area from the bundled outlines: its own outline and area, no lookup.
        const urban = await urbanArea(l.osm).catch(() => null);
        if (!urban) return null;
        const center = l.anchor ?? focusOf(urban.outline);
        return { boundary: { osm: l.osm, center, label: l, outline: urban.outline }, area: outlineArea(urban.outline), anchor: center };
      }
      const boundary = l?.osm ? found.get(l.osm) : null;
      if (!l || !boundary) return null;
      return { boundary, area: outlineArea(boundary.outline), anchor: l.anchor ?? boundary.center };
    }),
  );
  if (req !== placeRequest) return;
  places = next;
  // A new pair in the free layout starts from its best overlap, not the last pair's drag.
  const pair = pairOf(store.state);
  if (pair !== pairShown && places.every(Boolean)) {
    pairShown = pair;
    if (store.state.layout === 'free') {
      const [a, b] = places as Place[];
      store.update({ free: placementFor('overlap', a.boundary.outline, b.boundary.outline, store.state.free) });
    }
  }
  renderPlaces();
  void sharpen(req);
}

/** Past this, a place is a country or a big region: its ~10 m outline would run to megabytes. */
const SHARPEN_MAX_M2 = 150_000e6;

/**
 * Swap each light outline (drawn at once) for its sharp one: ~30 m for the official metros, ~10 m
 * from OpenStreetMap for cities and regions. The area is measured again on the sharp line.
 */
async function sharpen(req: number): Promise<void> {
  await Promise.all(
    places.map(async (p, i) => {
      if (!p) return;
      const id = p.boundary.osm;
      const load = isUrbanId(id) ? urbanFine(id) : p.area <= SHARPEN_MAX_M2 ? nominatim.lookupFine(id) : null;
      const fine = load && (await load.catch(() => null));
      if (!fine || req !== placeRequest || places[i] !== p) return;
      places[i] = { ...p, boundary: { ...p.boundary, outline: fine }, area: outlineArea(fine) };
      renderPlaces();
    }),
  );
}

/** The two places on screen, either way round (a swap keeps the drag, inverted). */
const pairOf = (s: ViewState) => s.panes.map((p) => p.label?.osm ?? '').sort().join('+');
let pairShown = pairOf(store.state);

/** Dragging the other place in pane `i` (moves are in that pane's metres) makes the layout free. */
function dragGhost(i: number, d: GhostDrag, phase: 'start' | 'move' | 'end'): void {
  if (phase === 'end') return;
  if (phase === 'start') {
    const p = placement();
    if (p && store.state.layout !== 'free') store.update({ layout: 'free', free: p });
    return;
  }
  const p = store.state.free;
  const q = i === 0 ? p : invert(p);
  const moved = { dx: q.dx + d.east, dy: q.dy + d.north, rot: q.rot + d.turn };
  store.update({ free: i === 0 ? moved : invert(moved) });
}

/** Turn the other place by `deg` (anticlockwise), keeping where it is. */
function turnGhost(deg: number): void {
  const p = placement();
  if (!p) return;
  const rot = ((((p.rot + deg) % 360) + 540) % 360) - 180;
  store.update({ layout: 'free', free: { ...p, rot } });
}

/** Pick a layout and frame both shapes for it. */
function setLayout(mode: LayoutMode): void {
  if (mode === 'free' && store.state.layout !== 'free') {
    // Free starts where the shape is now; drag from there.
    const p = placement();
    store.update({ layout: 'free', ...(p ? { free: p } : {}) });
  } else store.update({ layout: mode });
  toast(`Layout: ${LAYOUT_LABEL[mode]}${mode === 'free' ? '. Drag the dashed shape' : ''}`, 1600);
  fitBoth(true);
}

let renderFrame = 0;
store.subscribe((s, prev) => {
  if (s.layout === prev.layout && s.free === prev.free) return;
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    renderPlaces();
  });
});

/** Where the second place sits over the first (pane 0's view; pane 1 sees it inverted), or null. */
function placement(): Placement | null {
  const [a, b] = places;
  if (!a || !b) return null;
  return placementFor(store.state.layout, a.boundary.outline, b.boundary.outline, store.state.free);
}

/** The other place drawn in pane `i`: laid out by `p`, or (with only one place known) nothing. */
function ghostIn(i: number, p: Placement | null): { ghost: Outline; centre: [number, number] } | null {
  const own = places[i];
  const other = places[1 - i];
  if (!own || !other || !p) return null;
  const q = i === 0 ? p : invert(p);
  const ghost = placeOther(own.boundary.outline, other.boundary.outline, q, false);
  // Its centre (what Shift-drag turns it about): q's offset from this place's centre.
  const centre = fromLocal([[[[q.dx, q.dy]]]], centredShape(own.boundary.outline).centre)[0][0][0];
  return { ghost, centre };
}

function renderPlaces(): void {
  const p = placement();
  panes.forEach((_, i) => {
    const g = ghostIn(i, p);
    const other = places[1 - i] && (store.state.panes[1 - i].label?.name ?? places[1 - i]!.boundary.label.name);
    outlines[i].set({ own: places[i]?.boundary.outline ?? null, ghost: g?.ghost ?? null, ghostCentre: g?.centre ?? null, ghostName: other });
  });
  const [a, b] = places.map((p, i) => p && { name: store.state.panes[i].label?.name ?? p.boundary.label.name, area: p.area });
  result.set(a, b);
  result.el.classList.toggle('is-off', !store.state.outlines);
}

/** Frame both places: the scale that fits the larger, each pane centred on its own place. */
function fitBoth(quiet = false): void {
  const shown = places.flatMap((p, index) => (p ? [{ index, p }] : []));
  if (!shown.length) return quiet ? undefined : toast('Search for a city, region or country to see its outline', 2400);
  const { clientWidth, clientHeight } = panes[0].map.getContainer();
  // Both shapes on each pane, still centred on the place (so its card stays on its name).
  const lay = placement();
  const sizes = shown.flatMap(({ index, p }) => {
    const g = ghostIn(index, lay);
    return [extentAround(p.boundary.outline, p.anchor), ...(g ? [extentAround(g.ghost, p.anchor)] : [])];
  });
  store.update({ metersPerPixel: fitToShapes(sizes, clientWidth, clientHeight) });
  sync.reposition(shown.map(({ index, p }) => ({ index, center: p.anchor })));
}

const result = new ResultBar(() => fitBoth());
const placeKey = (s: ViewState) => s.panes.map((p) => `${p.label?.osm ?? ''}@${p.label?.anchor?.join(',') ?? ''}`).join('|');
/** The latest outline load; a pair waits on it before fitting. */
let placesLoading = loadPlaces();
store.subscribe((s, prev) => {
  if (placeKey(s) !== placeKey(prev)) placesLoading = loadPlaces();
});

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
const dock = new Dock(() => showLanding());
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

// Outlines + size sentence toggle.
const outlinesBtn = h('button.dock-btn', { type: 'button', 'data-tip': 'Outlines & size  O', 'data-tip-pos': 'top' }, svg(icons.outline));
const renderOutlines = () => {
  const on = store.state.outlines;
  outlinesBtn.setAttribute('aria-pressed', String(on));
  outlinesBtn.setAttribute('aria-label', on ? 'Hide outlines and size' : 'Show outlines and size');
  outlines.forEach((o) => o.setVisible(on));
  result.el.classList.toggle('is-off', !on);
};
const toggleOutlines = () => store.update((s) => ({ outlines: !s.outlines }));
outlinesBtn.addEventListener('click', toggleOutlines);
store.subscribe((s, prev) => s.outlines !== prev.outlines && renderOutlines());
renderOutlines();
dock.toggleSlot.append(outlinesBtn);

// Layout of the other place over each map.
const layoutMenu = new LayoutMenu(store, setLayout, () => setLayout('overlap'));
dock.toggleSlot.append(layoutMenu.el);

// The walkthrough: every feature, tried as you go. First visit to the app, the help button, or T.
const helpBtn = h('button.dock-btn', { type: 'button', 'aria-label': 'Take the tour', 'data-tip': 'Tour  T', 'data-tip-pos': 'top' }, svg(icons.help));
dock.toggleSlot.append(helpBtn);
/** The dashed shape in the left map, on screen (clipped to that map), for the tour to point at. */
function ghostRect(): DOMRect | null {
  const g = ghostIn(0, placement());
  if (!g || !store.state.outlines) return null;
  const map = panes[0].map;
  const b = boundsOf(mainPolygon(g.ghost));
  const box = map.getContainer().getBoundingClientRect();
  const nw = map.project([b.west, b.north]);
  const se = map.project([b.east, b.south]);
  const x0 = Math.max(box.left, box.left + nw.x);
  const y0 = Math.max(box.top, box.top + nw.y);
  const x1 = Math.min(box.right, box.left + se.x);
  const y1 = Math.min(box.bottom, box.top + se.y);
  return x1 - x0 > 4 && y1 - y0 > 4 ? new DOMRect(x0, y0, x1 - x0, y1 - y0) : null;
}
// Built on first use: the hinge and the rest of the chrome exist by then.
let tour: Tour | null = null;
const makeTour = () =>
  new Tour(
    tourSteps({
      store,
      plates: panes.map((p) => p.plate.el),
      panes: panes.map((p) => p.map.getContainer()),
      result: result.el,
      hinge: hinge.el,
      styles: switcher.el,
      rings: ringsBtn,
      outlines: outlinesBtn,
      layout: layoutMenu.el,
      scale: dock.el.querySelector<HTMLElement>('.scale-readout')!,
      ghostRect,
      names: () => {
        const n = places.map((p, i) => p && (store.state.panes[i].label?.name ?? p.boundary.label.name));
        return n[0] && n[1] ? [n[0], n[1]] : null;
      },
    }),
  );
function startTour(): void {
  if (view !== 'app') return;
  tour ??= makeTour();
  if (!tour.isOpen) tour.start();
}
helpBtn.addEventListener('click', startTour);
/** First time in the app: the tour, once the places have their shapes. */
function maybeStartTour(): void {
  if (tourSeen()) return;
  void placesLoading.then(() => window.setTimeout(() => !tourSeen() && startTour(), 900));
}

const cycleLayout = () => setLayout(LAYOUT_MODES[(LAYOUT_MODES.indexOf(store.state.layout) + 1) % LAYOUT_MODES.length]);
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
    // The pairing seen from the other side: the free drag goes with it.
    store.update((s) => ({ panes: [{ ...a, label: b.label }, { ...b, label: a.label }], free: invert(s.free) }));
    sync.reposition([
      { index: 0, center: b.center },
      { index: 1, center: a.center },
    ]);
  },
};
const hinge = new Hinge(store, actions);
appEl.append(hinge.el, result.el, dock.el);

// Landing page: the app's first state at the bare URL. A shared link (#…) opens the app directly.
// Entering the app pushes a history entry, so Back returns here; the dock's logo does too.
const landingSearches = panes.map(
  (_, i) =>
    new SearchBox({
      cityName: CITY_NAMES[i],
      shortcut: SEARCH_SHORTCUTS[i],
      search: placeSearch,
      index: loadPlaceIndex,
      placeholder: i === 0 ? 'Your city' : 'Any other place',
      keepPick: true,
      onPick: (r) => pickPlace(i, r),
    }),
) as [SearchBox, SearchBox];

function enterApp(push = true): void {
  if (view === 'app') return;
  view = 'app';
  if (push) history.pushState(null, '', formatHash(store.state));
  landing.hide();
  appEl.classList.add('is-entering');
  window.setTimeout(() => appEl.classList.remove('is-entering'), 1400);
  maybeStartTour();
}

function showLanding(push = true): void {
  if (view === 'landing' && landing.isOpen) return;
  view = 'landing';
  tour?.close();
  if (push) history.pushState(null, '', location.pathname + location.search);
  landing.show(chosenNames());
}

/** Put a ready-made pair on the panes, centred on each mainland, then frame both. */
async function applyPair(pair: Pair): Promise<void> {
  const sides = [pair.a, pair.b];
  chosen.fill(true);
  store.update((s) => ({
    panes: s.panes.map((ps, i) => ({ ...ps, label: { name: sides[i].name, detail: sides[i].detail, anchor: sides[i].center, osm: sides[i].osm } })),
  }));
  sync.reposition(sides.map((side, index) => ({ index, center: side.center })));
  enterApp();
  await placesLoading;
  const stillThisPair = () => store.state.panes.every((p, i) => p.label?.osm === sides[i].osm);
  if (!stillThisPair()) return;
  // Centre each pane on its mainland (Greenland's own point sits far up the ice sheet).
  store.update((s) => ({
    panes: s.panes.map((ps, i) => {
      const outline = places[i]?.boundary.outline;
      return outline && ps.label ? { ...ps, label: { ...ps.label, anchor: focusOf(outline) } } : ps;
    }),
  }));
  await placesLoading;
  if (stillThisPair()) fitBoth(true);
}

const landing = new Landing({
  searches: landingSearches,
  onPair: (pair) => void applyPair(pair),
  onSurprise: () => void applyPair(randomPair(pairKey(store.state.panes[0].label?.osm, store.state.panes[1].label?.osm))),
  onCompare: () => void compare(),
  // Nothing chosen yet: open on a ready-made pair rather than a built-in default.
  onOpenMap: () => (chosen.every(Boolean) ? void compare() : void applyPair(randomPair())),
  demoStyle: () => resolveStyle(styleMeta(store.state.styleId).theme === 'dark' ? 'dark' : 'light'),
});
appEl.append(landing.el);
if (view === 'app') maybeStartTour();
window.addEventListener('popstate', () => (location.hash ? enterApp(false) : showLanding(false)));
if (view === 'landing') landing.show(chosenNames());

/** Compare: take what's typed in each box (as Enter would), and go once both places are chosen. */
async function compare(): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const box = landingSearches[i];
    if (box.unpicked) await box.commit();
    if (!chosen[i]) return box.focus(); // still nothing here: ask for it, don't invent one
  }
  enterApp();
  void placesLoading.then(() => fitBoth(true));
}

// Keyboard shortcuts (ignored while typing).
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (view === 'landing') {
    // Only "/" (jump to the first box) applies on the landing page; map shortcuts wait for the app.
    if (e.key === '/' && !(e.target instanceof HTMLInputElement)) {
      landing.focusSearch();
      e.preventDefault();
    }
    return;
  }
  if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
  const n = Number(e.key);
  if (e.key === '/' || e.key === '?') searches[e.shiftKey || e.key === '?' ? 1 : 0].focus();
  else if (e.key === 'l' || e.key === 'L') actions.toggleLink();
  else if (e.key === 'x' || e.key === 'X') actions.swap();
  else if (e.key === 'r' || e.key === 'R') toggleRings();
  else if (e.key === 'h' || e.key === 'H') goHomeAll();
  else if (e.key === 'f' || e.key === 'F') fitBoth();
  else if (e.key === 'o' || e.key === 'O') toggleOutlines();
  else if (e.key === 'm' || e.key === 'M') cycleLayout();
  else if (e.key === 'b' || e.key === 'B') setLayout('overlap');
  else if (e.key === 'c' || e.key === 'C') setLayout('centre');
  else if (e.key === 's' || e.key === 'S') setLayout('side');
  else if (e.key === 'd' || e.key === 'D') setLayout('free');
  else if (e.key === '0') setLayout('overlap');
  else if (e.key === 't' || e.key === 'T') startTour();
  else if (e.key === '[' || e.key === '{') turnGhost(e.shiftKey ? 15 : 5);
  else if (e.key === ']' || e.key === '}') turnGhost(e.shiftKey ? -15 : -5);
  else if (n >= 1 && n <= STYLES.length) void pickStyle(STYLES[n - 1].id);
  else return;
  e.preventDefault();
});

if (import.meta.env.DEV) {
  // Debug handle for manual and scripted checks; stripped from production builds.
  (window as unknown as { __cs: unknown }).__cs = { panes, store, sync, searches, homes, scenes, places: () => places };
}
