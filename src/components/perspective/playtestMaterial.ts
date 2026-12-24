import type { PerspectivePoint } from "../../core";
import { flatten, type VisualNode } from "./pixiScene";
import { fillShape, paintLine } from "./playtestBatch";
import { PlayGeometry } from "./playtestGeometry";

function mixColor(from: number, to: number, amount: number): number {
  const mix = (a: number, b: number) => Math.round((a & 255) * (1 - amount) + (b & 255) * amount);
  return (mix(from >> 16, to >> 16) << 16) | (mix(from >> 8, to >> 8) << 8) | mix(from, to);
}

/** Keep the inner face transparent so the ground remains readable through SKY. */
export function playAreaMaterial(
  node: VisualNode | PlayGeometry, left: PerspectivePoint[], right: PerspectivePoint[], center: PerspectivePoint[],
  danger: number | undefined, scale: number, pulse: number, entry: boolean, exit: boolean,
  startUs: number, endUs: number,
) {
  const active = danger !== undefined;
  const redness = danger ?? 0;
  const glow = mixColor(0x8344ff, 0xff173e, redness);
  const edge = mixColor(active ? 0xfff2ff : 0xead6ff, 0xff818b, redness);
  const fill = mixColor(active ? 0x582fb9 : 0x6134ad, 0xeb143e, redness);
  const alpha = (active ? .48 : .39) + redness * .09;
  const width = Math.max(0.65, scale);
  const haze = node instanceof PlayGeometry ? node : node.glow;
  const detail = node instanceof PlayGeometry ? node : node.detail;
  const edges = [flatten(left), flatten(right)];
  for (const xy of edges) {
    paintLine(haze, xy, glow, .25 * pulse, 25 * width);
    paintLine(haze, xy, glow, .61 * pulse, 11 * width);
  }
  if (entry) paintLine(haze, [left[0].x, left[0].y, right[0].x, right[0].y], glow, .35, 13 * width);

  // A narrow inner bevel follows each edge independently through its easing.
  if (node instanceof PlayGeometry) {
    node.strip(left, right, fill, alpha);
    node.strip(left, center, edge, .24, .076);
    node.strip(right, center, edge, .24, .076);
  } else {
    node.body.poly(flatten([...left, ...right.slice().reverse()])).fill({ color: fill, alpha });
    for (const points of [left, right]) {
      const bevel = points.map(({ x, y }, i) => ({ x: x + (center[i].x - x) * .076, y }));
      node.body.poly(flatten([...points, ...bevel.reverse()])).fill({ color: edge, alpha: .24 });
    }
  }
  for (const xy of edges) paintLine(detail, xy, edge, .98, 4.3 * width);
  // Anchor the sheen to chart time, including after seeking or a clipped entry.
  // These slanted reflections carry no judgement or tempo semantics.
  const step = 160_000;
  const n = left.length - 1;
  const at = (edge: PerspectivePoint[], k: number) => {
    const i = Math.min(n - 1, Math.floor(k));
    const t = k - i;
    return { x: edge[i].x * (1 - t) + edge[i + 1].x * t, y: edge[i].y * (1 - t) + edge[i + 1].y * t };
  };
  for (let t = Math.ceil(startUs / step) * step, count = 0; t < endUs && count < 40; t += step, count++) {
    const k = (t - startUs) / (endUs - startUs) * n;
    const a = at(left, k), b = at(right, Math.min(n, k + n * 7500 / (endUs - startUs)));
    if (Math.abs(a.x - b.x) < 5) continue;
    paintLine(detail, [a.x, a.y, b.x, b.y], edge, .35, Math.max(.65, 2.7 * width * (1 - k / n * .69)));
    if (b.x - a.x > 120 * width) for (let i = 1; i < 12; i++) {
      const f = i / 12;
      const x = a.x + (b.x - a.x) * f;
      const y = a.y + (b.y - a.y) * f - 5 * width;
      if (detail instanceof PlayGeometry) detail.dot(x, y, 1.13 * width, edge, .21);
      else detail.circle(x, y, 1.13 * width).fill({ color: edge, alpha: .21 });
    }
  }
  if (exit) paintLine(detail, [left[n].x, left[n].y, right[n].x, right[n].y], edge, 1, 2 * width);
  if (entry) {
    const l = left[0];
    const r = right[0];
    paintLine(detail, [l.x, l.y, r.x, r.y], edge, 1, 3 * width);
    const length = Math.min(25 * width, (r.x - l.x) * 0.22);
    for (const p of [l, r]) {
      const dx = p === l ? length : -length;
      fillShape(detail, [p.x, p.y - length * 0.66, p.x + dx, p.y, p.x, p.y + length * 0.35], edge, 1);
    }
  }
  return edge;
}
