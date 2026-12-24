import { fillShape, paintLine, type PaintTarget } from "../perspective/playtestBatch";
import { PlayGeometry } from "../perspective/playtestGeometry";
import {
  groundLaneCoordinatePoint, groundLaneEdges, skyPoint, type PerspectiveLayout, type PerspectivePoint,
} from "../../core";
import { SKY_SCALE, type Judgement } from "../../core/playtest";
import { flatten, groundRibbon } from "../perspective/pixiScene";
import type { LightPool } from "./lightPool";

export const WHITE = 0xf0ffff;
export const AQUA = 0x76f9ee;
export const ROSE = 0xff5571;
export const AMBER = 0xffce72;
export const LILAC = 0xba99ff;
export const clamp = (x: number) => Math.max(0, Math.min(1, x));

export function contact(g: PaintTarget, from: PerspectivePoint, to: PerspectivePoint, tint: number, alpha: number, scale: number) {
  for (const [width, intensity] of [[21, 0.11], [10, 0.32], [4, 1]]) {
    paintLine(g, [from.x, from.y, to.x, to.y], tint, intensity * alpha, width * scale);
  }
}

/** A small asymmetric four-point spark in screen space. */
export function glint(g: PaintTarget, x: number, y: number, size: number, tint: number, alpha: number) {
  const w = size * 0.48;
  const t = size * 0.16;
  if (g instanceof PlayGeometry) {
    g.glint(x, y, w, size, t, tint, alpha);
  } else {
    g.poly([x, y - size, x + t, y - t, x + w, y, x + t, y + t, x, y + size,
      x - t, y + t, x - w, y, x - t, y - t]).fill({ color: tint, alpha });
  }
}

export function beam(
  g: PaintTarget, light: LightPool, layout: PerspectiveLayout, start: number, span: number,
  color: number, age: number, sustained: boolean, reduced: boolean, timeUs = 0,
) {
  const s = layout.gameplayScale;
  const fade = sustained ? .78 : Math.min(1, 1.38 * (1 - age) ** 1.65);
  const left = groundLaneEdges(layout, start, 0)[0];
  const right = groundLaneEdges(layout, start + span - 1, 0)[1];
  const c = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
  const tilt = Math.atan2(right.y - left.y, right.x - left.x);
  const width = Math.hypot(right.y - left.y, right.x - left.x);
  light.light(c.x, c.y, width * 1.9, s * (reduced ? 55 : 192), color, fade, tilt);
  light.light(c.x, c.y - 6 * s, width * 1.15, s * 77, WHITE, fade, tilt);
  contact(g, left, right, WHITE, fade, s * 1.9);
  if (reduced) return;
  const middle = start + span / 2;
  const progress = 1 - (1 - age) ** 3;
  const depth = sustained ? .058 : .032 + progress * .18;
  const far = groundLaneCoordinatePoint(layout, middle, depth);
  const back = groundLaneCoordinatePoint(layout, middle, -.021);
  const angle = Math.atan2(far.y - c.y, far.x - c.x);
  // Perspective streaks taper along the pressed lane; the reflection on the
  // front apron is a separate pass, clipped by the 16:9 playfield.
  for (const [spread, opacity] of [[.24,.11], [.11,.24], [.04,.68], [.009,1]]) {
    const a = groundLaneCoordinatePoint(layout, middle - spread, 0);
    const b = groundLaneCoordinatePoint(layout, middle + spread, 0);
    fillShape(g, [a.x, a.y, b.x, b.y, far.x, far.y], spread < .08 ? WHITE : color, opacity * fade);
  }
  for (const spread of [.105, .023]) {
    const a = groundLaneCoordinatePoint(layout, middle - spread, 0);
    const b = groundLaneCoordinatePoint(layout, middle + spread, 0);
    fillShape(g, [a.x, a.y, b.x, b.y, back.x, back.y], 0xffb4db, (spread > .05 ? .39 : .98) * fade);
  }
  paintLine(g, [c.x, c.y, far.x, far.y], WHITE, fade, s * 2.15);
  light.light((c.x * 3 + far.x) / 4, (c.y * 3 + far.y) / 4, Math.hypot(far.y - c.y, far.x - c.x) * 1.23,
    s * (sustained ? 85 : 62), color, fade * .96, angle);
  light.light(c.x, c.y + 6 * s, 162 * s, 140 * s, 0xffc6e4, fade);
  for (let i = 0; i < 9; i++) {
    const u = i * .61803399 % 1;
    const fraction = (u - .5) * .93;
    const p = groundLaneCoordinatePoint(layout, middle + fraction * span, 0);
    const height = sustained ? (.74 + Math.sin(timeUs / 67_000 + i * 38) * .16) : 1 - age;
    const h = (45 + (i * 67) % 106) * s * height;
    const w = (6 + i % 3 * 4) * s;
    const col = i % 3 ? 0x46efff : 0xffe583;
    const top = p.x + (far.x - c.x) * .16;
    fillShape(g, [p.x - w, p.y + 7 * s, top, p.y - h, p.x + w, p.y + 7 * s], col, fade * .38);
    if (i % 2 || sustained) light.light((p.x + top) / 2, p.y - h * .38,
      w * 4.3, h * 1.88, col, fade * .94, Math.atan2(top - p.x, h));
    if (i % 3 === 0) glint(g, p.x, p.y - 8 * s, h * .41, WHITE, fade * .88);
  }
  if (sustained) return;
  // A compact, vanishing point of impact stays on the centre of a wide head.
  // The fan opens along the slope of the side rail, including its reflection.
  const pulse = Math.max(0, 1 - age * 2.65);
  if (pulse > 0) {
    for (let i = 0; i < 12; i++) {
      const angle = tilt + i * Math.PI / 6 + .14;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const w = s * (3 + i % 4) * pulse;
      const r = s * (45 + i * 73 % 74) * (.5 + progress);
      fillShape(g, [c.x - w * sin, c.y + w * cos, c.x + r * cos, c.y + r * sin, c.x + w * sin, c.y - w * cos], i % 3 === 1 ? 0xffe091 : WHITE, pulse);
    }
    glint(g, c.x, c.y + 6 * s, 91 * s * pulse, WHITE, Math.min(1, pulse * 2));
  }
  const radius = (44 + 99 * progress) * s;
  const dx = radius * Math.cos(tilt);
  const dy = radius * Math.sin(tilt);
  for (const sign of [-1, 1]) {
    paintLine(g, [
      c.x + dx * sign * 0.28 - dy * 0.33, c.y + dy * sign * 0.28 + dx * 0.33,
      c.x + dx * sign * 0.74 - dy * 0.33, c.y + dy * sign * 0.74 + dx * 0.33,
      c.x + dx * sign, c.y + dy * sign,
      c.x + dx * sign * 0.8 + dy * 0.24, c.y + dy * sign * 0.8 - dx * 0.24,
    ], 0xffdc66, fade * .74, 2.5 * s);
    light.light(c.x + dx * sign * .75, c.y + dy * sign * .75 + dx * .3,
      135 * s, 33 * s, 0xffc839, fade * .86, tilt);
  }
  for (let i = 0; i < 15; i++) {
    const spread = ((i * 0.618) % 1 - 0.5) * (width + 68 * s);
    const x = c.x + spread * (0.4 + progress) + (far.x - c.x) * progress * 0.32;
    const y = c.y + spread * Math.sin(tilt) - (40 + (i * 59) % 110) * s * progress;
    const r = (5 + (i % 3) * 3) * s;
    if (i % 3) fillShape(g, [x - r, y + r * .7, x, y - r, x + r, y + r * .7], 0xffec86, fade);
    else glint(g, x, y, r * 1.45, WHITE, fade);
    if (i % 2) glint(g, c.x + spread * .47, c.y + 75 * s * progress + spread * Math.sin(tilt),
      r * 1.54, WHITE, fade);
  }
}

export function strike(
  g: PaintTarget, light: LightPool, layout: PerspectiveLayout, event: Judgement, age: number, reduced: boolean,
  flashLanes = 0b111111,
) {
  const { target, grade } = event;
  const miss = grade === "break";
  const s = layout.gameplayScale;
  const color = miss ? ROSE : grade === "near" ? AMBER : grade === "exact" ? LILAC : AQUA;
  const alpha = (1 - age) ** 2;
  if (target.family === "sky") return;
  if (target.family === "flick") {
    const a = skyPoint(layout, target.left / SKY_SCALE, 0);
    const b = skyPoint(layout, target.right / SKY_SCALE, 0);
    const side = target.note.direction === "left" ? -1 : 1;
    const hue = miss ? ROSE : side < 0 ? 0xffd257 : 0x73efb4;
    contact(g, a, b, hue, alpha, s * 1.8);
    if (miss || reduced) {
      const p = side < 0 ? a : b;
      paintLine(g, [p.x - side * 16 * s, p.y - 13 * s, p.x, p.y, p.x - side * 16 * s, p.y + 13 * s], hue, alpha, s * 5);
      return;
    }
    const travel = 1 - (1 - clamp(age * 1.75)) ** 2;
    const start = side < 0 ? b.x : a.x;
    const x = start + side * ((b.x - a.x) + 36 * s) * travel;
    const y = a.y;
    const strength = 1 - age;
    const tail = x - (x - start) * (1 - age);
    light.light(x, y, 214 * s, 165 * s, hue, strength);
    light.light(x, y, 316 * s, 34 * s, WHITE, strength);
    fillShape(g, [tail, y, x - side * 12 * s, y - 19 * s, x + side * 15 * s, y, x - side * 12 * s, y + 19 * s], hue, strength * 0.62);
    paintLine(g, [tail, y, x + side * 21 * s, y], WHITE, strength, 4 * s);
    for (let i = 0; i < 11; i++) {
      const k = ((i * 0.618) % 1);
      const x1 = x - side * (10 + k * 125) * s * travel;
      const y1 = y + (i - 5) * (17 - k * 9) * s * Math.sqrt(travel);
      paintLine(g, [x1, y1, x1 - side * (14 + k * 46) * s, y1 + (i - 5) * s], i % 2 ? WHITE : hue, alpha, 2.1 * s);
      glint(g, x1, y1, (5 + i % 4 * 3) * s, WHITE, strength);
    }
    glint(g, x, y, 51 * s, WHITE, strength);
    return;
  }
  const { laneStart, laneSpan } = target.note;
  if (miss) {
    for (let lane = laneStart; lane < laneStart + laneSpan; lane++) {
      if (!(flashLanes & (1 << lane))) continue;
      const [a, b] = groundLaneEdges(layout, lane, 0);
      contact(g, a, b, color, alpha, s * 1.4);
      if (g instanceof PlayGeometry) {
        g.append(groundRibbon(layout, lane, 1, 0, .012), color, .39 * alpha, 0);
      } else {
        for (let i = 0; i < 4; i++) {
          g.poly(flatten(groundRibbon(layout, lane, 1, i * .003, (i + 1) * .003)))
            .fill({ color, alpha: .39 * alpha * (3.5 - i) / 4 });
        }
      }
    }
    return;
  }
  if (target.part === "head" || target.part === "tail") {
    beam(g, light, layout, laneStart, laneSpan, color, age, false, reduced);
    return;
  }
  // Sustains already have their own steady emission. Only pulse the contact.
  const a = groundLaneEdges(layout, laneStart, 0)[0];
  const b = groundLaneEdges(layout, laneStart + laneSpan - 1, 0)[1];
  contact(g, a, b, color, alpha, s * 1.4);
}
