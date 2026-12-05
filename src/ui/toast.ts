import { h } from './dom';

let host: HTMLElement | null = null;
let timer = 0;

/** One transient status message at a time, announced to screen readers. */
export function toast(message: string, ms = 1600): void {
  if (!host) {
    host = h('div.toast.glass', { role: 'status', 'aria-live': 'polite' });
    document.getElementById('app')!.append(host);
  }
  host.textContent = message;
  host.classList.remove('show');
  void host.offsetWidth; // restart the transition
  host.classList.add('show');
  clearTimeout(timer);
  timer = window.setTimeout(() => host?.classList.remove('show'), ms);
}
