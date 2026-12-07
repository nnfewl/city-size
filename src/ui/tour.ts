import { h, svg } from './dom';
import { icons } from './icons';

/**
 * A guided walkthrough: a spotlight on one part of the app at a time, a card that says what it
 * does, and (where it makes sense) a small task to try it. A task is noticed the moment it's
 * done, cheered, and the tour moves on; any step can be skipped. The page stays live
 * underneath, so trying things is the point, not a side effect.
 */

/** Where to point: an element, a screen rectangle (a shape on the map), or nothing (a centred card). */
export type Target = Element | DOMRect | null;

export type Step = {
  id: string;
  /** Re-read every frame: things move (a dragged shape, a resized window). */
  target?: () => Target;
  title: string | (() => string);
  /** Plain text; {{X}} becomes a key cap. */
  body: string | (() => string);
  /** Something to try. `watch` calls `done` when it happens and returns a cleanup. */
  task?: {
    label: string | (() => string);
    watch: (done: () => void) => () => void;
  };
  /** Skip the step when this says no (say, no shapes on the map yet). */
  when?: () => boolean;
  /** A moving pointer over the target showing the gesture. */
  hint?: 'drag' | 'turn';
  /** Prefer the card on this side of the target. */
  side?: 'top' | 'bottom' | 'left' | 'right';
};

const DONE_KEY = 'city-size.tour';
const PAD = 8;
const GAP = 14;
const ADVANCE_MS = 1100;

export const tourSeen = (): boolean => {
  try {
    return localStorage.getItem(DONE_KEY) === 'done';
  } catch {
    return true; // no storage: don't nag on every visit
  }
};

const markSeen = () => {
  try {
    localStorage.setItem(DONE_KEY, 'done');
  } catch {
    /* private mode */
  }
};

/** "Press {{S}} now" → text and <kbd> nodes (no HTML from strings: names come from searches). */
function rich(text: string): Node[] {
  return text.split(/(\{\{.+?\}\})/).map((part) => {
    const m = /^\{\{(.+)\}\}$/.exec(part);
    return m ? h('kbd.tour-kbd', {}, m[1]) : document.createTextNode(part);
  });
}

const read = <T>(v: T | (() => T)): T => (typeof v === 'function' ? (v as () => T)() : v);

export class Tour {
  private root: HTMLElement;
  private spot: HTMLElement;
  private card: HTMLElement;
  private hintEl: HTMLElement;
  private index = -1;
  private order: Step[] = [];
  private cleanup: (() => void) | null = null;
  private frame = 0;
  private advanceTimer = 0;
  private lastFocus: Element | null = null;

  constructor(private steps: Step[]) {
    this.spot = h('div.tour-spot', { 'aria-hidden': 'true' });
    this.hintEl = h('div.tour-hint', { 'aria-hidden': 'true' }, svg(icons.hand));
    this.card = h('div.tour-card', {
      role: 'dialog',
      'aria-modal': 'false',
      'aria-live': 'polite',
    });
    this.root = h('div.tour', { hidden: true }, this.spot, this.hintEl, this.card);
    document.body.append(this.root);
    window.addEventListener('keydown', (e) => this.onKey(e), true);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  start(): void {
    this.order = this.steps;
    this.lastFocus = document.activeElement;
    this.root.hidden = false;
    this.root.classList.remove('is-leaving');
    this.go(0, 1);
    const loop = () => {
      this.place();
      this.frame = requestAnimationFrame(loop);
    };
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(loop);
  }

  /** Close: finished or skipped, either way it won't start by itself again. */
  close(): void {
    if (!this.isOpen) return;
    markSeen();
    this.stopStep();
    cancelAnimationFrame(this.frame);
    this.root.classList.add('is-leaving');
    window.setTimeout(() => {
      this.root.hidden = true;
      this.root.classList.remove('is-leaving');
    }, 220);
    if (this.lastFocus instanceof HTMLElement && document.contains(this.lastFocus)) this.lastFocus.focus({ preventScroll: true });
  }

  private stopStep(): void {
    this.cleanup?.();
    this.cleanup = null;
    clearTimeout(this.advanceTimer);
  }

  /** Show step `i`, or the next one in `dir` that applies. */
  private go(i: number, dir: 1 | -1): void {
    this.stopStep();
    while (i >= 0 && i < this.order.length && this.order[i].when && !this.order[i].when!()) i += dir;
    if (i >= this.order.length) return this.close();
    if (i < 0) i = 0;
    this.index = i;
    this.render();
    const step = this.order[i];
    if (step.task) {
      this.cleanup = step.task.watch(() => this.complete());
    }
  }

  private next = () => this.go(this.index + 1, 1);
  private back = () => this.go(this.index - 1, -1);

  private complete(): void {
    const step = this.order[this.index];
    this.cleanup?.();
    this.cleanup = null;
    const chip = this.card.querySelector('.tour-task');
    if (chip) {
      chip.classList.add('is-done');
      chip.replaceChildren(svg(icons.check), h('span', {}, praise(step.id)));
      burst(chip as HTMLElement);
    }
    this.card.querySelector('.tour-next')?.replaceChildren(document.createTextNode(this.isLast() ? 'Finish' : 'Next'));
    this.advanceTimer = window.setTimeout(this.next, ADVANCE_MS);
  }

  private isLast(): boolean {
    for (let i = this.index + 1; i < this.order.length; i++) if (!this.order[i].when || this.order[i].when!()) return false;
    return true;
  }

  /** Steps that will be shown (for "3 of 11"). */
  private progress(): { at: number; of: number } {
    const shown = this.order.filter((s, i) => i === this.index || !s.when || s.when());
    return { at: shown.indexOf(this.order[this.index]) + 1, of: shown.length };
  }

  private render(): void {
    const step = this.order[this.index];
    const { at, of } = this.progress();
    const first = at === 1;
    const last = this.isLast();
    const close = h('button.tour-close', { type: 'button', 'aria-label': 'Close the tour' }, svg(icons.close));
    close.addEventListener('click', () => this.close());
    const backBtn = h('button.tour-btn.is-ghost', { type: 'button' }, first ? 'Skip tour' : 'Back');
    backBtn.addEventListener('click', () => (first ? this.close() : this.back()));
    const nextLabel = first ? 'Show me' : last ? 'Start exploring' : step.task ? 'Skip' : 'Next';
    const nextBtn = h(`button.tour-btn.tour-next${step.task ? '.is-soft' : ''}`, { type: 'button' }, nextLabel);
    nextBtn.addEventListener('click', this.next);
    const task = step.task
      ? h('div.tour-task', {}, h('span.tour-task-dot', { 'aria-hidden': 'true' }), h('span', {}, 'Try it: ', ...rich(read(step.task.label))))
      : null;
    const title = read(step.title);
    this.card.setAttribute('aria-label', title);
    this.card.replaceChildren(
      h('div.tour-bar', { 'aria-hidden': 'true' }, h('span.tour-bar-fill', { style: `width:${(at / of) * 100}%` })),
      h('div.tour-head', {}, h('span.tour-count.mono', {}, `${at} of ${of}`), close),
      h('h2.tour-title', {}, title),
      h('p.tour-body', {}, ...rich(read(step.body))),
      ...(task ? [task] : []),
      h('div.tour-actions', {}, backBtn, nextBtn),
    );
    this.card.classList.remove('is-in');
    void this.card.offsetWidth; // restart the entrance
    this.card.classList.add('is-in');
    this.card.classList.toggle('is-centred', !step.target);
    this.hintEl.className = `tour-hint${step.hint ? ` is-${step.hint}` : ''}`;
    this.place();
    nextBtn.focus({ preventScroll: true });
  }

  /** Spotlight and card follow the target every frame. */
  private place(): void {
    const step = this.order[this.index];
    if (!step) return;
    const t = step.target?.() ?? null;
    const rect = t instanceof Element ? t.getBoundingClientRect() : t;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = this.card.offsetWidth;
    const ch = this.card.offsetHeight;
    if (!rect || rect.width === 0) {
      // A centred card over a soft dim.
      Object.assign(this.spot.style, {
        left: `${vw / 2}px`,
        top: `${vh / 2}px`,
        width: '0px',
        height: '0px',
        opacity: '0',
      });
      this.root.classList.add('is-dim');
      this.card.style.transform = `translate(${Math.round((vw - cw) / 2)}px, ${Math.round((vh - ch) / 2)}px)`;
      return;
    }
    this.root.classList.remove('is-dim');
    // Clip to the screen: a shape can run off the map.
    const x0 = Math.max(4, rect.left - PAD);
    const y0 = Math.max(4, rect.top - PAD);
    const x1 = Math.min(vw - 4, rect.right + PAD);
    const y1 = Math.min(vh - 4, rect.bottom + PAD);
    Object.assign(this.spot.style, {
      left: `${x0}px`,
      top: `${y0}px`,
      width: `${Math.max(0, x1 - x0)}px`,
      height: `${Math.max(0, y1 - y0)}px`,
      opacity: '1',
    });
    this.hintEl.style.transform = `translate(${(x0 + x1) / 2}px, ${(y0 + y1) / 2}px)`;

    if (vw < 640) {
      // Phones: the card is a sheet at the bottom, or the top if the target is down there.
      const top = (y0 + y1) / 2 > vh * 0.55;
      this.card.style.transform = `translate(8px, ${top ? 8 : vh - ch - 8}px)`;
      return;
    }
    const room = {
      top: y0 - GAP,
      bottom: vh - y1 - GAP,
      left: x0 - GAP,
      right: vw - x1 - GAP,
    };
    const fits = {
      top: room.top >= ch,
      bottom: room.bottom >= ch,
      left: room.left >= cw,
      right: room.right >= cw,
    };
    const order = [step.side, 'bottom', 'top', 'right', 'left'].filter(Boolean) as (keyof typeof room)[];
    const sideOf = order.find((s) => fits[s]) ?? (Object.entries(room).sort((a, b) => b[1] - a[1])[0][0] as keyof typeof room);
    const clampX = (x: number) => Math.min(vw - cw - 12, Math.max(12, x));
    const clampY = (y: number) => Math.min(vh - ch - 12, Math.max(12, y));
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const pos =
      sideOf === 'bottom'
        ? [clampX(cx - cw / 2), clampY(y1 + GAP)]
        : sideOf === 'top'
          ? [clampX(cx - cw / 2), clampY(y0 - GAP - ch)]
          : sideOf === 'right'
            ? [clampX(x1 + GAP), clampY(cy - ch / 2)]
            : [clampX(x0 - GAP - cw), clampY(cy - ch / 2)];
    this.card.style.transform = `translate(${Math.round(pos[0])}px, ${Math.round(pos[1])}px)`;
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    const typing = e.target instanceof Element && !!e.target.closest('input, textarea, [contenteditable]');
    if (e.key === 'Escape' && !typing) {
      this.close();
      e.stopPropagation();
    } else if (e.key === 'ArrowRight' && !typing) {
      this.next();
      e.preventDefault();
      e.stopPropagation();
    } else if (e.key === 'ArrowLeft' && !typing) {
      this.back();
      e.preventDefault();
      e.stopPropagation();
    }
  }
}

const PRAISE: Record<string, string> = {
  drag: 'Moved. It keeps its true size wherever it goes',
  turn: 'Turned, still at true size',
};
const CHEERS = ['Nice!', 'That’s it', 'Got it', 'Perfect'];
let cheer = 0;
const praise = (id: string) => PRAISE[id] ?? CHEERS[cheer++ % CHEERS.length];

/** A small burst of accent dots from the task chip. */
function burst(from: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = from.getBoundingClientRect();
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const d = 26 + Math.random() * 34;
    const dot = h('span.tour-spark', {
      style: `left:${r.left + 18}px;top:${r.top + r.height / 2}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;--s:${0.5 + Math.random() * 0.7}`,
    });
    document.body.append(dot);
    window.setTimeout(() => dot.remove(), 800);
  }
}
