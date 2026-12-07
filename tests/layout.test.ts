import { describe, expect, it } from 'vitest';
import {
  bestOverlap,
  centreOf,
  centroid,
  contains,
  invert,
  placeOther,
  rotate,
  sideBySide,
  type Shape,
} from '../src/layout';
import type { Outline } from '../src/boundary';
import { outlineArea } from '../src/boundary';

const rect = (x0: number, y0: number, x1: number, y1: number): Shape => [
  [
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ],
  ],
];

describe('layout geometry', () => {
  it('finds the centre of mass, holes taken out', () => {
    expect(centroid(rect(0, 0, 10, 4))).toEqual([5, 2]);
    const withHole: Shape = [[rect(0, 0, 10, 10)[0][0], rect(0, 0, 5, 10)[0][0].slice().reverse()]];
    expect(centroid(withHole)[0]).toBeCloseTo(7.5);
  });

  it('puts the middle of a crescent inside it', () => {
    // A "C": the centre of mass falls in the gap, the visual centre on the shape.
    const c: Shape = [
      [
        [
          [0, 0],
          [10, 0],
          [10, 2],
          [2, 2],
          [2, 8],
          [10, 8],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
      ],
    ];
    expect(contains(c, centroid(c))).toBe(false);
    expect(contains(c, centreOf(c))).toBe(true);
  });

  it('overlaps identical shapes exactly, and a small shape inside a big one', () => {
    const a = rect(-50, -50, 50, 50);
    const same = bestOverlap(a, a);
    expect(Math.hypot(same.dx, same.dy)).toBeLessThan(2);
    expect(same.shared).toBeGreaterThan(9000);
    // An L-shape and a square that fits only in its long arm.
    const l: Shape = [
      [
        [
          [0, 0],
          [100, 0],
          [100, 30],
          [30, 30],
          [30, 100],
          [0, 100],
          [0, 0],
        ],
      ],
    ];
    const sq = rect(-15, -15, 15, 15);
    const best = bestOverlap(l, sq);
    // All of the square fits, in the L (its middle lands inside the L, not in the notch).
    expect(best.shared).toBeCloseTo(900, 0);
    expect(contains(l, [best.dx, best.dy])).toBe(true);
  });

  it('puts side by side shapes next to each other, bottoms level', () => {
    const d = sideBySide(rect(-10, -5, 10, 5), rect(-3, -20, 3, 20));
    expect(d.dx).toBeGreaterThan(13);
    expect(-20 + d.dy).toBeCloseTo(-5);
  });

  it('agrees from both panes: the pairing seen the other way round', () => {
    const p = { dx: 1000, dy: -400, rot: 30 };
    const back = invert(invert(p));
    expect(back.dx).toBeCloseTo(p.dx);
    expect(back.dy).toBeCloseTo(p.dy);
    expect(back.rot).toBeCloseTo(p.rot);
    // b's centre relative to a, turned back, is minus a's centre relative to b.
    const q = invert(p);
    const [ax, ay] = rotate([[[[q.dx, q.dy]]]], p.rot)[0][0][0];
    expect(ax).toBeCloseTo(-p.dx);
    expect(ay).toBeCloseTo(-p.dy);
  });

  it('keeps the true ground size wherever a shape is placed', () => {
    const near = (lng: number, lat: number, d: number): Outline => [
      [
        [
          [lng - d, lat - d],
          [lng + d, lat - d],
          [lng + d, lat + d],
          [lng - d, lat + d],
          [lng - d, lat - d],
        ],
      ],
    ];
    const oslo = near(10.75, 59.91, 0.2);
    const quito = near(-78.5, -0.2, 0.1);
    const moved = placeOther(quito, oslo, { dx: 0, dy: 0, rot: 20 }, false);
    expect(outlineArea(moved) / outlineArea(oslo)).toBeCloseTo(1, 2);
  });
});
