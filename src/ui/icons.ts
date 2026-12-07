import {
  ArrowLeftRight,
  Check,
  CircleHelp,
  Clock,
  Columns2,
  Crosshair,
  Earth,
  Hand,
  House,
  Info,
  Link,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Moon,
  Move,
  Mountain,
  Pentagon,
  Scan,
  Search,
  SquaresIntersect,
  Sun,
  Target,
  Unlink,
  X,
  type IconNode,
} from 'lucide';

/**
 * Icons from Lucide (ISC), drawn at 16 px. Each is turned into static SVG markup once,
 * so the rest of the UI keeps using svg(icons.name).
 */
const icon = (node: IconNode, extra = '') =>
  `<svg class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${node
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    .join('')}</svg>`;

export const icons = {
  logo: `<svg class="logo" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><rect x="1.5" y="3.5" width="10" height="13" rx="2.5" fill="currentColor" opacity=".35"/><rect x="8.5" y="3.5" width="10" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8.5 10h3" stroke="currentColor" stroke-width="1.5"/></svg>`,
  /** Marks each place on the cards and the landing form. */
  city: icon(MapPin),
  link: icon(Link),
  unlink: icon(Unlink),
  swap: icon(ArrowLeftRight),
  search: icon(Search),
  clock: icon(Clock),
  pin: icon(MapPin),
  streets: icon(MapIcon),
  light: icon(Sun),
  dark: icon(Moon),
  satellite: icon(Earth),
  terrain: icon(Mountain),
  recentre: icon(LocateFixed),
  rings: icon(Target),
  home: icon(House),
  /** Home is set: the same house, filled. */
  homeFilled: icon(House, ' style="fill: currentColor; fill-opacity: 0.25"'),
  close: icon(X),
  outline: icon(Pentagon),
  fit: icon(Scan),
  overlap: icon(SquaresIntersect),
  centre: icon(Crosshair),
  side: icon(Columns2),
  move: icon(Move),
  hand: icon(Hand),
  check: icon(Check),
  help: icon(CircleHelp),
  info: icon(Info),
} as const;
