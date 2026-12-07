import { LAYOUT_LABEL, LAYOUT_MODES, type LayoutMode } from '../layout';
import type { Store } from '../state';
import { h, svg } from './dom';
import { icons } from './icons';

/** Each layout: its icon, shortcut and a line on what it does. */
export const LAYOUT_INFO: Record<LayoutMode, { icon: string; key: string; hint: string }> = {
  overlap: { icon: icons.overlap, key: 'B', hint: 'Moved to share the most ground' },
  centre: { icon: icons.centre, key: 'C', hint: 'Middle on middle' },
  side: { icon: icons.side, key: 'S', hint: 'Next to each other, same scale' },
  free: { icon: icons.move, key: 'D', hint: 'Where you dragged it' },
};

/** Dock button with a menu of the ways to lay the other place over each map. */
export class LayoutMenu {
  readonly el: HTMLElement;
  private btn: HTMLButtonElement;
  private menu: HTMLElement;
  private items = new Map<LayoutMode, HTMLButtonElement>();

  constructor(
    private store: Store,
    onPick: (mode: LayoutMode) => void,
    onReset: () => void,
  ) {
    this.btn = h('button.dock-btn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-tip': 'Layout  M', 'data-tip-pos': 'top' });
    this.menu = h('div.menu.is-up', { role: 'menu', hidden: true });
    for (const mode of LAYOUT_MODES) {
      const info = LAYOUT_INFO[mode];
      const item = h(
        'button.menu-item.layout-item',
        { type: 'button', role: 'menuitemradio' },
        svg(info.icon),
        h('span.layout-text', {}, h('span', {}, LAYOUT_LABEL[mode]), h('span.menu-hint', {}, info.hint)),
        h('kbd.menu-hint.mono', {}, info.key),
      );
      item.addEventListener('click', () => {
        onPick(mode);
        this.close();
      });
      this.items.set(mode, item);
      this.menu.append(item);
    }
    const reset = h('button.menu-item', { type: 'button', role: 'menuitem' }, h('span', {}, 'Reset to best overlap'), h('kbd.menu-hint.mono', {}, '0'));
    reset.addEventListener('click', () => {
      onReset();
      this.close();
    });
    this.menu.append(
      h('div.menu-sep', { role: 'separator' }),
      h('p.menu-note', {}, 'Drag the dashed shape to move it. Shift-drag or [ ] to turn it.'),
      reset,
    );
    this.el = h('div.home-menu.layout-menu', {}, this.btn, this.menu);

    this.btn.addEventListener('click', () => (this.menu.hidden ? this.open() : this.close()));
    document.addEventListener('pointerdown', (e) => !this.el.contains(e.target as Node) && this.close());
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.close();
        this.btn.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...this.menu.querySelectorAll<HTMLButtonElement>('.menu-item')];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
        e.preventDefault();
      } else return;
      e.stopPropagation();
    });
    store.subscribe((s, prev) => s.layout !== prev.layout && this.render());
    this.render();
  }

  private render(): void {
    const mode = this.store.state.layout;
    this.btn.replaceChildren(svg(LAYOUT_INFO[mode].icon));
    this.btn.setAttribute('aria-label', `Layout: ${LAYOUT_LABEL[mode]}`);
    this.items.forEach((b, m) => b.setAttribute('aria-checked', String(m === mode)));
  }

  private open(): void {
    this.menu.hidden = false;
    this.btn.setAttribute('aria-expanded', 'true');
    this.el.classList.add('is-open');
    this.items.get(this.store.state.layout)?.focus();
  }

  private close(): void {
    if (this.menu.hidden) return;
    this.menu.hidden = true;
    this.btn.setAttribute('aria-expanded', 'false');
    this.el.classList.remove('is-open');
  }
}
