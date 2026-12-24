import { describe, expect, it } from "vitest";
import { createPerspectiveFlickShape, createPerspectiveLayout, groundSpanPoints, type PerspectivePoint } from "../src/core";
import { PlayGeometry } from "../src/components/perspective/playtestGeometry";

function area(points: PerspectivePoint[]) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    sum += a.x * b.y - a.y * b.x;
  }
  return Math.abs(sum) / 2;
}

function triangles(g: PlayGeometry) {
  let sum = 0;
  for (let i = 0; i < g.used; i += 3) {
    const triangle = [0, 1, 2].map((j) => {
      const index = g.indices[i + j];
      if (index >= g.vertices) throw new Error("Mesh index outside the used range");
      return { x: g.positions[index * 2], y: g.positions[index * 2 + 1] };
    });
    sum += area(triangle);
  }
  return sum;
}

describe("streamed playfield colors", () => {
  const layout = createPerspectiveLayout(1440, 900);

  it("preserves a concave moving Field with independently curved bevels and a zero-width row", () => {
    const left = [{ x: 4, y: 6 }, { x: 9, y: 4 }, { x: 3, y: 1 }, { x: 1, y: 0 }];
    const right = [{ x: 11, y: 6 }, { x: 10, y: 4 }, { x: 5, y: 1 }, { x: 1, y: 0 }];
    for (const fraction of [1, .076]) {
      const g = new PlayGeometry(2);
      g.strip(left, right, 0xff173e, .57, fraction);
      expect(triangles(g)).toBeCloseTo(fraction * area([...left, ...right.slice().reverse()]), 5);
      expect(g.used).toBe(18);
    }
    expect(() => new PlayGeometry(0)).toThrow(RangeError);
  });

  it("closes a glint around its centre and grows while preserving previous primitives", () => {
    const g = new PlayGeometry(3);
    g.glint(0, 0, 6, 10, 1, 0xffec86, .8);
    const before = triangles(g);
    expect(before).toBe(32);
    g.dot(20, 18, 2, 0xffffff, 1);
    expect(triangles(g) - before).toBeCloseTo(8 * Math.SQRT2, 4);
  });

  it.each(["left", "right"] as const)("covers the curved %s Flick profile once, including tiny targets", direction => {
    const g = new PlayGeometry(3);
    for (const width of [.001, .16, .48, .9]) for (const depth of [0, .12, .4, .99]) {
      const shape = createPerspectiveFlickShape(layout, .05, .05 + width, depth, direction);
      for (const polygon of [shape.base, shape.terminal, shape.core]) {
        g.reset();
        g.fan(polygon.flatMap(p => [p.x, p.y]), 0x11ffaa, .5, polygon === shape.base ? 9 : 0);
        // Compare against the original silhouette after the same float upload.
        const uploaded = polygon.map((p) => ({ x: Math.fround(p.x), y: Math.fround(p.y) }));
        expect(triangles(g)).toBeCloseTo(area(uploaded), 5);
      }
    }
  });

  it("maintains lane seams, tint and index offsets across growth and reuse", () => {
    const g = new PlayGeometry(4);
    const first = groundSpanPoints(layout, 0, 1, 0, .25);
    const second = groundSpanPoints(layout, 1, 4, .01, .25);
    g.append(first, 0x00ffff, .75, .25);
    g.append(second, 0xff00ff, 1);
    expect(triangles(g)).toBeCloseTo(area(first) + area(second), 1);
    expect(Array.from(g.colors.slice(0, 4))).toEqual([0, .75, .75, .75]);
    expect(Array.from(g.colors.slice(12, 16))).toEqual([0, .25, .25, .25]);
    expect(Array.from(g.colors.slice(16, 20))).toEqual([1, 0, 1, 1]);
    const { positions, indices } = g;
    g.reset();
    g.fan([2, 3, 2, 8, 4, 8], 0xffffff, 1);
    expect([g.vertices, g.used, triangles(g)]).toEqual([3, 3, 5]);
    expect(g.positions).toBe(positions);
    expect(g.indices).toBe(indices);
  });

  it("keeps contact strokes continuous through repeated points and a 90° miter", () => {
    const g = new PlayGeometry(1);
    g.stroke([1, 2, 1, 2], 0, .8, 4);
    expect(g.used).toBe(0);
    g.stroke([0, 0, 6, 0, 6, 0, 6, 4], 0, 1, 2);
    expect(triangles(g)).toBe(20);
    expect(Array.from(g.positions.slice(0, g.vertices * 2))).toEqual([0, -1, 0, 1, 7, -1, 5, 1, 7, 4, 5, 4]);
    g.stroke([20, 20, 30, 20, 20, 20], 0, 1, 2);
    expect(g.positions.every(Number.isFinite)).toBe(true);
  });
});
