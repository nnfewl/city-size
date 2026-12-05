import type { Map as MlMap } from 'maplibre-gl';
import { AT_HOME_M, nearestHome, type Home, type HomeStore } from '../homes';
import { distanceMeters } from '../scale';
import type { LngLat } from '../state';
import { h, svg } from './dom';
import { icons } from './icons';
import { formatDistance } from './plate';

type Actions = {
  /** Name to give a new home here (the card's place, if the map is still there). */
  placeName: () => string;
  goHome: (home: Home) => void;
};

/** House button on a pane card with a small menu of the home actions that apply right now. */
export class HomeMenu {
  readonly el: HTMLElement;
  private btn: HTMLButtonElement;
  private menu: HTMLElement;
  private frame = 0;

  constructor(
    private map: MlMap,
    private homes: HomeStore,
    private actions: Actions,
  ) {
    this.btn = h('button.icon-btn', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
    this.menu = h('div.menu', { role: 'menu', hidden: true });
    this.el = h('div.home-menu', {}, this.btn, this.menu);

    this.btn.addEventListener('click', () => (this.menu.hidden ? this.open() : this.close()));
    document.addEventListener('pointerdown', (e) => !this.el.contains(e.target as Node) && this.close());
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.close();
        this.btn.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...this.menu.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
        e.preventDefault();
      }
    });
    map.on('move', () => {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.renderButton();
      });
    });
    homes.subscribe(() => this.renderButton());
    this.renderButton();
  }

  private center(): LngLat {
    const c = this.map.getCenter();
    return [c.lng, c.lat];
  }

  private state(): { home?: Home; away: number } {
    const center = this.center();
    const home = nearestHome(this.homes.all, center);
    return { home, away: home ? distanceMeters(home.center, center) : Infinity };
  }

  private renderButton(): void {
    const { home, away } = this.state();
    const atHome = !!home && away <= AT_HOME_M;
    this.btn.replaceChildren(svg(atHome ? icons.homeFilled : icons.home));
    this.btn.classList.toggle('is-home', atHome);
    const tip = atHome ? 'Home' : home ? `Home · ${formatDistance(away)} away` : 'Set a home';
    this.btn.dataset.tip = tip;
    this.btn.setAttribute('aria-label', `Home options (${tip})`);
  }

  private item(label: string, hint: string, onClick: (() => void) | null, danger = false): HTMLButtonElement {
    const b = h(`button.menu-item${danger ? '.is-danger' : ''}`, { type: 'button', role: 'menuitem' }, h('span', {}, label), hint ? h('span.menu-hint.mono', {}, hint) : null);
    if (onClick) {
      b.addEventListener('click', () => {
        onClick();
        this.close();
      });
    } else b.disabled = true;
    return b;
  }

  private open(): void {
    const { home, away } = this.state();
    const atHome = !!home && away <= AT_HOME_M;
    const setHere = () => this.homes.set(this.center(), this.actions.placeName());
    const items: HTMLButtonElement[] = [];
    if (!home) {
      items.push(this.item('Set home here', 'at centre', setHere));
    } else {
      if (atHome) items.push(this.item(`You're home in ${home.place}`, '', null));
      else {
        items.push(this.item('Go home', formatDistance(away), () => this.actions.goHome(home)));
        items.push(this.item('Move home here', 'at centre', setHere));
      }
      items.push(this.item('Remove home', '', () => this.homes.remove(home.id), true));
    }
    this.menu.replaceChildren(...items);
    this.menu.hidden = false;
    this.btn.setAttribute('aria-expanded', 'true');
    this.el.classList.add('is-open');
    items.find((i) => !i.disabled)?.focus();
  }

  private close(): void {
    if (this.menu.hidden) return;
    this.menu.hidden = true;
    this.btn.setAttribute('aria-expanded', 'false');
    this.el.classList.remove('is-open');
  }
}
