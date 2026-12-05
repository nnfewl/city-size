import type { Store } from '../state';
import { h, svg } from './dom';
import { icons } from './icons';

type HingeActions = { toggleLink: () => void; swap: () => void };

/** Control sitting on the divider: link toggle and swap. They are about how the panes relate. */
export class Hinge {
  readonly el: HTMLElement;
  private linkBtn: HTMLButtonElement;

  constructor(store: Store, actions: HingeActions) {
    this.linkBtn = h('button.hinge-btn', { type: 'button' });
    this.linkBtn.addEventListener('click', actions.toggleLink);

    const swapBtn = h('button.hinge-btn', { type: 'button', 'aria-label': 'Swap panes', 'data-tip': 'Swap panes  X' }, svg(icons.swap));
    swapBtn.addEventListener('click', actions.swap);

    this.el = h('div.hinge.glass', { role: 'group', 'aria-label': 'Pane relationship' }, this.linkBtn, swapBtn);

    const render = () => {
      const linked = store.state.linked;
      this.linkBtn.replaceChildren(svg(linked ? icons.link : icons.unlink));
      this.linkBtn.setAttribute('aria-pressed', String(linked));
      this.linkBtn.setAttribute('aria-label', linked ? 'Unlink panning' : 'Link panning');
      this.linkBtn.dataset.tip = `${linked ? 'Panning linked' : 'Panning unlinked'}  L`;
      this.el.classList.toggle('is-linked', linked);
    };
    store.subscribe((s, prev) => s.linked !== prev.linked && render());
    render();
  }
}
