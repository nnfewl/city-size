import { LAYOUT_MODES, type LayoutMode, type Placement } from './layout';
import type { StyleId } from './styles';

export type LngLat = [number, number];

export type PlaceLabel = {
  name: string;
  detail?: string;
  /** Where this name applies (the search result). The card flags the name once the map drifts away. */
  anchor?: LngLat;
  /** OpenStreetMap object with the place's outline, e.g. "R5750005". */
  osm?: string;
};

export type PaneState = {
  center: LngLat;
  /** Name of the last search result (or default city) shown in the pane card. */
  label?: PlaceLabel;
};

export type ViewState = {
  /** The shared true scale. */
  metersPerPixel: number;
  /** Linked panning on/off. Scale is always synced. */
  linked: boolean;
  /** Shared base map style. */
  styleId: StyleId;
  /** Distance rings around each pane centre. */
  rings: boolean;
  /** Place outlines and the size sentence. */
  outlines: boolean;
  /** How the other place is laid over each pane's own: best overlap, centres, side by side or free. */
  layout: LayoutMode;
  /** The free layout: where the user dragged and turned the second place over the first. */
  free: Placement;
  /** length 2 in v0.1 */
  panes: PaneState[];
};

type Listener = (state: ViewState, prev: ViewState) => void;

/** Single source of truth that every pane and control reads from. */
export class Store {
  private listeners = new Set<Listener>();

  constructor(private current: ViewState) {}

  get state(): ViewState {
    return this.current;
  }

  update(patch: Partial<ViewState> | ((s: ViewState) => Partial<ViewState>)): void {
    const prev = this.current;
    const p = typeof patch === 'function' ? patch(prev) : patch;
    this.current = { ...prev, ...p };
    for (const l of this.listeners) l(this.current, prev);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/* ------------------------------------------------------------------
   URL hash state (spec §11)
   #v=1&s=streets&mpp=126.934&a=-33.86880,151.20930&b=49.28270,-123.12070&l=1&r=1
   Optional extension: an / bn = "Name|Detail|lat,lng" for the pane cards (detail and anchor optional).
------------------------------------------------------------------- */

const PANE_KEYS = ['a', 'b'] as const;
const MPP_MIN = 0.01;
const MPP_MAX = 1e6;

function parseLatLng(v: string | null): LngLat | undefined {
  if (!v) return undefined;
  const parts = v.split(',');
  if (parts.length !== 2) return undefined;
  const [lat, lng] = parts.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return [lng, lat];
}

function parseLabel(v: string | null): PlaceLabel | undefined {
  if (!v) return undefined;
  const [name, detail, anchor, osm] = v.split('|');
  if (!name) return undefined;
  const label: PlaceLabel = { name: name.slice(0, 120), detail: detail?.slice(0, 160) || undefined };
  const a = parseLatLng(anchor ?? null);
  if (a) label.anchor = a;
  if (osm && /^[RWUM]\d{1,12}$/.test(osm)) label.osm = osm;
  return label;
}

/** Read a hash into a full state, falling back to `defaults` field by field. */
export function parseHash(hash: string, defaults: ViewState, isStyle: (v: unknown) => v is StyleId): ViewState {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  if (q.get('v') !== '1') return defaults;

  const mpp = Number(q.get('mpp'));
  const style = q.get('s');
  const l = q.get('l');
  const r = q.get('r');
  const o = q.get('o');
  const lo = q.get('lo');
  const fp = (q.get('fp') ?? '').split(',').map(Number);

  return {
    metersPerPixel: Number.isFinite(mpp) && mpp >= MPP_MIN && mpp <= MPP_MAX ? mpp : defaults.metersPerPixel,
    styleId: isStyle(style) ? style : defaults.styleId,
    linked: l === '1' ? true : l === '0' ? false : defaults.linked,
    rings: r === '1' ? true : r === '0' ? false : defaults.rings,
    outlines: o === '1' ? true : o === '0' ? false : defaults.outlines,
    layout: (LAYOUT_MODES as readonly string[]).includes(lo ?? '') ? (lo as LayoutMode) : defaults.layout,
    free: fp.length === 3 && fp.every((v) => Number.isFinite(v) && Math.abs(v) < 4e7) ? { dx: fp[0], dy: fp[1], rot: fp[2] } : defaults.free,
    panes: defaults.panes.map((d, i) => {
      const key = PANE_KEYS[i];
      const center = parseLatLng(q.get(key));
      if (!center) return d;
      return { center, label: parseLabel(q.get(`${key}n`)) };
    }),
  };
}

const fmt = ([lng, lat]: LngLat) => `${lat.toFixed(5)},${lng.toFixed(5)}`;

export function formatHash(s: ViewState): string {
  const parts = [
    'v=1',
    `s=${s.styleId}`,
    `mpp=${Number(s.metersPerPixel.toPrecision(6))}`,
    ...s.panes.map((p, i) => `${PANE_KEYS[i]}=${fmt(p.center)}`),
    `l=${s.linked ? 1 : 0}`,
    `r=${s.rings ? 1 : 0}`,
    `o=${s.outlines ? 1 : 0}`,
  ];
  if (s.layout !== 'overlap') parts.push(`lo=${s.layout}`);
  if (s.layout === 'free') parts.push(`fp=${Math.round(s.free.dx)},${Math.round(s.free.dy)},${Number(s.free.rot.toFixed(1))}`);
  s.panes.forEach((p, i) => {
    if (p.label) {
      const { name, detail, anchor, osm } = p.label;
      const fields = [name, detail ?? '', anchor ? fmt(anchor) : '', osm ?? ''];
      while (fields.length > 1 && !fields[fields.length - 1]) fields.pop();
      parts.push(`${PANE_KEYS[i]}n=${encodeURIComponent(fields.join('|'))}`);
    }
  });
  return '#' + parts.join('&');
}

/** Mirror the store into the URL with history.replaceState, debounced, while `enabled()`. */
export function bindUrl(store: Store, delay = 300, enabled: () => boolean = () => true): void {
  let timer = 0;
  store.subscribe(() => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!enabled()) return;
      const next = formatHash(store.state);
      if (next !== location.hash) history.replaceState(null, '', next);
    }, delay);
  });
}
