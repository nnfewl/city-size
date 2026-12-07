/**
 * How the other pane's place is laid over this one: the geometry behind the layout modes.
 *
 * Shapes are compared in local metres (east, north) around a reference point, the same mapping
 * translateOutline uses, so a shape keeps its true ground size wherever it is put. A layout is
 * an offset of the other shape's centre from this shape's centre, plus a turn.
 */
import type { Outline } from './boundary';
import { EARTH_RADIUS } from './scale';
import type { LngLat } from './state';

export type LayoutMode = 'overlap' | 'centre' | 'side' | 'free';
export const LAYOUT_MODES: readonly LayoutMode[] = ['overlap', 'centre', 'side', 'free'];

/** The other place's centre, metres east and north of this place's centre, and its turn in degrees. */
export type Placement = { dx: number; dy: number; rot: number };

type XY = [number, number];
/** polygons → rings → points, metres */
export type Shape = XY[][][];

const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Outline → metres east and north of `origin` (each point at its own latitude's scale). */
export function toLocal(o: Outline, origin: LngLat): Shape {
  return o.map((p) =>
    p.map((r) =>
      r.map(([lng, lat]): XY => [toRad(lng - origin[0]) * EARTH_RADIUS * Math.cos(toRad(lat)), toRad(lat - origin[1]) * EARTH_RADIUS]),
    ),
  );
}

/** Metres around `origin` → outline: the inverse of toLocal. */
export function fromLocal(s: Shape, origin: LngLat): Outline {
  return s.map((p) =>
    p.map((r) =>
      r.map(([x, y]): LngLat => {
        const lat = Math.max(-89.9, Math.min(89.9, origin[1] + toDeg(y / EARTH_RADIUS)));
        return [origin[0] + toDeg(x / (EARTH_RADIUS * Math.cos(toRad(lat)))), lat];
      }),
    ),
  );
}

export function rotate(s: Shape, deg: number): Shape {
  if (!deg) return s;
  const c = Math.cos(toRad(deg));
  const n = Math.sin(toRad(deg));
  // Positive = anticlockwise, as maths has it; the UI turns clockwise for "]".
  return s.map((p) => p.map((r) => r.map(([x, y]): XY => [x * c - y * n, x * n + y * c])));
}

export const shift = (s: Shape, dx: number, dy: number): Shape => s.map((p) => p.map((r) => r.map(([x, y]): XY => [x + dx, y + dy])));

export function boundsXY(s: Shape): { minX: number; minY: number; maxX: number; maxY: number } {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of s)
    for (const [x, y] of p[0]) {
      b.minX = Math.min(b.minX, x);
      b.maxX = Math.max(b.maxX, x);
      b.minY = Math.min(b.minY, y);
      b.maxY = Math.max(b.maxY, y);
    }
  return b;
}

/** Signed area and centroid sums of a ring (shoelace). */
function ringMoments(r: XY[]): { a: number; cx: number; cy: number } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [x1, y1] = r[j];
    const [x2, y2] = r[i];
    const f = x1 * y2 - x2 * y1;
    a += f;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
  }
  return { a: a / 2, cx, cy };
}

/** Centre of mass of the whole shape, islands included, holes taken out. */
export function centroid(s: Shape): XY {
  let A = 0;
  let X = 0;
  let Y = 0;
  for (const p of s)
    p.forEach((r, i) => {
      const m = ringMoments(r);
      // Outer rings count positive, holes negative, whatever way they wind.
      const sign = (i === 0 ? 1 : -1) * Math.sign(m.a || 1);
      A += sign * m.a;
      X += sign * m.cx;
      Y += sign * m.cy;
    });
  return A ? [X / (6 * A), Y / (6 * A)] : [0, 0];
}

export function contains(s: Shape, [px, py]: XY): boolean {
  let inside = false;
  for (const p of s)
    for (const r of p)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [x1, y1] = r[j];
        const [x2, y2] = r[i];
        if (y2 > py !== y1 > py && px < ((x1 - x2) * (py - y2)) / (y1 - y2) + x2) inside = !inside;
      }
  return inside;
}

function distToEdges(s: Shape, [px, py]: XY): number {
  let best = Infinity;
  for (const p of s)
    for (const r of p)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [ax, ay] = r[j];
        const [bx, by] = r[i];
        const dx = bx - ax;
        const dy = by - ay;
        const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
        best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
      }
  return best;
}

/**
 * The visual centre: the point inside the shape farthest from its edge (pole of inaccessibility,
 * as in Mapbox's polylabel), found by refining a grid of cells around the best candidates.
 */
export function visualCentre(s: Shape, precision?: number): XY {
  const b = boundsXY(s);
  const size = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  if (!(size > 0)) return [b.minX || 0, b.minY || 0];
  const eps = precision ?? size / 1000;
  type Cell = { x: number; y: number; h: number; d: number; max: number };
  const cell = (x: number, y: number, h: number): Cell => {
    const d = (contains(s, [x, y]) ? 1 : -1) * distToEdges(s, [x, y]);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };
  let queue: Cell[] = [];
  const h0 = size / 16;
  for (let x = b.minX; x < b.maxX; x += 2 * h0) for (let y = b.minY; y < b.maxY; y += 2 * h0) queue.push(cell(x + h0, y + h0, h0));
  const c = centroid(s);
  let best = cell(c[0], c[1], 0);
  for (const q of queue) if (q.d > best.d) best = q;
  for (let n = 0; queue.length && n < 800; n++) {
    queue.sort((a, z) => a.max - z.max);
    const q = queue.pop()!;
    if (q.d > best.d) best = q;
    if (q.max - best.d <= eps) continue;
    const h = q.h / 2;
    queue.push(cell(q.x - h, q.y - h, h), cell(q.x + h, q.y - h, h), cell(q.x - h, q.y + h, h), cell(q.x + h, q.y + h, h));
  }
  return [best.x, best.y];
}

/** Where a shape's middle is: its centre of mass, or its visual centre if that falls outside (a crescent, a bay). */
export function centreOf(s: Shape): XY {
  const c = centroid(s);
  return contains(s, c) ? c : visualCentre(s);
}

/* ---- Best overlap: maximum shared area over every shift, by FFT cross-correlation ---- */

function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

function fft2(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  const r = new Float64Array(n);
  const i = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    r.set(re.subarray(y * n, y * n + n));
    i.set(im.subarray(y * n, y * n + n));
    fft(r, i, inverse);
    re.set(r, y * n);
    im.set(i, y * n);
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      r[y] = re[y * n + x];
      i[y] = im[y * n + x];
    }
    fft(r, i, inverse);
    for (let y = 0; y < n; y++) {
      re[y * n + x] = r[y];
      im[y * n + x] = i[y];
    }
  }
}

/** Fill cells whose centres lie inside the shape (even-odd, scanline), into an n × n grid. */
function rasterise(s: Shape, x0: number, y0: number, cell: number, n: number): Float64Array {
  const g = new Float64Array(n * n);
  const edges: [number, number, number, number][] = [];
  for (const p of s)
    for (const r of p)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) edges.push([r[j][0], r[j][1], r[i][0], r[i][1]]);
  for (let row = 0; row < n; row++) {
    const y = y0 + (row + 0.5) * cell;
    const xs: number[] = [];
    for (const [ax, ay, bx, by] of edges) if (ay > y !== by > y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5));
      const to = Math.min(n - 1, Math.floor((xs[k + 1] - x0) / cell - 0.5));
      for (let c = from; c <= to; c++) g[row * n + c] = 1;
    }
  }
  return g;
}

/**
 * The shift of `b` (metres, both shapes around their own centres) that makes it share the most
 * area with `a`. Every shift is scored at once: the cross-correlation of the two rasterised
 * shapes, by FFT. Among near-ties, the shift closest to centre-on-centre wins, so it doesn't jump.
 */
export function bestOverlap(a: Shape, b: Shape, cells = 120): { dx: number; dy: number; shared: number } {
  const A = boundsXY(a);
  const B = boundsXY(b);
  const span = Math.max(A.maxX - A.minX, A.maxY - A.minY, B.maxX - B.minX, B.maxY - B.minY);
  if (!(span > 0)) return { dx: 0, dy: 0, shared: 0 };
  const cell = span / cells;
  let n = 1;
  while (n < 2 * cells + 4) n <<= 1;
  const ar = rasterise(a, A.minX, A.minY, cell, n);
  const br = rasterise(b, B.minX, B.minY, cell, n);
  const ai = new Float64Array(n * n);
  const bi = new Float64Array(n * n);
  fft2(ar, ai, n, false);
  fft2(br, bi, n, false);
  // A · conj(B): correlation C[k] = Σ A[x] · B[x − k], the overlap when B moves by k cells.
  for (let k = 0; k < n * n; k++) {
    const r = ar[k] * br[k] + ai[k] * bi[k];
    const i = ai[k] * br[k] - ar[k] * bi[k];
    ar[k] = r;
    ai[k] = i;
  }
  fft2(ar, ai, n, true);
  let max = 0;
  for (let k = 0; k < n * n; k++) max = Math.max(max, ar[k] / (n * n));
  let best = { dx: 0, dy: 0, d: Infinity };
  for (let ky = 0; ky < n; ky++)
    for (let kx = 0; kx < n; kx++) {
      if (ar[ky * n + kx] / (n * n) < max * 0.995) continue;
      const sx = kx > n / 2 ? kx - n : kx;
      const sy = ky > n / 2 ? ky - n : ky;
      const dx = A.minX - B.minX + sx * cell;
      const dy = A.minY - B.minY + sy * cell;
      const d = Math.hypot(dx, dy);
      if (d < best.d) best = { dx, dy, d };
    }
  return { dx: best.dx, dy: best.dy, shared: max * cell * cell };
}

/** Side by side: `b` just east of `a`, a small gap between, bottom edges level. */
export function sideBySide(a: Shape, b: Shape): { dx: number; dy: number } {
  const A = boundsXY(a);
  const B = boundsXY(b);
  const gap = 0.08 * Math.max(A.maxX - A.minX, B.maxX - B.minX);
  return { dx: A.maxX - B.minX + gap, dy: A.minY - B.minY };
}

const overlaps = new WeakMap<Outline, WeakMap<Outline, { dx: number; dy: number }>>();

/**
 * The placement of `other` over `own` for a mode, both outlines in lng/lat. Free keeps `free`
 * (the user's own drag and turn); the others are worked out from the shapes.
 */
export function placementFor(mode: LayoutMode, own: Outline, other: Outline, free: Placement): Placement {
  if (mode === 'free') return free;
  const a = centredShape(own);
  const b = centredShape(other);
  if (mode === 'centre') return { dx: 0, dy: 0, rot: 0 };
  if (mode === 'side') return { ...sideBySide(a.shape, b.shape), rot: 0 };
  let byOther = overlaps.get(own);
  if (!byOther) overlaps.set(own, (byOther = new WeakMap()));
  let best = byOther.get(other);
  if (!best) byOther.set(other, (best = bestOverlap(a.shape, b.shape)));
  return { dx: best.dx, dy: best.dy, rot: 0 };
}

const centred = new WeakMap<Outline, { shape: Shape; centre: LngLat }>();

/** A shape in metres around its own middle, and that middle in lng/lat (worked out once per outline). */
export function centredShape(o: Outline): { shape: Shape; centre: LngLat } {
  const hit = centred.get(o);
  if (hit) return hit;
  // Measure around the bounds' middle first, then re-centre on the shape's own middle.
  let lng = 0;
  let lat = 0;
  let n = 0;
  for (const p of o)
    for (const [x, y] of p[0]) {
      lng += x;
      lat += y;
      n++;
    }
  const guess: LngLat = [lng / n, lat / n];
  const local = toLocal(o, guess);
  const [cx, cy] = centreOf(local);
  const centre = fromLocal([[[[cx, cy]]]], guess)[0][0][0];
  const out = { shape: toLocal(o, centre), centre };
  centred.set(o, out);
  return out;
}

/**
 * The other place drawn over this pane: placed so its centre sits `p` from this place's centre.
 * `mirror` is for the other pane, which shows this pairing the other way round.
 */
export function placeOther(own: Outline, other: Outline, p: Placement, mirror: boolean): Outline {
  const a = centredShape(own);
  const b = centredShape(other);
  const { dx, dy, rot } = mirror ? invert(p) : p;
  return fromLocal(shift(rotate(b.shape, rot), dx, dy), a.centre);
}

/** The same pairing seen from the other place: its centre's offset and turn. */
export function invert({ dx, dy, rot }: Placement): Placement {
  // In the first frame b = R(rot)·b0 + d. In the second, a = R(−rot)·(a0 − d).
  const back = rotate([[[[-dx, -dy]]]], -rot)[0][0][0];
  return { dx: back[0], dy: back[1], rot: -rot };
}

export const LAYOUT_LABEL: Record<LayoutMode, string> = {
  overlap: 'Best overlap',
  centre: 'Centres',
  side: 'Side by side',
  free: 'Free',
};
