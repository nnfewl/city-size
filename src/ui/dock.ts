import { formatMpp } from './format';
import { h, svg } from './dom';
import { icons } from './icons';

/** Floating bottom dock: brand, style switcher slot and the shared scale readout. */
export class Dock {
  readonly el: HTMLElement;
  /** Slot for the style switcher. */
  readonly styleSlot: HTMLElement;
  /** Slot for overlay toggles (rings, …). */
  readonly toggleSlot: HTMLElement;
  private scaleEl: HTMLElement;

  constructor(onBrand: () => void) {
    this.scaleEl = h('span.mono');
    this.styleSlot = h('div.dock-slot');
    this.toggleSlot = h('div.dock-slot.dock-toggles');
    this.el = h(
      'div.dock.glass',
      { role: 'toolbar', 'aria-label': 'Map controls' },
      h(
        'button.brand',
        { type: 'button', 'aria-label': 'City Size: start a comparison', 'data-tip': 'Start a comparison', 'data-tip-pos': 'top' },
        svg(icons.logo),
        h('span.brand-name', {}, 'City Size'),
      ),
      h('span.sep', { 'aria-hidden': 'true' }),
      this.styleSlot,
      this.toggleSlot,
      h('span.sep', { 'aria-hidden': 'true' }),
      h(
        'div.scale-readout',
        { title: 'Both maps show the same ground distance per screen pixel (exact at each map centre)' },
        h('span.pulse', { 'aria-hidden': 'true' }),
        h('span.scale-label', {}, '1 px ='),
        this.scaleEl,
      ),
    );
    this.el.querySelector('.brand')!.addEventListener('click', onBrand);
  }

  setScale(mpp: number): void {
    this.scaleEl.textContent = formatMpp(mpp);
  }
}
