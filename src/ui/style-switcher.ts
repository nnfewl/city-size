import type { Store } from '../state';
import { STYLES, type StyleId } from '../styles';
import { h, svg } from './dom';
import { icons } from './icons';

/** Segmented control with a sliding indicator. Shortcuts 1-5. */
export class StyleSwitcher {
  readonly el: HTMLElement;
  private indicator: HTMLElement;
  private buttons = new Map<StyleId, HTMLButtonElement>();

  constructor(
    private store: Store,
    onPick: (id: StyleId) => void,
  ) {
    this.indicator = h('span.seg-indicator', { 'aria-hidden': 'true' });
    this.el = h('div.seg', { role: 'radiogroup', 'aria-label': 'Base map style' }, this.indicator);

    STYLES.forEach((s, i) => {
      const btn = h(
        'button.seg-btn',
        { type: 'button', role: 'radio', 'aria-label': s.label, 'data-tip': `${s.label}  ${i + 1}`, 'data-tip-pos': 'top' },
        svg(icons[s.id]),
        h('span.seg-label', {}, s.label),
      );
      btn.addEventListener('click', () => onPick(s.id));
      this.buttons.set(s.id, btn);
      this.el.append(btn);
    });

    store.subscribe((s, prev) => s.styleId !== prev.styleId && this.render());
    new ResizeObserver(() => this.moveIndicator(false)).observe(this.el);
    this.render(false);
  }

  setBusy(id: StyleId | null): void {
    this.buttons.forEach((b, k) => b.classList.toggle('is-busy', k === id));
  }

  private render(animate = true): void {
    const current = this.store.state.styleId;
    this.buttons.forEach((b, id) => {
      const on = id === current;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    this.moveIndicator(animate);
  }

  private moveIndicator(animate: boolean): void {
    const btn = this.buttons.get(this.store.state.styleId);
    if (!btn) return;
    this.indicator.classList.toggle('no-anim', !animate);
    this.indicator.style.width = `${btn.offsetWidth}px`;
    this.indicator.style.transform = `translateX(${btn.offsetLeft}px)`;
  }
}
