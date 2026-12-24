import { groundLanePoint, projectSurface, staticPlayfieldSurfaces, type PerspectiveLayout } from "../../core";
import type { Graphics } from "pixi.js";
import { acquireGraphics, flatten, type EditorLayers } from "../perspective/pixiScene";
import type { LightPool } from "./lightPool";

const rails = staticPlayfieldSurfaces().filter((s) => s.kind === "rail-left" || s.kind === "rail-right");

/** Faceted pads on each of the six physical surfaces, including a dim reflection below Z=judgeZ. */
function keybeds(g: Graphics, layout: PerspectiveLayout) {
  const s = layout.gameplayScale;
  for (let lane = 0; lane < 6; lane++) {
    const at = (u: number, depth: number) => groundLanePoint(layout, lane, u, depth);
    const side = lane === 0 || lane === 5;
    const surface = [at(.022, -.04), at(.978, -.04), at(.978, 1), at(.022, 1)];
    g.poly(flatten(surface)).fill({ color: side ? 0x100c26 : 0x00162e, alpha: side ? .42 : .6 });
    const accent = 0xa8ffff;
    const bed = (depth: number, width: number) => [at(.5 - width, depth), at(.5 + width, depth)];
    for (const sign of [-1, 1]) {
      let prev = bed(.0024 * sign, .292);
      const outline = [at(.027, .0059 * sign), ...prev, at(.973, .0059 * sign)];
      for (let i = 0; i < 12; i++) {
        const depth = .0059 + i * .0045;
        const next = bed(depth * sign, .473);
        g.poly(flatten([prev[0], prev[1], next[1], next[0]]))
          .fill({ color: accent, alpha: (sign > 0 ? .19 : .09) * (1 - i / 12) ** 3 });
        prev = next;
        if (sign < 0 && i === 3) break;
      }
      g.moveTo(outline[0].x, outline[0].y);
      for (const p of outline.slice(1)) g.lineTo(p.x, p.y);
      g.stroke({ color: accent, alpha: sign > 0 ? .44 : .22, width: 1.6 * s });
    }
    // Fine graduations sit in the perspective plane, never on the notes.
    for (const u of side ? [.24, .32, .41, .5, .59, .68, .76] : [.31, .5, .69]) {
      const p = at(u, .001);
      g.moveTo(p.x, p.y);
      for (let i = 0; i < 6; i++) {
        const q = at(u, .01 + i * .011);
        g.lineTo(q.x, q.y).stroke({ width: (u === .5 ? 2.5 : 1.1) * s, color: accent,
          alpha: (side ? .27 : .63) * (1 - i / 6) ** 2 });
        g.moveTo(q.x, q.y);
      }
    }
    if (!side) for (let i = 0; i < 14; i++) {
      const d = .013 + .0024 * i;
      for (const a of [.046, .954]) {
        const sign = a > .5 ? -1 : 1;
        const p = at(a, d), q = at(a + .041 * sign, d);
        g.moveTo(p.x, p.y).lineTo(q.x, q.y).stroke({ width: s, color: accent, alpha: .27 * (1 - i / 14) });
      }
    }
  }
}

/** A quiet, fixed frame around the moving notes. Rebuilt only on viewport changes. */
export function renderScenery(layers: EditorLayers, layout: PerspectiveLayout, lights: LightPool) {
  const { viewport, gameplayScale: s, centerX: cx, farGroundY: horizon } = layout;
  const { atmosphere, track } = layers;
  const { x, y, width: w, height: h } = viewport;
  acquireGraphics(atmosphere).rect(x, y, w, h).fill({ color: 0x030716, alpha: .82 });
  lights.haze(atmosphere, cx, horizon + h * 0.06, w * 1.18, h * 0.96, 0x2f577f, 0.48);
  lights.haze(atmosphere, cx - w * 0.24, horizon + h * 0.1, w * 0.65, h * 0.7, 0x42418d, 0.3);
  lights.haze(atmosphere, cx + w * 0.24, horizon + h * 0.1, w * 0.65, h * 0.7, 0x783258, 0.28);
  const dust = acquireGraphics(atmosphere);
  // Golden-angle placement stays stable across DPI and aspect changes.
  for (let i = 1; i < 280; i++) {
    const u = i * 0.61803399 % 1;
    const v = i * 0.75487767 % 1;
    if (v > 0.55 || (v < 0.2 && (u < 0.24 || u > 0.76))) continue;
    const px = x + u * w;
    const py = y + v * h;
    const radius = (0.55 + (i % 5) * 0.29) * s;
    dust.circle(px, py, radius).fill({ color: 0xc1d8ff, alpha: 0.18 + (i % 4) * 0.085 });
    if (i % 8 === 0) dust.moveTo(px - 4 * radius, py).lineTo(px + 4 * radius, py)
      .stroke({ color: 0xa7c3fa, width: 0.8 * s, alpha: 0.27 });
  }
  for (const sign of [-1, 1]) {
    const ink = sign === -1 ? 0x977bff : 0xff77ae;
    for (let i = 0; i < 16; i++) {
      const r = .135 + .031 * i;
      const ox = cx + sign * w * r;
      const oy = y + h * (.085 + (i * .149 % .15));
      const base = cx + sign * w * (.067 + r * .75);
      const a = (i * .618 % 1);
      dust.poly([cx, horizon, ox, oy, base, oy + h * a * .34]).fill({ color: ink, alpha: .014 + a * .022 });
      dust.moveTo(ox + sign * 46 * s, oy - h * .21).lineTo(ox, oy).lineTo(base, oy + h * a * .34)
        .stroke({ color: 0x93b5e5, width: (i % 3 ? 1.25 : 3) * s, alpha: .16 * a });
    }
    // Distant mirrored arcs and broken, refracted strips frame the vanishing point.
    for (let n = 0; n < 12; n++) {
      const k = n * .61803 % 1;
      const u = .2 + n * .031;
      const ox = cx + sign * w * u;
      const oy = y + h * (.11 + k * .18);
      dust.moveTo(ox, oy - h * .25).lineTo(ox + sign * w * .055, oy)
        .lineTo(ox - sign * w * .1, oy + h * (.07 + u * .37))
        .stroke({ color: ink, width: s * (2 + k * 10), alpha: .046 + .062 * k });
    }
    for (const radius of [.185, .194, .39]) {
      dust.ellipse(cx + sign * w * .47, y + h * .24, w * radius, h * radius)
        .stroke({ color: 0x9fc8ff, width: s * 1.4, alpha: .16 });
    }
  }
  // Ridges on the outer rails are decorative. Lane highlights below use
  // the actual sloped planes so the side keys have the same visual width as notes.
  const g = acquireGraphics(track);
  for (const rail of rails) {
    const lane = rail.kind === "rail-left" ? 0 : 5;
    const color = lane === 0 ? 0xaaa2ff : 0xfd86ac;
    const vertices = rail.vertices;
    const at = (u: number, far: boolean) => {
      const a = vertices[far ? 3 : 0];
      const b = vertices[far ? 2 : 1];
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z, u, v: Number(far) };
    };
    const railBand = (a: number, b: number, tint: number, alpha: number) => {
      const projected = projectSurface(viewport, [at(a, false), at(b, false), at(b, true), at(a, true)]);
      if (projected.length >= 3) g.poly(flatten(projected)).fill({ color: tint, alpha });
    };
    railBand(0, 1, 0x060916, .88);
    for (let j = 0; j < 8; j++) {
      const u = j / 8;
      railBand(u, u + 0.026, 0x050a16, 0.74);
      railBand(u + 0.026, u + 0.036, color, 0.12);
    }
    const outer = lane === 0 ? 0 : 1;
    railBand(outer, outer ? 0.984 : 0.016, color, .35);
    for (const t of [0.05, 0.09, 0.91, 0.95]) {
      const a = groundLanePoint(layout, lane, t, -0.032);
      const b = groundLanePoint(layout, lane, t, 1);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color, width: 1.25 * s, alpha: 0.32 });
    }
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 68; i++) {
      const a = i * .75487767 % 1;
      const t = .085 + .975 * (i / 68) ** 1.55;
      const px = cx + sign * w * t * (.44 + a * .08);
      const py = y + h * (.038 + t * (.42 + (i * .618 % 1) * .14));
      const r = (.9 + t * 13 * (.45 + a * .66)) * s;
      const tone = i % 3 ? 0xff7eb3 : 0xa98bff;
      const bright = .36 + a * .63;
      if (i % 2 === 0) lights.haze(track, px, py, r * 8, r * 7, tone, t * .36);
      g.poly([px - r * sign, py - r * .8, px + r * sign, py, px, py + r * .87])
        .stroke({ color: tone, width: (.6 + t * 1.8) * s, alpha: bright });
    }
  }
  keybeds(g, layout);
}
