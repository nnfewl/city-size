import type { Map as MlMap } from 'maplibre-gl';
import { distanceMeters, metersPerPixel } from '../scale';
import type { LngLat, PlaceLabel } from '../state';
import { formatLatLng } from './format';
import { h, svg } from './dom';
import { cityMarker } from './city-marker';
import { icons } from './icons';

/** Beyond this distance from where a name was searched, the name no longer describes the view. */
export const STALE_AFTER_M = 15_000;
/** …or this many screen pixels, whichever is more: 150 km is nothing when the view spans a continent. */
export const STALE_AFTER_PX = 80;

export function formatDistance(m: number): string {
  if (m < 10_000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000).toLocaleString('en')} km`;
}

/** Floating card in the top-left of a pane: badge, place name, search, coordinates and zoom. */
export class Plate {
  readonly el: HTMLElement;
  /** Slot for the search box (filled by the search UI). */
  readonly searchSlot: HTMLElement;
  /** Slot for card actions next to the title (home menu). */
  readonly actionsSlot: HTMLElement;
  /** Called with the label's anchor when the user asks to go back to the named place. */
  onRecentre: (anchor: LngLat) => void = () => {};

  private label: PlaceLabel | undefined;
  private titleEl: HTMLElement;
  private nameEl: HTMLElement;
  private detailEl: HTMLElement;
  private recentreBtn: HTMLButtonElement;
  private coordsEl: HTMLElement;
  private zoomEl: HTMLElement;
  private frame = 0;

  constructor(
    index: number,
    private map: MlMap,
  ) {
    this.nameEl = h('div.plate-name');
    this.detailEl = h('div.plate-detail');
    this.titleEl = h('div.plate-title', {}, this.nameEl, this.detailEl);
    this.recentreBtn = h('button.icon-btn', { type: 'button', hidden: true }, svg(icons.recentre));
    this.recentreBtn.addEventListener('click', () => this.label?.anchor && this.onRecentre(this.label.anchor));
    this.coordsEl = h('span.plate-coords.mono');
    this.zoomEl = h('span.chip.mono', {
      title: 'Latitude-corrected zoom: each pane zooms differently so both show the same metres per pixel',
    });
    this.searchSlot = h('div.plate-search');
    this.actionsSlot = h('div.plate-actions');
    this.el = h(
      'div.plate.glass',
      {},
      h('div.plate-head', {}, cityMarker(index), this.titleEl, h('div.plate-actions', {}, this.recentreBtn), this.actionsSlot),
      this.searchSlot,
      h('div.plate-meta', {}, this.coordsEl, this.zoomEl),
    );
    map.on('move', () => this.schedule());
    this.render();
  }

  private staleAfter(): number {
    const c = this.map.getCenter();
    return Math.max(STALE_AFTER_M, STALE_AFTER_PX * metersPerPixel(this.map.getZoom(), c.lat));
  }

  /** The label's name if the map is still at that place, else undefined. */
  get currentPlaceName(): string | undefined {
    if (!this.label) return undefined;
    const c = this.map.getCenter();
    const a = this.label.anchor;
    return !a || distanceMeters(a, [c.lng, c.lat]) <= this.staleAfter() ? this.label.name : undefined;
  }

  setLabel(label: PlaceLabel | undefined): void {
    this.label = label;
    this.nameEl.textContent = label?.name ?? 'Dropped pin';
    const back = `Back to ${label?.name ?? 'place'}`;
    this.recentreBtn.setAttribute('aria-label', back);
    this.recentreBtn.dataset.tip = back;
    this.render();
  }

  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  private render(): void {
    const c = this.map.getCenter();
    const center: LngLat = [c.lng, c.lat];
    this.coordsEl.textContent = formatLatLng(center);
    this.zoomEl.textContent = `z ${this.map.getZoom().toFixed(3)}`;

    const anchor = this.label?.anchor;
    const away = anchor ? distanceMeters(anchor, center) : 0;
    const stale = away > this.staleAfter();
    this.titleEl.classList.toggle('is-stale', stale);
    this.recentreBtn.hidden = !stale;
    const detail = stale ? `${formatDistance(away)} from ${this.label!.name}` : (this.label?.detail ?? '');
    if (this.detailEl.textContent !== detail) this.detailEl.textContent = detail;
    this.detailEl.hidden = !detail;
    this.titleEl.title = stale ? `The map has moved ${formatDistance(away)} from ${this.label!.name}` : '';
  }
}
