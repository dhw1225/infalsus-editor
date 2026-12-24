import type { PerspectivePoint } from "../../core";
import { flatten, line, type VisualNode } from "./pixiScene";

function mixColor(from: number, to: number, amount: number): number {
  const mix = (a: number, b: number) => Math.round((a & 255) * (1 - amount) + (b & 255) * amount);
  return (mix(from >> 16, to >> 16) << 16) | (mix(from >> 8, to >> 8) << 8) | mix(from, to);
}

/** Keep the inner face transparent so the ground remains readable through SKY. */
export function playAreaMaterial(
  node: VisualNode, left: PerspectivePoint[], right: PerspectivePoint[], center: PerspectivePoint[],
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
  node.body.poly(flatten([...left, ...right.slice().reverse()])).fill({ color: fill, alpha });
  for (const points of [left, right]) {
    line(node.glow, points).stroke({ color: glow, width: 25 * width, alpha: 0.25 * pulse });
    line(node.glow, points).stroke({ color: glow, width: 11 * width, alpha: 0.61 * pulse });
    line(node.detail, points).stroke({ color: edge, width: 4.3 * width, alpha: 0.98 });
    // A narrow inner bevel follows each edge independently through its easing.
    const bevel = points.map(({ x, y }, i) => ({ x: x + (center[i].x - x) * .076, y }));
    node.body.poly(flatten([...points, ...bevel.reverse()])).fill({ color: edge, alpha: .24 });
  }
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
    node.detail.moveTo(a.x, a.y).lineTo(b.x, b.y)
      .stroke({ color: edge, width: Math.max(.65, 2.7 * width * (1 - k / n * .69)), alpha: .35 });
    if (b.x - a.x > 120 * width) for (let i = 1; i < 12; i++) {
      const f = i / 12;
      node.detail.circle(a.x + (b.x - a.x) * f,
        a.y + (b.y - a.y) * f - 5 * width, 1.13 * width).fill({ color: edge, alpha: .21 });
    }
  }
  if (exit) line(node.detail, [left.at(-1)!, right.at(-1)!]).stroke({ color: edge, width: 2 * width });
  if (entry) {
    const l = left[0];
    const r = right[0];
    line(node.glow, [l, r]).stroke({ color: glow, width: 13 * width, alpha: 0.35 });
    line(node.detail, [l, r]).stroke({ color: edge, width: 3 * width });
    const length = Math.min(25 * width, (r.x - l.x) * 0.22);
    for (const p of [l, r]) {
      const dx = p === l ? length : -length;
      node.detail.poly([p.x, p.y - length * 0.66, p.x + dx, p.y, p.x, p.y + length * 0.35])
        .fill({ color: edge });
    }
  }
  return edge;
}
