/** Base map styles. This is the only place style URLs live. */

export type StyleId = 'streets';

export const STYLE_IDS: readonly StyleId[] = ['streets'];

export const DEFAULT_STYLE: StyleId = 'streets';

export const isStyleId = (v: unknown): v is StyleId => (STYLE_IDS as readonly unknown[]).includes(v);

const OPENFREEMAP = 'https://tiles.openfreemap.org/styles';

export function styleUrl(_id: StyleId): string {
  return `${OPENFREEMAP}/liberty`;
}
