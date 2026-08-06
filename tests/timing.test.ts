import { describe, expect, it } from "vitest";
import { createEmptyChart, TimingMap } from "../src/core";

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

  it("marks bar boundaries using the active meter", () => {
    const timing = new TimingMap(createEmptyChart("minimal", 120));
    const lines = timing.gridLines(0, 2_100_000, 2);

    expect(lines.find((line) => line.beat === 0)?.major).toBe(true);
    expect(lines.find((line) => line.beat === 1)?.major).toBe(false);
    expect(lines.find((line) => line.beat === 4)?.major).toBe(true);
  });
});
