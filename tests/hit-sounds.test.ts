import { describe, expect, it } from "vitest";
import {
  chartHitSoundEvents,
  createEmptyChart,
  HitSoundScheduleCursor,
  hitSoundContextTime,
} from "../src/core";

describe("hit-sound event mapping", () => {
  it("maps resource-backed heads, ticks, and persistent Hold/SkyArea sounds", () => {
    const chart = createEmptyChart("ultimate", 120);
    chart.notes.push(
      { id: "floor", type: "tap", timeUs: 200_000, laneStart: 2, laneSpan: 1 },
      { id: "side", type: "tap", timeUs: 300_000, laneStart: 0, laneSpan: 1 },
      {
        id: "flick",
        type: "flick",
        timeUs: 100_000,
        center: { numerator: 1, denominator: 2 },
        width: { numerator: 1, denominator: 4 },
        direction: "right",
      },
      { id: "hold", type: "hold", timeUs: 0, durationUs: 500_000, laneStart: 1, laneSpan: 1 },
      {
        id: "field",
        type: "field",
        segments: [{
          id: "segment",
          startUs: 0,
          endUs: 500_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          leftEasing: "linear",
          rightEasing: "linear",
        }],
      },
    );

    const events = chartHitSoundEvents(chart);
    const mapped = events.map(({ timeUs, kind, endTimeUs }) => [timeUs, kind, endTimeUs]);
    expect(mapped.sort((left, right) => Number(left[0]) - Number(right[0]) || String(left[1]).localeCompare(String(right[1]))))
      .toEqual([
      [0, "hold", 500_000],
      [0, "sky-area", 500_000],
      [0, "floor", undefined],
      [0, "sky", undefined],
      [100_000, "flick", undefined],
      [250_000, "tick", undefined],
      [250_000, "tick", undefined],
      [200_000, "floor", undefined],
      [300_000, "side", undefined],
      [500_000, "tick", undefined],
      [500_000, "tick", undefined],
    ].sort((left, right) => Number(left[0]) - Number(right[0]) || String(left[1]).localeCompare(String(right[1]))));
    expect(events.filter((event) => event.timeUs === 250_000).map((event) => event.noteId).sort())
      .toEqual(["field", "hold"]);
    expect(events.filter((event) => event.noteId === "field" && event.kind === "sky-area")).toHaveLength(1);
  });

  it("removes exact duplicate samples without merging different notes", () => {
    const chart = createEmptyChart("minimal", 120);
    const duplicate = { id: "same", type: "tap" as const, timeUs: 100, laneStart: 0, laneSpan: 1 };
    chart.notes.push(duplicate, { ...duplicate }, { ...duplicate, id: "other" });
    expect(chartHitSoundEvents(chart).map((event) => event.noteId)).toEqual(["other", "same"]);
  });
});

describe("rolling hit-sound scheduling", () => {
  const events = [0, 100_000, 200_000].map((timeUs) => ({
    id: String(timeUs),
    timeUs,
    kind: "floor" as const,
    noteId: String(timeUs),
  }));

  it("advances windows without replaying and excludes events before a reset position", () => {
    const cursor = new HitSoundScheduleCursor(events);
    cursor.reset(0);
    expect(cursor.takeThrough(120_000).map((event) => event.timeUs)).toEqual([0, 100_000]);
    expect(cursor.takeThrough(180_000)).toEqual([]);
    expect(cursor.takeThrough(250_000).map((event) => event.timeUs)).toEqual([200_000]);

    cursor.reset(150_000);
    expect(cursor.takeThrough(250_000).map((event) => event.timeUs)).toEqual([200_000]);
    cursor.reset(100_000);
    expect(cursor.takeThrough(100_000).map((event) => event.timeUs)).toEqual([100_000]);
  });

  it("queries sorted start windows and active persistent intervals without scanning semantics", () => {
    const cursor = new HitSoundScheduleCursor([
      { id: "late", timeUs: 300_000, kind: "floor", noteId: "late" },
      { id: "long", timeUs: -100_000, endTimeUs: 500_000, kind: "hold", noteId: "long" },
      { id: "short", timeUs: 100_000, endTimeUs: 200_000, kind: "hold", noteId: "short" },
      { id: "middle", timeUs: 150_000, kind: "floor", noteId: "middle" },
    ]);

    expect(cursor.startingBetween(100_000, 150_000).map((event) => event.id))
      .toEqual(["short", "middle"]);
    expect(cursor.activeAt(175_000).map((event) => event.id).sort()).toEqual(["long", "short"]);
    expect(cursor.activeAt(200_000).map((event) => event.id)).toEqual(["long"]);
    expect(cursor.activeAt(500_000)).toEqual([]);
  });

  it("converts chart time to the audio clock without changing sound playback rate", () => {
    expect(hitSoundContextTime(1_500_000, 500_000, 10, 1)).toBe(11);
    expect(hitSoundContextTime(1_500_000, 500_000, 10, 2)).toBe(10.5);
    expect(() => hitSoundContextTime(1, 0, 0, 0)).toThrow();
  });
});
