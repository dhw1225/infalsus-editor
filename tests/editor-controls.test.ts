import { describe, expect, it } from "vitest";
import {
  disabledLaneIntervals,
  controlEventEmphasized,
  controlEventVisible,
  createEmptyChart,
  laneVisibleAt,
  normalizePlaybackRate,
  objectIdsInTimeRange,
  parsePlaybackRateInput,
  selectionHorizontalMode,
  snapSubdivisionLabel,
  TapTempoEstimator,
  tempoSourceAt,
  type ControlEvent,
  type NoteV1,
} from "../src/core";

describe("editor control normalization", () => {
  it("rounds ordinary decimal playback rates in base 10 and enforces the final range", () => {
    expect(parsePlaybackRateInput("0.009")).toBe(0.01);
    expect(parsePlaybackRateInput("1")).toBe(1);
    expect(parsePlaybackRateInput("1.234")).toBe(1.23);
    expect(parsePlaybackRateInput("1.235")).toBe(1.24);
    expect(parsePlaybackRateInput("9.994")).toBe(9.99);
    for (const invalid of ["", "0", "-1", "+1", ".5", "1.", "1e0", "9.995", "10", "rate"]) {
      expect(parsePlaybackRateInput(invalid)).toBeUndefined();
    }
  });

  it("defensively normalizes numeric callers and names snap values as note subdivisions", () => {
    expect(normalizePlaybackRate(1.236)).toBe(1.24);
    expect(normalizePlaybackRate(0)).toBeUndefined();
    expect(normalizePlaybackRate(10)).toBeUndefined();
    expect(normalizePlaybackRate(Number.NaN)).toBeUndefined();
    expect(snapSubdivisionLabel(1)).toBe("4分音");
    expect(snapSubdivisionLabel(2)).toBe("8分音");
    expect(snapSubdivisionLabel(4)).toBe("16分音");
  });

  it("allows lane events to share only the ground horizontal domain", () => {
    const tap: NoteV1 = { id: "tap", type: "tap", timeUs: 0, laneStart: 1, laneSpan: 1 };
    const flick: NoteV1 = {
      id: "flick",
      type: "flick",
      timeUs: 0,
      center: { numerator: 1, denominator: 2 },
      width: { numerator: 1, denominator: 4 },
      direction: "left",
    };
    const lane: ControlEvent = { id: "lane", type: "lane-visibility", timeUs: 0, lane: 2, enabled: false };
    const tempo: ControlEvent = {
      id: "tempo",
      type: "tempo",
      timeUs: 0,
      bpmMicro: 120_000_000,
      beats: { numerator: 4, denominator: 1 },
    };
    expect(selectionHorizontalMode([tap], [lane])).toBe("ground");
    expect(selectionHorizontalMode([], [lane])).toBe("ground");
    expect(selectionHorizontalMode([flick], [])).toBe("sky");
    expect(selectionHorizontalMode([tap, flick], [])).toBe("none");
    expect(selectionHorizontalMode([tap], [tempo])).toBe("none");
  });

  it("selects complete-chart objects by inclusive authoring start time", () => {
    const notes: NoteV1[] = [
      { id: "tap", type: "tap", timeUs: 100, laneStart: 1, laneSpan: 1 },
      { id: "hold", type: "hold", timeUs: 200, durationUs: 1_000, laneStart: 2, laneSpan: 1 },
      {
        id: "flick",
        type: "flick",
        timeUs: 300,
        center: { numerator: 1, denominator: 2 },
        width: { numerator: 1, denominator: 4 },
        direction: "left",
      },
      {
        id: "field",
        type: "field",
        segments: [{
          id: "skyArea-segment",
          startUs: 400,
          endUs: 1_400,
          start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } },
          leftEasing: "linear",
          rightEasing: "linear",
        }],
      },
      { id: "outside", type: "tap", timeUs: 401, laneStart: 3, laneSpan: 1 },
    ];
    const events: ControlEvent[] = [
      { id: "tempo", type: "tempo", timeUs: 100, bpmMicro: 120_000_000, beats: { numerator: 4, denominator: 1 } },
      { id: "scroll", type: "scroll-speed", timeUs: 400, multiplierMicro: 1_000_000 },
      { id: "outside-event", type: "lane-visibility", timeUs: 401, lane: 2, enabled: false },
    ];

    expect(objectIdsInTimeRange(notes, events, 400, 100)).toEqual([
      "tap",
      "hold",
      "flick",
      "field",
      "tempo",
      "scroll",
    ]);
  });
});

describe("manual timing workflow helpers", () => {
  it("estimates Tap Tempo from a rolling median and resets after inactivity", () => {
    const tap = new TapTempoEstimator();
    expect(tap.tap(0)).toBeUndefined();
    expect(tap.tap(500)).toBe(120);
    expect(tap.tap(1_000)).toBe(120);
    expect(tap.tap(1_700)).toBe(120);
    for (const time of [2_200, 2_700, 3_200, 3_700, 4_200, 4_700, 5_200]) tap.tap(time);
    expect(tap.intervalCount()).toBe(8);
    expect(tap.estimate()).toBe(120);
    expect(tap.tap(7_500)).toBeUndefined();
    expect(tap.intervalCount()).toBe(0);
  });

  it("resolves the last effective tempo source and applies event focus", () => {
    const chart = createEmptyChart("minimal", 120, "");
    chart.events.push(
      { id: "tempo-a", type: "tempo", timeUs: 100, bpmMicro: 140_000_000, beats: { numerator: 4, denominator: 1 } },
      { id: "tempo-b", type: "tempo", timeUs: 100, bpmMicro: 150_000_000, beats: { numerator: 3, denominator: 1 } },
    );
    expect(tempoSourceAt(chart, 99).kind).toBe("base");
    expect(tempoSourceAt(chart, 100).event?.id).toBe("tempo-b");
    expect(controlEventVisible(chart.events[0], "tempo")).toBe(true);
    expect(controlEventVisible({ id: "s", type: "scroll-speed", timeUs: 0, multiplierMicro: 1_000_000 }, "tempo")).toBe(false);
    expect(controlEventVisible({ id: "l", type: "lane-visibility", timeUs: 0, lane: 0, enabled: true }, "hidden")).toBe(true);
    expect(controlEventEmphasized(chart.events[0], "tempo")).toBe(true);
  });
});

describe("lane visibility intervals", () => {
  const events: ControlEvent[] = [
    { id: "off", type: "lane-visibility", timeUs: 100, lane: 2, enabled: false },
    { id: "same-on", type: "lane-visibility", timeUs: 200, lane: 2, enabled: true },
    { id: "same-off", type: "lane-visibility", timeUs: 200, lane: 2, enabled: false },
    { id: "on", type: "lane-visibility", timeUs: 400, lane: 2, enabled: true },
    { id: "other", type: "lane-visibility", timeUs: 0, lane: 5, enabled: false },
  ];

  it("defaults lanes to visible and lets the last same-time event win", () => {
    expect(laneVisibleAt(events, 2, 99)).toBe(true);
    expect(laneVisibleAt(events, 2, 100)).toBe(false);
    expect(laneVisibleAt(events, 2, 200)).toBe(false);
    expect(laneVisibleAt(events, 2, 400)).toBe(true);
  });

  it("clips OFF ranges to the requested viewport", () => {
    expect(disabledLaneIntervals(events, 150, 350)).toEqual([
      { lane: 2, startUs: 150, endUs: 350 },
      { lane: 5, startUs: 150, endUs: 350 },
    ]);
  });
});
