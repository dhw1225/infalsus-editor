import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  noteSamples,
  tickIntervalUs,
  TimingMap,
  type HoldNote,
  type SkyAreaGroup,
} from "../src/core";

describe("native sampling preview", () => {
  it("preserves the discontinuity at the 249.99 BPM threshold", () => {
    expect(tickIntervalUs(249_980_000)).toBe(120_010);
    expect(tickIntervalUs(249_990_000)).toBe(240_010);
  });

  it("adds a Hold head and only adds the exact tail at a 2 ms remainder", () => {
    const chart = createEmptyChart("forbidden", 249.99);
    const base: HoldNote = {
      id: "hold",
      type: "hold",
      timeUs: 100_000,
      durationUs: 242_000,
      laneStart: 2,
      laneSpan: 1,
    };

    expect(noteSamples(base, chart).map((sample) => sample.kind)).toEqual(["head", "tick"]);
    expect(noteSamples({ ...base, durationUs: 242_010 }, chart).map((sample) => sample.kind))
      .toEqual(["head", "tick", "tail"]);
  });

  it("starts Field sampling after the first interval and deduplicates segment joins", () => {
    const chart = createEmptyChart("forbidden", 120);
    const field: SkyAreaGroup = {
      id: "field",
      type: "field",
      segments: [
        {
          id: "a",
          startUs: 0,
          endUs: 500_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          centerEasing: "linear",
          widthEasing: "linear",
        },
        {
          id: "b",
          startUs: 500_000,
          endUs: 1_000_000,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          centerEasing: "linear",
          widthEasing: "linear",
        },
      ],
    };

    expect(noteSamples(field, chart).map((sample) => sample.timeUs)).toEqual([250_000, 500_000, 750_000, 1_000_000]);
  });

  it("uses the BPM active at the note start across a later tempo event", () => {
    const chart = createEmptyChart("forbidden", 120);
    chart.events.push({
      id: "later-tempo",
      type: "tempo",
      timeUs: 300_000,
      bpmMicro: 240_000_000,
      meterNumerator: 4,
      meterDenominator: 4,
      phaseMode: "continue",
    });
    const note: HoldNote = {
      id: "cross-tempo",
      type: "hold",
      timeUs: 0,
      durationUs: 750_000,
      laneStart: 1,
      laneSpan: 1,
    };

    expect(new TimingMap(chart).bpmMicroAt(400_000)).toBe(240_000_000);
    expect(noteSamples(note, chart).map((sample) => sample.timeUs)).toEqual([0, 250_000, 500_000, 750_000]);
  });
});
