import { fillShape, paintLine, type PaintTarget } from "../perspective/playtestBatch";
import type { Graphics } from "pixi.js";
import {
  groundLaneEdges, SKY_AREA_BOUNDARY_TOLERANCE, SKY_AREA_FORCED_MISS_US, SKY_AREA_SAFE_DURATION_US, skyAreaBoundsAt, skyPoint,
  type PerspectiveLayout,
} from "../../core";
import { visibleBand } from "../../playtest/fieldBand";
import { SKY_SCALE, emptyFieldBand, intersectsSweep } from "../../core/playtest";
import type { PlayRunner } from "../../playtest/runner";
import { acquireGraphics, flatten, groundRibbon, type EditorLayers } from "../perspective/pixiScene";
import type { FeedbackState } from "./feedbackState";
import type { LightPool } from "./lightPool";
import { AMBER, AQUA, beam, clamp, contact, glint, LILAC, ROSE, strike, WHITE } from "./strikes";

function cursor(
  g: Graphics, lights: LightPool, layout: PerspectiveLayout, x: number, rawX: number,
  color: number, remaining: number | undefined, reduced: boolean,
) {
  const p = skyPoint(layout, x, 0);
  const far = skyPoint(layout, x, 1);
  const s = Math.max(0.49, layout.gameplayScale);
  const stem = 38 * s;
  const w = 61 * s;
  const base = p.y - 14 * s;
  // The ray is projected to a constant ratio on the SKY plane, not a vertical HUD tick.
  const length = Math.hypot(far.x - p.x, far.y - base);
  const angle = Math.atan2(far.y - base, far.x - p.x);
  lights.light(p.x * .73 + far.x * .27, base * .73 + far.y * .27,
    length, 55 * s, 0xffce49, reduced ? .19 : .37, angle);
  g.poly([p.x - 5 * s, base, p.x + 5 * s, base, far.x, far.y]).fill({ color: 0xffdfa1, alpha: .24 });
  g.poly([p.x - 2.3 * s, base, p.x + 2.3 * s, base, far.x, far.y]).fill({ color: 0xffffbb, alpha: .99 });
  if (rawX !== x) {
    const { viewport } = layout;
    const dx = (rawX - x) * (skyPoint(layout, 1, 0).x - skyPoint(layout, 0, 0).x);
    const raw = Math.max(viewport.x + w, Math.min(viewport.x + viewport.width - w, p.x + dx));
    g.moveTo(raw, base - stem * 0.48).lineTo(p.x, base - stem * 0.48)
      .stroke({ color: WHITE, alpha: 0.54, width: 1.5 * s });
    g.poly([raw, base - stem, raw - w, base, raw + w, base]).stroke({ color: WHITE, width: s * 2, alpha: 0.56 });
  }
  lights.light(p.x, base - stem / 2, w * 3.1, stem * 2.8, color, reduced ? .22 : .4);
  lights.light(p.x, p.y, w * 2.6, 44 * s, 0xffecbd, .64);
  const peak = base - stem;
  const pivot = base - stem * .26;
  // A suspended prism. Its centre notch is registered to the contact diamond below.
  g.poly([p.x, peak, p.x + w, base - 5 * s, p.x + w, base, p.x - w, base, p.x - w, base - 5 * s])
    .fill({ color }).stroke({ color: 0x401e57, alpha: .56, width: 2.5 * s, join: "round" });
  g.poly([p.x, peak, p.x + w, base - 5 * s, p.x, pivot, p.x - w, base - 5 * s])
    .fill({ color: 0xfffaff, alpha: .29 });
  g.poly([p.x, peak, p.x, pivot, p.x - w, base - 5 * s]).fill({ color: WHITE, alpha: .4 });
  g.poly([p.x, pivot, p.x + w, base, p.x - w, base]).fill({ color: 0x511887, alpha: .18 });
  g.moveTo(p.x - w, base).lineTo(p.x, pivot).lineTo(p.x + w, base)
    .stroke({ color: 0xffeeff, width: 1.45 * s, alpha: .86 });
  g.moveTo(p.x - w, base - 5 * s).lineTo(p.x, peak).lineTo(p.x + w, base - 5 * s)
    .stroke({ color: 0xffeeff, width: 1.95 * s });
  g.moveTo(p.x, peak).lineTo(p.x, p.y + 4 * s).stroke({ color: WHITE, width: 1.35 * s, alpha: .84 });
  g.poly([p.x, base, p.x + 9 * s, p.y, p.x, p.y + 7 * s, p.x - 9 * s, p.y]).fill({ color: WHITE });
  if (remaining !== undefined && remaining < 1) {
    const y = p.y + 19 * s;
    g.roundRect(p.x - w - 2 * s, y - 2 * s, 2 * w + 4 * s, 9 * s, 4 * s).fill({ color: 0x100e23 });
    if (remaining > 0) g.rect(p.x - w, y, 2 * w * remaining, 5 * s).fill({ color });
  }
}

function trail(g: PaintTarget, layout: PerspectiveLayout, runner: PlayRunner) {
  const { session, plan } = runner;
  const { input } = session.state;
  const window = 50_000 * plan.rate;
  for (let i = input - 1; i >= Math.max(0, input - 96); i--) {
    const sample = session.inputs[i];
    const elapsed = runner.feedbackUs - sample.timeUs;
    if (sample.kind === "reset" || sample.kind === "prime" || elapsed > window) break;
    if (sample.kind === "move" && sample.dx) {
      const start = skyPoint(layout, sample.x / SKY_SCALE, 0);
      const prior = skyPoint(layout, clamp(((sample.rawX ?? sample.x) - sample.dx) / SKY_SCALE), 0);
      if (start.x === prior.x) continue;
      paintLine(g, [start.x, start.y, prior.x, prior.y], prior.x < start.x ? 0x73efb4 : 0xffd257,
        .75 * (1 - elapsed / window), 7 * layout.gameplayScale);
    }
  }
}

export function renderFeedback(
  layers: EditorLayers, layout: PerspectiveLayout, runner: PlayRunner | undefined,
  frame: FeedbackState, lights: LightPool, batch?: PaintTarget,
) {
  const { palette } = layers;
  const overlay = acquireGraphics(layers.overlay);
  const g = batch ?? overlay;
  const scale = layout.gameplayScale;
  const session = runner?.session;
  const state = session?.state;
  const reduced = !!runner?.plan.prefs.reducedMotion || layers.capabilities.reducedMotion;
  const now = runner?.feedbackUs ?? 0;
  const skyTime = runner?.automaticSky ? runner.positionUs : session?.timeUs ?? 0;
  const warm = runner?.phase === "resuming" && !runner.replaying;
  let held = warm && !runner.automaticGround ? runner.controls.heldMask : frame.keyMask;
  let holds = 0;
  let linked = false;
  let inside = false;
  let broken = false;
  let balance = 1;
  let forced = 0;
  const rawX = (warm ? runner.controls.rawX : (state?.rawX ?? SKY_SCALE / 2)) / SKY_SCALE;
  const x = frame.guideX ?? clamp(rawX);
  lights.begin();
  if (state && runner && session) {
    const { ground, events } = state;
    for (const note of ground.active) {
      const active = frame.holds.get(note.id);
      if (active) holds++;
      if (active && (!warm || runner.automaticGround)) {
        beam(g, lights, layout, note.laneStart, note.laneSpan, AQUA, 0, true, reduced, now);
      } else if (!warm && !active) {
        const [a] = groundLaneEdges(layout, note.laneStart, 0);
        const [, b] = groundLaneEdges(layout, note.laneStart + note.laneSpan - 1, 0);
        contact(g, a, b, ROSE, 0.72, scale);
      }
    }
    if (!warm) for (let i = 0; i < 6; i++) if (ground.held[i]) held |= 1 << i;
    const fadeUs = (reduced ? 130_000 : 310_000) * runner.plan.rate;
    let flashed = 0;
    for (let i = events.length - 1; i >= Math.max(0, events.length - 40); i--) {
      const event = events[i];
      const age = (now - event.decidedUs) / fadeUs;
      if (age >= 1) break;
      const { target } = event;
      if (target.family === "flick" && !frame.takeFlick(target, event.grade === "break")) continue;
      if (target.family === "hold" || target.family === "tap") {
        // A burst of missed ticks must not stack into an opaque wall over the
        // incoming notes. Keep the newest flash per lane, including wide heads.
        if (event.grade === "break") {
          const mask = ((1 << target.note.laneSpan) - 1) << target.note.laneStart;
          if ((mask & flashed) === mask) continue;
          strike(g, lights, layout, event, age, reduced, mask & ~flashed);
          flashed |= mask;
          continue;
        }
      }
      strike(g, lights, layout, event, age, reduced);
    }

    const wash = acquireGraphics(layers.grid);
    for (let lane = 0; lane < 6; lane++) {
      if (!(held & (1 << lane))) continue;
      const color = lane === 0 ? palette.leftEdge : lane === 5 ? palette.rightEdge : palette.lane;
      for (let strip = 0; strip < 10; strip++) {
        wash.poly(flatten(groundRibbon(layout, lane, 1, 0.011 * strip, 0.011 * (strip + 1))))
          .fill({ color, alpha: 0.23 * (1 - strip / 10) ** 2 });
      }
      const edges = groundLaneEdges(layout, lane, 0);
      paintLine(g, flatten(edges), WHITE, 1, 6 * scale);
      if (frame.wideLanes & (1 << lane)) {
        // The whole Hold stays illuminated. A short mark below the rail
        // identifies each real supporting finger even with key hints off.
        const [a, b] = edges;
        const y = 26 * scale;
        const mark = [a.x * .80 + b.x * .20, a.y * .80 + b.y * .20 + y,
          (a.x + b.x) * .5, (a.y + b.y) * .5 + y + 5 * scale,
          a.x * .20 + b.x * .80, a.y * .20 + b.y * .80 + y];
        paintLine(g, mark, 0x07132d, .92, 9 * scale);
        paintLine(g, mark, 0x82fff5, 1, 4 * scale);
      }
    }

    lights.sky();
    for (const [segment, status] of frame.contacts) {
      const raw = skyAreaBoundsAt(segment, skyTime);
      const { left, right } = visibleBand(raw);
      const on = runner.automaticSky
        ? intersectsSweep((raw.left - SKY_AREA_BOUNDARY_TOLERANCE) * SKY_SCALE,
          (raw.right + SKY_AREA_BOUNDARY_TOLERANCE) * SKY_SCALE, x * SKY_SCALE, x * SKY_SCALE)
        : status.inside;
      const fail = !runner.automaticSky && status.safety.broken;
      if (!runner.automaticSky) {
        balance = Math.min(balance, status.safety.remainingSafeUs / SKY_AREA_SAFE_DURATION_US);
        forced = Math.max(forced, status.safety.remainingForcedMissUs / SKY_AREA_FORCED_MISS_US);
      }
      linked ||= runner.automaticSky || status.linked;
      inside ||= on;
      broken ||= fail;
      const a = skyPoint(layout, left, 0);
      const b = skyPoint(layout, right, 0);
      const danger = frame.areas.get(segment)!;
      const tone = danger === 1 ? ROSE : on ? WHITE : AMBER;
      if (emptyFieldBand(raw, SKY_AREA_BOUNDARY_TOLERANCE)) {
        // No x can make contact here. Safety can still carry the player
        // across the pinch, so reserve the red cue for an actual penalty.
        const r = 8 * scale;
        for (const d of [-r, r]) paintLine(g, [a.x - r, a.y - d, a.x + r, a.y + d],
          fail ? ROSE : AMBER, 1, 4 * scale);
        continue;
      }
      lights.light((a.x + b.x) / 2, a.y, (b.x - a.x) * 1.62, scale * 100, danger === 1 ? ROSE : LILAC, 0.62);
      contact(g, a, b, tone, 1, scale * 1.4);
      for (const p of [a, b]) {
        paintLine(g, [p.x, p.y - 15 * scale, p.x, p.y + 15 * scale], tone, 1, 4 * scale);
      }
      if (on && !fail && !reduced) {
        const seconds = skyTime / 1e6;
        const count = Math.min(78, Math.max(16, Math.round((b.x - a.x) / (7.8 * scale))));
        for (let i = 0; i < count; i++) {
          const phase = seconds * (2.3 + i % 4 * 0.4) + i * 0.248;
          const t = phase - Math.floor(phase);
          const rx = (i * 0.618 + t * 0.06) % 1;
          const px = a.x + (b.x - a.x) * rx;
          const sign = i % 2 ? -1 : 1;
          const py = a.y + sign * (1 + t * (17 + (i * 17) % 39)) * scale;
          const r = (6 + (i % 5) * 1.65) * scale;
          if (i % 5 === 0) glint(g, px, py, r * 1.4, WHITE, 1 - t);
          else fillShape(g, [px - r, py - sign * r * .5, px + r, py - sign * r * .5, px, py + sign * r],
            i % 3 ? 0xffeeff : 0xeeb2ff, Math.min(1, (1 - t) * 1.5));
          if (i % 7 === 0) lights.light(px, py, r * 10, r * 5, 0xe89afa, 1 - t);
        }
      }
    }
    if (!runner.automaticSky && !reduced && !warm) trail(g, layout, runner);
  }
  const activeArea = !!frame.contacts.size;
  const color = broken ? ROSE : activeArea && !inside ? AMBER : 0xda8bff;
  lights.pointer();
  cursor(overlay, lights, layout, x, runner?.automaticSky ? x : rawX, color,
    activeArea ? (broken ? forced : balance) : undefined, reduced);
  return { held, holds, x, sky: !activeArea ? "idle" : broken ? "broken" : inside ? "inside" : linked ? "safe" : "waiting" };
}
