import { describe, expect, it } from "vitest";
import {
  createPerspectiveLayout, groundMaterialBand, groundSpanPoints, initialSkyAreaSafetyState,
  skyAreaBoundsAt, skyPoint, updateSkyAreaSafety,
} from "../src/core";
import { compilePlayChart, type Flick, type SkyStatus } from "../src/core/playtest";
import { areaDanger, FeedbackState } from "../src/components/playtest/feedbackState";
import { contactPosition, labelHeight, timedHint } from "../src/components/playtest/judgementLabels";
import { clockLabel, practiceChart, practiceRanges, selectedRange, timeError } from "../src/playtest/practice";
import { chart, down, flick, hold, play, point, segment, sky, T, tap } from "./helpers/playtest";

describe("playtest presentation", () => {
  const status = (outsideUs: number): SkyStatus => ({
    timeUs: T + outsideUs, inside: false, linked: true,
    safety: updateSkyAreaSafety(initialSkyAreaSafetyState(), outsideUs, false),
  });

  it.each([37_499, 37_500, 37_501, 112_500, 149_999, 150_000, 150_001])(
    "uses the linked track's squared debt above 25%% at +%i µs outside", (time) => {
      const expected = time <= 37_500 ? 0 : Math.min(1, (time / 150_000) ** 2);
      expect(areaDanger(status(time))).toBeCloseTo(expected, 10);
    });

  it.each(["left", "right"] as const)("merges only superimposed %s lights, not verdicts or other gestures", (dir) => {
    const target = (center: number, width = 200_000, direction = dir) =>
      compilePlayChart(chart(flick("f", direction, T, center, width))).targets[0] as Flick;
    const frame = new FeedbackState();
    const first = target(500_000);
    expect(frame.takeFlick(first, false)).toBe(true);
    expect(frame.takeFlick(first, false)).toBe(false);
    expect(frame.takeFlick(target(540_000), false)).toBe(false); // 80% shared
    expect(frame.takeFlick(target(540_001), false)).toBe(true);
    expect(frame.takeFlick(target(500_000, 50_000), false)).toBe(true);
    expect(frame.takeFlick(target(850_000), false)).toBe(true);
    expect(frame.takeFlick(target(500_000, 200_000, dir === "left" ? "right" : "left"), false)).toBe(true);
    expect(frame.takeFlick(first, true)).toBe(true);
    expect(frame.takeFlick(first, true)).toBe(false);
    frame.sample();
    expect(frame.takeFlick(first, true)).toBe(true);
    expect(frame.takeFlick(first, false)).toBe(true);
  });

  it("shows full danger before first entry and throughout lockout, even if re-entered", () => {
    expect(areaDanger({ ...status(0), linked: false })).toBe(1);
    expect(areaDanger({ ...status(649_999), inside: true })).toBe(1);
    expect(areaDanger({ ...status(650_000), inside: true })).toBe(0);
    expect(areaDanger({ ...status(112_500), inside: true })).toBeCloseTo(.5625);
  });

  it.each([[960, 640], [1440, 900], [2560, 1080]])("separates side, ground and SKY in %i × %i", (w, h) => {
    const layout = createPerspectiveLayout(w, h);
    const positions = Array.from({ length: 6 }, (_, lane) =>
      contactPosition(layout, play([tap("n", lane)], [])[0]));
    const mid = contactPosition(layout, play([hold("h", 1, 4)], [])[0]);
    const upper = contactPosition(layout, play([flick()], [])[0]);
    const field = contactPosition(layout, play([sky(segment())], [])[0]);
    expect(field).toEqual(upper);
    expect(upper.x).toBeCloseTo(skyPoint(layout, .5, 0).x);
    // The four central lanes straddle x=0; the separate SKY plane is centred at world x≈.002.
    expect(mid.x).toBeCloseTo(w / 2);
    expect(upper.x).toBeGreaterThan(mid.x);
    for (const [i, pos] of positions.entries()) {
      expect(pos.y).toBeGreaterThan(upper.y);
      expect(pos.x).toBeGreaterThan(i ? positions[i - 1].x : layout.viewport.x);
      expect(pos.x).toBeLessThan(layout.viewport.x + layout.viewport.width);
    }
    expect(positions[0].y).toBeLessThan(positions[1].y);
    expect(positions[5].y).toBeLessThan(positions[4].y);
    expect(labelHeight(layout, upper, 0)).toBe(upper.y);
    expect(labelHeight(layout, mid, .5)).toBeCloseTo(skyPoint(layout, .5, 0).y - layout.gameplayScale * 77);
  });

  it.each([
    [-25_000, "", ""], [-25_001, "", "EARLY"], [50_000, "", "LATE"], [50_001, "LATE", "LATE"],
    [-100_000, "EARLY", "EARLY"], [-100_001, "", ""],
  ] as const)("keeps Shiny and BREAK free of directional hints at %i µs", (errorUs, plain, exact) => {
    const [event] = play([tap()], [down(T + errorUs)]);
    expect(timedHint(event, false)).toBe(plain);
    expect(timedHint(event, true)).toBe(exact);
  });

  it("mirrors both edges with their easing, lane events and swipe directions, preserving the source", () => {
    const s = segment("curve", T, 2 * T, point(275000), point(712500, 325000));
    s.leftEasing = "ease-in";
    s.rightEasing = "ease-out";
    const c = chart(tap("side", 0), hold("wide", 2, 3), flick("swipe", "right", T, 125000), sky(s));
    c.events = [{ type: "lane-visibility", id: "wall", lane: 5, timeUs: 0, enabled: false }];
    const before = structuredClone(c);
    const mirrored = practiceChart(c, true);
    expect(mirrored.notes[0]).toMatchObject({ id: "side", laneStart: 5 });
    expect(mirrored.notes[1]).toMatchObject({ id: "wide", laneStart: 1, laneSpan: 3 });
    expect(mirrored.notes[2]).toMatchObject({ direction: "left", center: { numerator: 7, denominator: 8 } });
    expect(mirrored.events[0]).toMatchObject({ lane: 0, enabled: false });
    const area = mirrored.notes[3];
    if (area.type !== "field") throw new Error("missing mirrored Field");
    expect(area.segments[0].id).toBe("curve");
    for (const t of [T, T + 1, T + 315021, T + 900000, 2 * T]) {
      const a = skyAreaBoundsAt(s, t);
      const b = skyAreaBoundsAt(area.segments[0], t);
      expect(b.left).toBeCloseTo(1 - a.right, 11);
      expect(b.right).toBeCloseTo(1 - a.left, 11);
    }
    expect(c).toEqual(before);
  });

  it("preserves lane seams and winding in compact material paths", () => {
    const layout = createPerspectiveLayout(1366, 768);
    for (let lane = 0; lane < 6; lane++) for (let width = 1; width <= 6 - lane; width++) {
      for (const cap of [0, .025, .09]) {
        const start = lane + cap, span = width - cap * 2;
        const face = groundMaterialBand(layout, start, span, -.2, .3);
        expect(face).toEqual([...groundSpanPoints(layout, start, span, 0),
          ...groundSpanPoints(layout, start, span, .3).reverse()]);
        expect(face).toHaveLength(4 * width);
      }
    }
  });

  it("keeps the editor's inclusive last handle, but leaves an existing loop half-open", () => {
    const c = chart(tap("a", 1, 1, T), tap("b", 2, 1, 2 * T));
    const loop = { startUs: T, endUs: 2 * T };
    const selection = selectedRange(c, ["a", "b"], T, 2 * T)!;
    expect(selection).toEqual({ startUs: T, endUs: 2 * T + 1 });
    expect(compilePlayChart(c, { range: selection }).targets.map((t) => t.noteId)).toEqual(["a", "b"]);
    const ranges = practiceRanges({ chart: c, positionUs: T, rate: .75, chartSpeed: 4, selection, loop,
      missingAudio: true, durationUs: 3 * T, title: "Untitled" });
    expect(compilePlayChart(c, { range: ranges.loop }).targets.map((t) => t.noteId)).toEqual(["a"]);
    expect(ranges.current).toEqual({ startUs: T, endUs: 3 * T });
    expect(selectedRange(c, ["b"], T, 2 * T)).toEqual({ startUs: 2 * T, endUs: 2 * T + 1 });
  });

  it("isolates a selected SKY segment even with stale time handles", () => {
    const note = sky(segment("a"), segment("b", 2 * T, 3 * T));
    const c = chart(note);
    expect(selectedRange(c, [note.id], T, T + 500, "b")).toEqual({ startUs: 2 * T, endUs: 3 * T + 1 });
    expect(selectedRange(c, [])).toBeUndefined();
  });

  it("formats sub-ms positions without inventing a zero input error", () => {
    expect(clockLabel(-1, 6)).toBe("−00:00.000001");
    expect(clockLabel(59_999_999)).toBe("01:00.000");
    expect(timeError(undefined)).toBe("—");
    expect(timeError(1, 3)).toBe("+0.001 ms");
  });
});
