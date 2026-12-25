import { describe, expect, it } from "vitest";
import { skyAreaBoundsAt } from "../src/core";
import { visibleBand } from "../src/playtest/fieldBand";
import { compilePlayChart, emptyFieldBand } from "../src/core/playtest";
import type { FlickNote, SkyAreaSegment } from "../src/core/types";
import { guideBand, SkyGuide } from "../src/playtest/skyGuide";
import { chart, flick, move, play, point, segment, sky, T } from "./helpers/playtest";

const middle = segment("middle", T - 350_000, T + 1_200_000, point(500_000, 100_000));

function audition(segments: SkyAreaSegment[], notes: FlickNote[], fps: number, rate = 1, phase = 0) {
  const all = [...(segments.length ? [sky(...segments)] : []), ...notes];
  const guide = new SkyGuide(compilePlayChart(chart(...all), { mode: "auto", rate }));
  let x = 500_000;
  const packets = [];
  for (let i = 0; ; i++) {
    const t = T - 400_000 + Math.round((i + phase) * T * rate / fps);
    if (t > T + 1_400_000) break;
    const band = guideBand(segments.filter((s) => s.startUs <= t && s.endUs > t), t);
    const next = Math.round(T * guide.at(t, band));
    packets.push(move(t, next, x));
    x = next;
  }
  const events = play(all, packets, { rate });
  return { packets, events };
}

describe("tight and crossed Field edges", () => {
  it.each([39_999, 40_000, 40_001])("uses each parallel channel's tolerance once across a gap of %i ppm", gap => {
    const a = segment("a", T, 2 * T, point(400_000, 100_000));
    const b = segment("b", T, 2 * T, point(500_000 + gap, 100_000));
    const guide = new SkyGuide(compilePlayChart(chart(sky(a), sky(b)), { mode: "auto" }));
    const band = guideBand([a, b], T)!;
    const x = guide.at(T, band);
    if (gap <= 40_000) {
      expect(x).toBeCloseTo(.45 + gap / (2 * T), 11);
      expect(play([sky(a), sky(b)], [move(T, Math.round(x * T))]).every(e => e.grade === "exactPlus")).toBe(true);
    } else expect(x).toBeCloseTo(.4, 11);
  });

  for (const direction of ["left", "right"]) {
    it("follows the changing centre even when a fast " + direction + " sweep has no usable width", () => {
      const right = direction === "right";
      const start = point(right ? 100_000 : 900_000, 80_000);
      const end = point(right ? 900_000 : 100_000, 80_000);
      const s = segment("pinch", T, T + 12_000, start, end);
      s.leftEasing = right ? "ease-out" : "ease-in";
      s.rightEasing = right ? "ease-in" : "ease-out";
      const guide = new SkyGuide(compilePlayChart(chart(sky(s)), { mode: "auto" }));
      let previous = right ? 0 : 1;
      for (let t = T; t <= s.endUs; t += 125) {
        const raw = skyAreaBoundsAt(s, t);
        const x = guide.at(t, guideBand([s], t));
        expect(x).toBeCloseTo((raw.left + raw.right) / 2, 11);
        expect((x - previous) * (right ? 1 : -1)).toBeGreaterThan(0);
        previous = x;
        if (raw.left > raw.right) {
          expect(visibleBand(raw)).toEqual({ left: x, right: x });
          expect(emptyFieldBand(raw, .02)).toBe(emptyFieldBand(skyAreaBoundsAt(s, t, true)));
        } else expect(visibleBand(raw)).toEqual(raw);
      }
      expect(emptyFieldBand(skyAreaBoundsAt(s, T + 6_000, true))).toBe(true);
    });
  }
});

describe("automatic cursor through partially overlapping targets", () => {
  for (const direction of ["left", "right"] as const) {
    const target = flick("edge", direction, T, direction === "left" ? 380_000 : 620_000, 200_000);
    it.each([30, 60, 120, 144, 240, 1_000])("shows a restrained " + direction + " brush at %i FPS", (fps) => {
      for (const phase of [0, .25, .5, .75]) {
        const { packets, events } = audition([middle], [target], fps, 1, phase);
        expect(packets.every(({ x }) => x >= 450_000 && x <= 550_000)).toBe(true);
        expect(events.map((e) => e.grade)).toEqual(Array(8).fill("exactPlus"));
      }
    });
    it("touches the exact " + direction + " edge and permits travel as small as a narrow channel", () => {
      for (const width of [100_000, 4_000, 1_000]) {
        const band = segment("thin", T - 350_000, T + 1_200_000, point(500_000, width));
        const center = 500_000 + (direction === "right" ? 1 : -1) * (width / 2 + 100_000);
        const { packets, events } = audition([band], [flick("edge", direction, T, center, 200_000)], 1_000);
        expect(events.every((e) => e.grade === "exactPlus")).toBe(true);
        expect(packets.every(({ x }) => Math.abs(x - 500_000) <= width / 2 + 20_000)).toBe(true);
      }
    });
  }

  it.each([.5, 1, 1.5, 2])("joins 12 small strokes and quick reversals at %f×", (rate) => {
    for (const alternate of [true, false]) {
      const notes = Array.from({ length: 12 }, (_, i) => flick("t-" + i,
        alternate && i % 2 ? "left" : "right", T + i * 62_500, 500_000, 200_000));
      const { packets, events } = audition([middle], notes, 240, rate, .5);
      expect(events.every((e) => e.grade === "exactPlus")).toBe(true);
      expect(packets.every(({ x }) => x >= 450_000 && x <= 550_000)).toBe(true);
      const active = packets.filter((p) => p.timeUs > T && p.timeUs < notes.at(-1)!.timeUs);
      if (!alternate && rate >= 1) expect(active.every(({ dx }) => dx >= 0)).toBe(true);
    }
  });

  it.each([30, 60, 120, 240])("brushes an exact shared edge between frames at %i FPS", (fps) => {
    const note = flick("barely", "right", T, 650_000, 200_000);
    for (const phase of [0, .25, .5, .75]) {
      const { events, packets } = audition([middle], [note], fps, 1, phase);
      expect(packets.every((p) => p.x <= 570_000)).toBe(true);
      expect(events.every((e) => e.grade === "exactPlus")).toBe(true);
    }
  });

  it.each([60, 120, 240, 1_000])("shows both halves of a simultaneous reversal at %i FPS", (fps) => {
    const notes = [flick("a", "right"), flick("b", "left"), flick("c", "right")];
    const { events, packets } = audition([middle], notes, fps, 1, .25);
    expect(packets.some((p) => p.timeUs > T - 30_000 && p.timeUs < T && p.dx > 1_000)).toBe(true);
    expect(packets.some((p) => p.timeUs > T && p.timeUs < T + 30_000 && p.dx < -1_000)).toBe(true);
    expect(events.filter((e) => e.target.family === "flick").map((e) => e.grade)).toEqual(Array(3).fill("exactPlus"));
  });

  for (const direction of ["left", "right"] as const) {
    it("preserves a " + direction + " Flick against the current of a 12 ms Field", () => {
      const a = point(direction === "left" ? 100_000 : 900_000, 100_000);
      const b = point(direction === "left" ? 900_000 : 100_000, 100_000);
      const segments = [segment("start", T - 350_000, T - 6_000, a), segment("sweep", T - 6_000, T + 6_000, a, b),
        segment("stop", T + 6_000, T + 350_000, b)];
      for (const fps of [120, 240, 1_000]) {
        const { events } = audition(segments, [flick("oppose", direction, T, 500_000, 80_000)], fps);
        expect(events.map((e) => e.grade)).toEqual(Array(6).fill("exactPlus"));
      }
    });
  }

  it("demonstrates a short reach to a disjoint target and returns before the grace interval expires", () => {
    const { events, packets } = audition([middle], [flick("far", "right", T, 870_000, 100_000)], 1_000);
    const outside = packets.filter((p) => p.x > 570_000);
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.length).toBeLessThan(150);
    expect(events.every((e) => e.grade === "exactPlus")).toBe(true);
  });

  it("uses both live edges and follows rapid motion without smoothing through a join", () => {
    const a = segment("a", T, T + 12_000, point(100_000, 80_000), point(900_000, 80_000));
    const b = segment("b", a.endUs, a.endUs + 12_000, a.start);
    const guide = new SkyGuide(compilePlayChart(chart(sky(a, b)), { mode: "auto" }));
    for (const [dt, expected] of [[0, .1], [3_000, .3], [6_000, .5], [9_000, .7], [11_999, .899933333], [12_000, .1]]) {
      const t = T + dt;
      expect(guide.at(t, guideBand([t < a.endUs ? a : b], t))).toBeCloseTo(expected, 7);
    }
  });
});
