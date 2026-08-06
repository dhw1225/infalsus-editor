import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  formatBeatCount,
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
      meterNumerator: 3,
      meterDenominator: 4,
      phaseMode: "continue",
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
      meterNumerator: 4,
      meterDenominator: 4,
      phaseMode: "continue",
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
    expect(() => parseBeatCount("1/0")).toThrow(/positive fraction/);
  });
});
