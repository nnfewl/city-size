import type { Map as MlMap } from 'maplibre-gl';
import { metersPerPixel, rulerFor } from '../scale';
import { h } from './dom';

const MAX_PX = 120;

/** Scale ruler computed from this pane's own zoom and centre latitude. */
export class Ruler {
  readonly el: HTMLElement;
  private bar: HTMLElement;
  private label: HTMLElement;
  private frame = 0;

  constructor(private map: MlMap) {
    this.bar = h('div.ruler-bar', {}, h('i'), h('i'), h('i'));
    this.label = h('span.ruler-label.mono');
    this.el = h('div.ruler.glass', { role: 'img' }, this.bar, this.label);
    map.on('move', () => {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.render();
      });
    });
    this.render();
  }

  private render(): void {
    const mpp = metersPerPixel(this.map.getZoom(), this.map.getCenter().lat);
    const r = rulerFor(mpp, MAX_PX);
    this.bar.style.width = `${r.px.toFixed(2)}px`;
    this.label.textContent = r.label;
    this.el.setAttribute('aria-label', `Scale: ${r.label}`);
  }
}
