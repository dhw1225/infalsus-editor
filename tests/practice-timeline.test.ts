import { describe, expect, it } from "vitest";
import { compilePlayChart } from "../src/core/playtest";
import {
  adjacentStop, focusRange, MAP_WIDTH, moveHandle, noteStops, positionIn, rangeLabels, rulerLabels,
  scoreMap, timeIn, timelineBounds,
} from "../src/playtest/practiceTimeline";
import { chart, flick, hold, rng, segment, sky, T, tap } from "./helpers/playtest";

const whole = { startUs: -T, endUs: 3 * T + 1 };
const part = { startUs: T, endUs: 2 * T };

describe("practice timeline", () => {
  it("keeps the lead-in, the exclusive last microsecond and the extent of external selections", () => {
    expect(timelineBounds(whole, part)).toEqual(whole);
    expect(timelineBounds(whole, { startUs: -2 * T, endUs: 4 * T })).toEqual({ startUs: -2 * T, endUs: 4 * T });
    expect(timelineBounds(whole, { startUs: -2 * T, endUs: -T })).toEqual({ startUs: -2 * T, endUs: whole.endUs });
    expect(positionIn(whole, -T)).toBe(0);
    expect(positionIn(whole, whole.endUs)).toBe(1);
    expect(timeIn(whole, -10)).toBe(-T);
    expect(timeIn(whole, 10)).toBe(whole.endUs);
    expect(timeIn(part, .1234567)).toBe(1_123_457);
  });

  it("zooms around the range without losing either edge or moving the selection", () => {
    const bounds = { startUs: -5 * T, endUs: 55 * T + 1 };
    expect(focusRange(bounds, bounds)).toBeUndefined();
    expect(focusRange(part, { startUs: T, endUs: T + 1 })).toBeUndefined();
    expect(focusRange(bounds, part)).toEqual({ startUs: 750_000, endUs: 2_250_000 });
    expect(focusRange(bounds, { startUs: -5 * T, endUs: -5 * T + 1 })).toEqual({ startUs: -5 * T, endUs: -4 * T });
    expect(focusRange(bounds, { startUs: 55 * T, endUs: bounds.endUs })).toEqual({ startUs: 54 * T + 1, endUs: bounds.endUs });
    const random = rng(59);
    for (let i = 0; i < 500; i++) {
      const startUs = timeIn(bounds, random());
      const range = { startUs, endUs: Math.max(startUs + 1, timeIn(bounds, random())) };
      const focus = focusRange(bounds, range) ?? bounds;
      expect(focus.startUs).toBeGreaterThanOrEqual(bounds.startUs);
      expect(focus.startUs).toBeLessThanOrEqual(range.startUs);
      expect(focus.endUs).toBeGreaterThanOrEqual(range.endUs);
      expect(focus.endUs).toBeLessThanOrEqual(bounds.endUs);
    }
  });

  it("round trips exact positions over short cuts, negative times and multi-hour charts", () => {
    const random = rng(32);
    for (const width of [1, 2, 17, 123456, 4 * T + 1, 60 * 60 * 12 * T]) {
      const range = { startUs: -T, endUs: -T + width };
      for (let i = 0; i < 200; i++) {
        const time = range.startUs + Math.round(random() * width);
        expect(timeIn(range, positionIn(range, time))).toBe(time);
      }
    }
  });

  it.each([
    ["startUs", -5 * T, -T, 2 * T], ["startUs", 2 * T, 2 * T - 1, 2 * T],
    ["startUs", 4 * T, 2 * T - 1, 2 * T], ["endUs", -T, T, T + 1],
    ["endUs", T, T, T + 1], ["endUs", 5 * T, T, 3 * T + 1],
  ] as const)("clamps %s to a nonempty range at %i µs", (side, time, startUs, endUs) => {
    expect(moveHandle(part, whole, side, time)).toEqual({ startUs, endUs });
  });

  it("seeks beyond B in one click, but preserves B when seeking inside the section", () => {
    expect(moveHandle(part, whole, "startUs", 2 * T - 1, true)).toEqual({ startUs: 2 * T - 1, endUs: 2 * T });
    expect(moveHandle(part, whole, "startUs", 2 * T, true)).toEqual({ startUs: 2 * T, endUs: whole.endUs });
    expect(moveHandle(part, whole, "startUs", whole.endUs, true)).toEqual({ startUs: 3 * T, endUs: whole.endUs });
    const last = chart(tap("last", 2, 1, 3 * T));
    const range = moveHandle(part, whole, "startUs", 3 * T, true);
    expect(compilePlayChart(last, { range }).targets.map((t) => t.noteId)).toEqual(["last"]);
    expect(compilePlayChart(last, { range: moveHandle(part, whole, "endUs", 3 * T) }).targets).toHaveLength(0);
  });

  it("can navigate every head, chord and linked segment without stopping at ticks", () => {
    const source = chart(hold("h", 2, 2, 2 * T), tap("c"), flick("f", "left", -11),
      sky(segment("a", 0, 2 * T), segment("b", 2 * T, 3 * T)));
    const before = structuredClone(source);
    const stops = noteStops(source);
    expect(stops).toEqual([-11, 0, T, 2 * T]);
    for (const now of [-12, -11, -10, 0, T - 1, T, T + 1, 2 * T, 2 * T + 1]) {
      expect(adjacentStop(stops, now, -1)).toBe(stops.filter((n) => n < now).at(-1));
      expect(adjacentStop(stops, now, 1)).toBe(stops.find((n) => n > now));
    }
    expect(adjacentStop([], 0, 1)).toBeUndefined();
    expect(source).toEqual(before);
  });

  it("distinguishes the ends of a one-microsecond cut in the visible readout", () => {
    expect(rangeLabels({ startUs: T, endUs: T + 1 })).toEqual(["00:01.000000", "00:01.000001"]);
    expect(rangeLabels(whole)).toEqual(["−00:01.000", "00:03.000"]);
    expect(rulerLabels({ startUs: 0, endUs: 1 })).toEqual(["00:00.000000", "00:00.000001"]);
  });

  it("keeps gaps between SKY segments, all lanes, the last point and chords in a compact score", () => {
    const source = chart(...Array.from({ length: 6 }, (_, lane) => tap(String(lane), lane, 1, 0)),
      hold("long", 1, 2, 256, 128), hold("overlap", 2, 1, 250, 180),
      sky(segment("a", 128, 256), segment("b", 512, 600)),
      flick("f", "left", 1023), flick("dup", "right", 1023), tap("end", 5, 1, 1024));
    const before = structuredClone(source);
    const map = scoreMap(source, { startUs: 0, endUs: MAP_WIDTH });
    expect(map.sky).toBe("M128 7H257M512 7H601");
    expect(map.flicks).toBe("M1023 2v10");
    expect(map.ground.match(/M0 /g)).toHaveLength(6);
    expect(map.ground).toContain("M128 22H385");
    expect(map.ground).toContain("M128 27H431");
    expect(source).toEqual(before);
  });

  it("merges a dense zoomed-out score and clips sustains at both edges", () => {
    const repeated = hold("wide", 1, 4, 2 * T, 100);
    const source = { ...chart(), notes: Array.from({ length: 30_000 }, () => repeated) };
    expect(scoreMap(source, part).ground).toBe("M0 22H1024M0 27H1024M0 32H1024M0 37H1024");
    expect(scoreMap(chart(), whole)).toEqual({ ground: "", sky: "", flicks: "" });
  });
});
