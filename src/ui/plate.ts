import type { Map as MlMap } from 'maplibre-gl';
import { formatLatLng } from './format';
import { h } from './dom';

export type PlaceLabel = { name: string; detail?: string };

/** Floating card in the top-left of a pane: badge, place name, coordinates and zoom. */
export class Plate {
  readonly el: HTMLElement;
  /** Slot for the search box (filled by the search UI). */
  readonly searchSlot: HTMLElement;
  private nameEl: HTMLElement;
  private detailEl: HTMLElement;
  private coordsEl: HTMLElement;
  private zoomEl: HTMLElement;
  private frame = 0;

  constructor(
    letter: string,
    private map: MlMap,
  ) {
    this.nameEl = h('div.plate-name');
    this.detailEl = h('div.plate-detail');
    this.coordsEl = h('span.plate-coords.mono');
    this.zoomEl = h('span.chip.mono', {
      title: 'Latitude-corrected zoom: each pane zooms differently so both show the same metres per pixel',
    });
    this.searchSlot = h('div.plate-search');
    this.el = h(
      'div.plate.glass',
      {},
      h(
        'div.plate-head',
        {},
        h('span.plate-badge', { 'aria-hidden': 'true' }, letter),
        h('div.plate-title', {}, this.nameEl, this.detailEl),
      ),
      this.searchSlot,
      h('div.plate-meta', {}, this.coordsEl, this.zoomEl),
    );
    map.on('move', () => this.schedule());
    this.render();
  }

  setLabel(label: PlaceLabel | undefined): void {
    this.nameEl.textContent = label?.name ?? 'Dropped pin';
    this.detailEl.textContent = label?.detail ?? '';
    this.detailEl.hidden = !label?.detail;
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
    this.coordsEl.textContent = formatLatLng([c.lng, c.lat]);
    this.zoomEl.textContent = `z ${this.map.getZoom().toFixed(3)}`;
  }
}
