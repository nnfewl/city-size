/** Inline 16px stroke icons (static, trusted markup). */
const icon = (paths: string, extra = '') =>
  `<svg class="icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${paths}</svg>`;

export const icons = {
  logo: `<svg class="logo" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><rect x="1.5" y="3.5" width="10" height="13" rx="2.5" fill="currentColor" opacity=".35"/><rect x="8.5" y="3.5" width="10" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8.5 10h3" stroke="currentColor" stroke-width="1.5"/></svg>`,
  link: icon('<path d="M6.5 9.5l3-3"/><path d="M7.5 4.5l1-1a2.83 2.83 0 014 4l-1 1"/><path d="M8.5 11.5l-1 1a2.83 2.83 0 01-4-4l1-1"/>'),
  unlink: icon('<path d="M7.5 4.5l1-1a2.83 2.83 0 014 4l-1 1"/><path d="M8.5 11.5l-1 1a2.83 2.83 0 01-4-4l1-1"/><path d="M2 2l12 12"/>'),
  swap: icon('<path d="M2.5 5.5h10"/><path d="M10 3l2.5 2.5L10 8"/><path d="M13.5 10.5h-10"/><path d="M6 8l-2.5 2.5L6 13"/>'),
  search: icon('<circle cx="7" cy="7" r="4.25"/><path d="M10.25 10.25L13.5 13.5"/>'),
  clock: icon('<circle cx="8" cy="8" r="5.75"/><path d="M8 5v3.25l2 1.25"/>'),
  pin: icon('<path d="M8 14s4.5-4.1 4.5-7.5a4.5 4.5 0 00-9 0C3.5 9.9 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.5"/>'),
  streets: icon('<path d="M2 4.5l4-1.5 4 1.5 4-1.5v8.5l-4 1.5-4-1.5-4 1.5z"/><path d="M6 3v8.5M10 4.5V13"/>'),
  light: icon('<circle cx="8" cy="8" r="2.75"/><path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05"/>'),
  dark: icon('<path d="M13 9.5A5.5 5.5 0 016.5 3a5.5 5.5 0 106.5 6.5z"/>'),
  satellite: icon('<circle cx="8" cy="8" r="5.75"/><path d="M2.25 8h11.5M8 2.25c1.6 1.6 2.4 3.5 2.4 5.75S9.6 12.15 8 13.75M8 2.25C6.4 3.85 5.6 5.75 5.6 8s.8 4.15 2.4 5.75"/>'),
  terrain: icon('<path d="M1.5 13l4.25-7 2.75 4.5 1.75-2.75L14.5 13z"/>'),
  recentre: icon('<circle cx="8" cy="8" r="4.5"/><circle cx="8" cy="8" r="1" fill="currentColor"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"/>'),
  rings: icon('<circle cx="8" cy="8" r="1.25" fill="currentColor"/><circle cx="8" cy="8" r="3.75"/><circle cx="8" cy="8" r="6.25" stroke-dasharray="2 2"/>'),
  home: icon('<path d="M2.5 7.25L8 2.75l5.5 4.5"/><path d="M4 6.25v6.5a.5.5 0 00.5.5h2.25V10h2.5v3.25h2.25a.5.5 0 00.5-.5v-6.5"/>'),
  homeFilled: `<svg class="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 2.1L1.9 7.1a.6.6 0 00.76.93L3.4 7.4v5.35c0 .62.5 1.1 1.1 1.1h2.4V10.6h2.2v3.25h2.4c.6 0 1.1-.5 1.1-1.1V7.4l.74.62a.6.6 0 00.76-.93z" fill="currentColor"/></svg>`,
  close: icon('<path d="M4 4l8 8M12 4l-8 8"/>'),
  outline: icon('<path d="M3.5 5.5L6 2.75l3.25 1.5 3.5-.5.75 3.75-1.75 2.25.5 3.25-4 .25L5 11.5l-2.25.25.5-3z"/>'),
  fit: icon('<path d="M2.5 6V3.5a1 1 0 011-1H6M10 2.5h2.5a1 1 0 011 1V6M13.5 10v2.5a1 1 0 01-1 1H10M6 13.5H3.5a1 1 0 01-1-1V10"/><path d="M5.5 8h5M8 5.5v5" opacity=".6"/>'),
  info: icon('<circle cx="8" cy="8" r="5.75"/><path d="M8 7.25v3.5M8 5.25v.01"/>'),
} as const;
