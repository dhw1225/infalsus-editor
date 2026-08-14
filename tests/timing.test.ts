import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  formatBeatCount,
  formatBeatDuration,
  formatBeatPosition,
  formatMilliseconds,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  parseBeatCount,
  TimingMap,
} from "../src/core";

describe("TimingMap", () => {
  it("integrates tempo changes in both directions", () => {
    const chart = createEmptyChart("forbidden", 120);
    chart.events.push({
      id: "tempo-1",
      type: "tempo",
      timeUs: 1_000_000,
      bpmMicro: 60_000_000,
      beats: { numerator: 3, denominator: 1 },
    });
    const timing = new TimingMap(chart);

    expect(timing.beatAt(500_000)).toBeCloseTo(1);
    expect(timing.beatAt(2_000_000)).toBeCloseTo(3);
    expect(timing.timeAtBeat(3)).toBe(2_000_000);
    expect(timing.beatAt(-500_000)).toBeCloseTo(-1);
  });

  it("snaps positive and negative chart times without moving existing data", () => {
    const timing = new TimingMap(createEmptyChart("minimal", 120));

    expect(timing.snapTimeUs(620_000, 2)).toBe(500_000);
    expect(timing.snapTimeUs(-260_000, 2)).toBe(-250_000);
    expect(() => timing.snapTimeUs(0, 0)).toThrow(/positive integer/);
  });

  it("moves repeatedly to the previous subdivision across rounded and negative times", () => {
    const timing = new TimingMap(createEmptyChart("minimal", 170));
    const start = timing.timeAtBeat(1);
    const first = timing.adjacentGridTimeUs(start, 4, -1);
    const second = timing.adjacentGridTimeUs(first, 4, -1);
    const third = timing.adjacentGridTimeUs(second, 4, -1);
    expect(first).toBeLessThan(start);
    expect(second).toBeLessThan(first);
    expect(third).toBeLessThan(second);
    const belowZero = timing.adjacentGridTimeUs(0, 4, -1);
    expect(timing.adjacentGridTimeUs(belowZero, 4, -1)).toBeLessThan(belowZero);
  });

  it("moves off-grid times to the nearest directional subdivision", () => {
    const chart = createEmptyChart("minimal", 120);
    const timing = new TimingMap(chart);

    expect(timing.adjacentGridTimeUs(503_000, 4, 1)).toBe(625_000);
    expect(timing.adjacentGridTimeUs(503_000, 4, -1)).toBe(500_000);
    expect(timing.adjacentGridTimeUs(500_000, 4, 1)).toBe(625_000);
    expect(timing.adjacentGridTimeUs(500_000, 4, -1)).toBe(375_000);

    chart.baseTiming.offsetUs = 1_000;
    const shiftedTiming = new TimingMap(chart);
    expect(shiftedTiming.adjacentGridTimeUs(500_000, 4, 1)).toBe(501_000);
    expect(shiftedTiming.adjacentGridTimeUs(500_000, 4, -1)).toBe(376_000);
  });

  it("marks bar boundaries using the active meter", () => {
    const timing = new TimingMap(createEmptyChart("minimal", 120));
    const lines = timing.gridLines(0, 2_100_000, 2);

    expect(lines.find((line) => line.beat === 0)?.major).toBe(true);
    expect(lines.find((line) => line.beat === 1)?.major).toBe(false);
    expect(lines.find((line) => line.beat === 4)?.major).toBe(true);
  });

  it("converts positive beat durations across tempo changes", () => {
    const chart = createEmptyChart("ultimate", 120);
    chart.events.push({
      id: "slow",
      type: "tempo",
      timeUs: 1_000_000,
      bpmMicro: 60_000_000,
      beats: { numerator: 4, denominator: 1 },
    });
    const timing = new TimingMap(chart);

    expect(timing.durationUsForBeats(0, 1)).toBe(500_000);
    expect(timing.durationUsForBeats(750_000, 1)).toBe(750_000);
    expect(timing.beatsBetween(750_000, 1_500_000)).toBeCloseTo(1, 6);
    expect(timing.durationUsForBeats(1_000_000, 0.25)).toBe(250_000);
    expect(() => timing.durationUsForBeats(0, 0)).toThrow(/positive/);
  });

  it("parses fractional beat input and hides floating-point tails", () => {
    expect(parseBeatCount("11/4")).toEqual({ numerator: 11, denominator: 4 });
    expect(parseBeatCount("0.2500001")).toEqual({ numerator: 2_500_001, denominator: 10_000_000 });
    expect(formatBeatCount(2.749_999)).toBe("11/4");
    expect(formatBeatCount(0.250_000_1)).toBe("1/4");
    expect(formatBeatCount(0.999_25)).toBe("1");
    expect(formatBeatCount(0.998)).toBe("0.998");
    expect(() => parseBeatCount("1/0")).toThrow(/positive fraction/);
  });

  it("snaps time-derived beat displays by millisecond distance", () => {
    const timing105 = new TimingMap(createEmptyChart("minimal", 105));

    expect(formatBeatDuration(timing105, 0, 570_000)).toBe("1");
    expect(formatBeatPosition(timing105, 570_000)).toBe("1");

    const timing60 = new TimingMap(createEmptyChart("minimal", 60));
    expect(formatBeatDuration(timing60, 0, 998_000)).toBe("1");
    expect(formatBeatDuration(timing60, 0, 997_999)).toBe("0.997999");
    expect(formatBeatDuration(timing60, 0, 997_396)).toBe("0.997396");
    expect(formatBeatPosition(timing60, 998_000)).toBe("1");
    expect(formatBeatPosition(timing60, 997_999)).toBe("0.998");
    expect(formatBeatPosition(timing60, 625_000)).toBe("5/8");
    expect(formatBeatPosition(timing60, 333_333)).toBe("1/3");
    expect(formatBeatPosition(timing60, -1_000_000)).toBe("-1");
  });

  it("uses a 1 ms snap window for BPM at or above 300", () => {
    const normal = new TimingMap(createEmptyChart("minimal", 299.999));
    const high = new TimingMap(createEmptyChart("minimal", 300));

    expect(normal.beatSnapToleranceUs(0)).toBe(2_000);
    expect(high.beatSnapToleranceUs(0)).toBe(1_000);
    expect(formatBeatDuration(high, 0, 200_500)).toBe("1");
  });

  it("uses the highest BPM across a duration when choosing the snap window", () => {
    const chart = createEmptyChart("minimal", 105);
    chart.events.push({
      id: "fast-tempo",
      type: "tempo",
      timeUs: 500_000,
      bpmMicro: 300_000_000,
      beats: { numerator: 4, denominator: 1 },
    });
    const timing = new TimingMap(chart);
    const oneBeatDurationUs = timing.durationUsForBeats(0, 1);

    expect(timing.beatSnapToleranceUs(0, oneBeatDurationUs)).toBe(1_000);
    expect(formatBeatDuration(timing, 0, oneBeatDurationUs - 500)).toBe("1");
  });

  it("rounds user-facing time to integer milliseconds without changing the microsecond model", () => {
    expect(microsecondsToMilliseconds(571_499)).toBe(571);
    expect(microsecondsToMilliseconds(571_500)).toBe(572);
    expect(microsecondsToMilliseconds(-1_250)).toBe(-1);
    expect(microsecondsToMilliseconds(Number.NaN)).toBe(0);
    expect(millisecondsToMicroseconds(571)).toBe(571_000);
    expect(millisecondsToMicroseconds(-1)).toBe(-1_000);
    expect(millisecondsToMicroseconds(Number.MAX_SAFE_INTEGER)).toBeNaN();
    expect(formatMilliseconds(571_499)).toBe("571 ms");
  });
});
