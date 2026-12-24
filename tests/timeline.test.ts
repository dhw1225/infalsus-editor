import { describe, expect, it } from "vitest";
import { clampTimelineTimeUs } from "../src/components/TimelineScrubber";
import {
  TIMELINE_COLORS,
  timelineFlickColor,
  timelineFlickMarkerShape,
  timelineMarkerAt,
  timelineMetrics,
  timelineObjectBandBounds,
} from "../src/components/timeline/timelineGeometry";
import {
  adjacentTimelineObject,
  createEmptyChart,
  normalizeLoopRange,
  normalizeTimelineView,
  selectWaveformLevel,
  timelineContentBounds,
  timelineObjects,
  timelineSecondTickStepUs,
  timelineTimeAtX,
  timelineXAtTime,
  zoomTimelineView,
} from "../src/core";

describe("timeline scrubber display range", () => {
  it("clamps negative time to the audio start", () => {
    expect(clampTimelineTimeUs(-250_000, 1_000_000)).toBe(0);
  });

  it("clamps time after the audio end", () => {
    expect(clampTimelineTimeUs(1_250_000, 1_000_000)).toBe(1_000_000);
  });

  it("preserves time inside the audio range", () => {
    expect(clampTimelineTimeUs(375_000, 1_000_000)).toBe(375_000);
  });
});

describe("timeline model", () => {
  it("sorts simultaneous authoring objects by stable type order and cycles individually", () => {
    const chart = createEmptyChart("minimal", 120);
    chart.events.push(
      { id: "lane", type: "lane-visibility", timeUs: 1_000_000, lane: 2, enabled: false },
      { id: "tempo", type: "tempo", timeUs: 1_000_000, bpmMicro: 120_000_000, beats: { numerator: 4, denominator: 1 } },
      { id: "scroll", type: "scroll-speed", timeUs: 1_000_000, multiplierMicro: 2_000_000 },
    );
    chart.notes.push(
      { id: "field", type: "field", segments: [{ id: "segment", startUs: 1_000_000, endUs: 2_000_000, start: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } }, end: { center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 } }, leftEasing: "linear", rightEasing: "linear" }] },
      { id: "tap", type: "tap", timeUs: 1_000_000, laneStart: 2, laneSpan: 1 },
      { id: "flick", type: "flick", timeUs: 1_000_000, center: { numerator: 1, denominator: 2 }, width: { numerator: 1, denominator: 4 }, direction: "right" },
    );
    const objects = timelineObjects(chart);
    expect(objects.map((object) => object.id)).toEqual([
      "tempo", "scroll", "lane", "tap", "flick", "field",
    ]);
    expect(objects.find((object) => object.id === "lane")).toMatchObject({ laneStart: 2, laneSpan: 1 });
    expect(objects.find((object) => object.id === "tap")).toMatchObject({ laneStart: 2, laneSpan: 1 });
    expect(objects.find((object) => object.id === "flick")).toMatchObject({
      skyCenter: 0.5,
      skyWidth: 0.25,
      direction: "right",
    });
    expect(objects.find((object) => object.id === "field")?.skySegments).toEqual([expect.objectContaining({
      startUs: 1_000_000,
      endUs: 2_000_000,
      startCenter: 0.5,
      startWidth: 0.25,
    })]);
    expect(adjacentTimelineObject(objects, 0, [], 1)?.id).toBe("tempo");
    expect(adjacentTimelineObject(objects, 0, ["tempo"], 1)?.id).toBe("scroll");
    expect(adjacentTimelineObject(objects, 0, ["tempo"], -1)?.id).toBe("field");
  });

  it("builds useful content bounds and keeps zoom/time conversions stable", () => {
    const empty = createEmptyChart("minimal", 120);
    expect(timelineContentBounds(empty, 0).endUs).toBeGreaterThan(10_000_000);
    empty.notes.push({ id: "early", type: "tap", timeUs: 500_000, laneStart: 1, laneSpan: 1 });
    expect(timelineContentBounds(empty, 1_000_000).endUs).toBeLessThan(3_000_000);

    const chart = createEmptyChart("minimal", 120);
    chart.baseTiming.offsetUs = -500_000;
    chart.notes.push({ id: "hold", type: "hold", timeUs: 8_000_000, durationUs: 4_000_000, laneStart: 2, laneSpan: 1 });
    const bounds = timelineContentBounds(chart, 5_000_000);
    expect(bounds.startUs).toBe(-500_000);
    expect(bounds.endUs).toBeGreaterThan(12_000_000);
    const view = normalizeTimelineView({ startUs: 0, endUs: 10_000_000 }, bounds);
    const x = timelineXAtTime(2_500_000, view, 1_000);
    expect(timelineTimeAtX(x, view, 1_000)).toBe(2_500_000);
    const zoomed = zoomTimelineView(view, 2_500_000, 0.5, bounds);
    expect(zoomed.endUs - zoomed.startUs).toBe(5_000_000);
    expect(timelineXAtTime(2_500_000, zoomed, 1_000)).toBeCloseTo(x);
  });

  it("uses adaptive second ticks, waveform levels, and minimum loop duration", () => {
    expect(timelineSecondTickStepUs({ startUs: 0, endUs: 10_000_000 }, 1_000)).toBe(1_000_000);
    const levels = [{ blockFrames: 256 }, { blockFrames: 512 }, { blockFrames: 1_024 }];
    expect(selectWaveformLevel(levels, 48_000, { startUs: 0, endUs: 10_000_000 }, 1_000)?.blockFrames)
      .toBe(512);
    expect(normalizeLoopRange(
      { startUs: 200_000, endUs: 201_000 },
      { startUs: 0, endUs: 1_000_000 },
    )).toEqual({ startUs: 200_000, endUs: 210_000 });
  });

  it("keeps marker hit geometry independent and prioritizes overlapping sky objects", () => {
    const chart = createEmptyChart("minimal", 120);
    chart.notes.push(
      { id: "ground", type: "tap", timeUs: 1_000_000, laneStart: 2, laneSpan: 1 },
      {
        id: "sky",
        type: "flick",
        timeUs: 1_000_000,
        center: { numerator: 5, denominator: 12 },
        width: { numerator: 1, denominator: 6 },
        direction: "right",
      },
    );
    const objects = timelineObjects(chart);
    const view = { startUs: 0, endUs: 2_000_000 };
    const metrics = timelineMetrics(114, true);
    const groundBounds = timelineObjectBandBounds(objects[0], metrics);
    const x = timelineXAtTime(1_000_000, view, 1_000);
    expect(timelineMarkerAt({
      metrics,
      x,
      y: (groundBounds.top + groundBounds.bottom) / 2,
      detailedMarkers: true,
      visibleObjects: objects,
      view,
      surfaceWidth: 1_000,
    })?.id).toBe("sky");
    expect(timelineMarkerAt({
      metrics,
      x,
      y: (groundBounds.top + groundBounds.bottom) / 2,
      detailedMarkers: false,
      visibleObjects: objects,
      view,
      surfaceWidth: 1_000,
    })).toBeUndefined();
  });

  it.each([86, 96, 114, 220, 474])("keeps edge markers hittable in a %i px timeline with or without a waveform", (height) => {
    const view = { startUs: 0, endUs: 2_000_000 };
    const chart = createEmptyChart("minimal", 120);
    for (const laneStart of [0, 5]) {
      chart.notes.push({ id: `lane-${laneStart}`, type: "tap", timeUs: 500_000, laneStart, laneSpan: 1 });
      chart.notes.push({
        id: `edge-${laneStart}`,
        type: "flick",
        timeUs: 1_000_000,
        center: { numerator: laneStart ? 127 : 1, denominator: 128 },
        width: { numerator: 1, denominator: 64 },
        direction: laneStart ? "right" : "left",
      });
    }
    const visibleObjects = timelineObjects(chart);
    for (const waveform of [false, true]) {
      const metrics = timelineMetrics(height, waveform);
      expect(metrics.groundTop + metrics.laneHeight * 6).toBeCloseTo(height);
      expect(metrics.waveformHeight > 0).toBe(waveform);
      for (const object of visibleObjects) {
        const band = timelineObjectBandBounds(object, metrics);
        expect(band.top).toBeGreaterThanOrEqual(metrics.groundTop);
        expect(band.bottom).toBeLessThanOrEqual(height);
        if (object.kind === "flick") expect(band.bottom - band.top).toBeGreaterThanOrEqual(8);
        expect(timelineMarkerAt({
          metrics,
          x: timelineXAtTime(object.startUs, view, 1_000),
          y: (band.top + band.bottom) / 2,
          detailedMarkers: true,
          visibleObjects,
          view,
          surfaceWidth: 1_000,
        })?.id).toBe(object.id);
      }
    }
  });

  it("maps left/right Flicks to mirrored up/down sweeps within the marker hit radius", () => {
    const left = timelineFlickMarkerShape(100, 50, 7, "left");
    const right = timelineFlickMarkerShape(100, 50, 7, "right");

    expect(left.terminalCenter).toEqual({ x: 100, y: 43 });
    expect(right.terminalCenter).toEqual({ x: 100, y: 57 });
    expect(left.tail).toEqual({ x: 100, y: 57 });
    expect(right.tail).toEqual({ x: 100, y: 43 });
    expect(left.body).toHaveLength(right.body.length);
    for (let index = 0; index < left.body.length; index += 1) {
      expect(left.body[index].x).toBeCloseTo(right.body[index].x);
      expect(left.body[index].y).toBeCloseTo(100 - right.body[index].y);
    }
    for (const point of [...left.body, ...right.body, ...left.core, ...right.core, ...left.terminal, ...right.terminal]) {
      expect(point.x).toBeGreaterThanOrEqual(93);
      expect(point.x).toBeLessThanOrEqual(107);
      expect(point.y).toBeGreaterThanOrEqual(43);
      expect(point.y).toBeLessThanOrEqual(57);
    }
    expect(timelineFlickColor("left")).toBe(TIMELINE_COLORS.flickLeft);
    expect(timelineFlickColor("right")).toBe(TIMELINE_COLORS.flickRight);
  });
});
