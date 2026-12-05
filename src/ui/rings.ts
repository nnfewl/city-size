import type { Map as MlMap } from 'maplibre-gl';
import { formatKm, metersPerPixel, ringSteps } from '../scale';

const NS = 'http://www.w3.org/2000/svg';
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/** Every pane's rings, so all panes can share one size limit and draw identical ring sets. */
const instances = new Set<Rings>();

/**
 * Distance rings around the pane centre, drawn in screen space. Both panes share one m/px,
 * so the rings come out the same pixel size in each (exact at the centre).
 */
export class Rings {
  readonly el: SVGSVGElement;
  private circles: { halo: SVGCircleElement; line: SVGCircleElement; tag: SVGGElement; text: SVGTextElement; bg: SVGRectElement }[] = [];
  private frame = 0;
  private visible = true;

  constructor(
    private map: MlMap,
    private host: HTMLElement,
  ) {
    this.el = el('svg', { class: 'rings', 'aria-hidden': 'true' });
    const g = el('g');
    for (let i = 0; i < 3; i++) {
      const halo = el('circle', { class: 'ring-halo' });
      const line = el('circle', { class: `ring-line ring-${i}` });
      const bg = el('rect', { class: 'ring-tag-bg', rx: 8, height: 16 });
      const text = el('text', { class: 'ring-tag-text', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
      const tag = el('g', { class: 'ring-tag' });
      tag.append(bg, text);
      g.append(halo, line);
      this.circles.push({ halo, line, tag, text, bg });
    }
    // Tags on top of every line.
    this.circles.forEach((c) => g.append(c.tag));
    g.append(el('circle', { class: 'ring-center', r: 2.5 }));
    this.el.append(g);
    host.append(this.el);

    instances.add(this);
    map.on('move', () => this.schedule());
    new ResizeObserver(() => this.schedule()).observe(host);
    this.render();
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.el.classList.toggle('is-hidden', !v);
    if (v) this.render();
  }

  private schedule(): void {
    if (this.frame || !this.visible) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  /** Largest outer-ring radius this pane can show: ~1/3 of its short side, with the label kept below the card. */
  maxRadiusPx(): number {
    const w = this.host.clientWidth;
    const hgt = this.host.clientHeight;
    if (!w || !hgt) return 0;
    let max = Math.min(w, hgt) * 0.34;
    const card = this.host.querySelector('.plate');
    if (card) {
      const cardBottom = card.getBoundingClientRect().bottom - this.host.getBoundingClientRect().top;
      const room = (hgt / 2 - cardBottom - 16) / Math.SQRT1_2;
      if (room > 40) max = Math.min(max, room);
    }
    return max;
  }

  private render(): void {
    const w = this.host.clientWidth;
    const hgt = this.host.clientHeight;
    if (!w || !hgt) return;
    const cx = w / 2;
    const cy = hgt / 2;
    const mpp = metersPerPixel(this.map.getZoom(), this.map.getCenter().lat);
    // Shared limit: identical ring sets in every pane (they share one m/px).
    const limits = [...instances].map((r) => r.maxRadiusPx()).filter((v) => v > 0);
    const steps = ringSteps(mpp, Math.min(...limits));
    this.el.setAttribute('viewBox', `0 0 ${w} ${hgt}`);

    steps.forEach((m, i) => {
      const r = m / mpp;
      const c = this.circles[i];
      for (const circle of [c.halo, c.line]) {
        circle.setAttribute('cx', String(cx));
        circle.setAttribute('cy', String(cy));
        circle.setAttribute('r', String(r));
      }
      const label = formatKm(m);
      if (c.text.textContent !== label) c.text.textContent = label;
      const tw = label.length * 6.4 + 12;
      c.bg.setAttribute('width', String(tw));
      c.bg.setAttribute('x', String(-tw / 2));
      c.bg.setAttribute('y', '-8');
      // Tag sits where the ring crosses the upper-right diagonal (clear of the centre, the card and the ruler).
      const a = -Math.PI / 4;
      c.tag.setAttribute('transform', `translate(${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)})`);
      c.tag.classList.toggle('is-hidden', r < 26);
    });
  }
}
