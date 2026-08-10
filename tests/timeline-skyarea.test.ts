import { describe, expect, it } from "vitest";
import {
  createEmptyChart,
  rationalFromFloat,
  timelineObjects,
  timelineSkySegmentBoundsAt,
  type TimelineSkySegmentPreview,
} from "../src/core";

function preview(overrides: Partial<TimelineSkySegmentPreview> = {}): TimelineSkySegmentPreview {
  return {
    startUs: 0,
    endUs: 1_000_000,
    startCenter: 0.25,
    startWidth: 0.2,
    endCenter: 0.75,
    endWidth: 0.2,
    leftEasing: "linear",
    rightEasing: "linear",
    ...overrides,
  };
}

describe("timeline SkyArea geometry", () => {
  it("samples the left and right curves with their independent easing", () => {
    const segment = preview({ leftEasing: "ease-in", rightEasing: "ease-out" });

    expect(timelineSkySegmentBoundsAt(segment, 0)).toEqual({ left: 0.15, right: 0.35 });
    const end = timelineSkySegmentBoundsAt(segment, 1);
    expect(end.left).toBeCloseTo(0.65);
    expect(end.right).toBeCloseTo(0.85);

    const middle = timelineSkySegmentBoundsAt(segment, 0.5);
    expect(middle.left).toBeCloseTo(0.15 + 0.5 * (1 - Math.cos(Math.PI / 4)));
    expect(middle.right).toBeCloseTo(0.35 + 0.5 * Math.sin(Math.PI / 4));
  });

  it("keeps a linear SkyArea straight at intermediate samples", () => {
    expect(timelineSkySegmentBoundsAt(preview(), 0.5)).toEqual({ left: 0.4, right: 0.6 });
  });

  it("preserves segmented discontinuities and overlapping SkyArea groups", () => {
    const chart = createEmptyChart("forbidden", 120);
    chart.notes.push(
      {
        id: "segmented",
        type: "field",
        segments: [
          {
            id: "seg-a",
            startUs: 400_000,
            endUs: 1_100_000,
            start: { center: rationalFromFloat(0.3), width: rationalFromFloat(0.2) },
            end: { center: rationalFromFloat(0.7), width: rationalFromFloat(0.2) },
            leftEasing: "linear",
            rightEasing: "ease-out",
          },
          {
            id: "seg-b",
            startUs: 1_100_000,
            endUs: 1_800_000,
            start: { center: rationalFromFloat(0.3), width: rationalFromFloat(0.16) },
            end: { center: rationalFromFloat(0.8), width: rationalFromFloat(0.24) },
            leftEasing: "ease-in",
            rightEasing: "linear",
          },
        ],
      },
      {
        id: "overlap",
        type: "field",
        segments: [{
          id: "overlap-a",
          startUs: 700_000,
          endUs: 1_600_000,
          start: { center: rationalFromFloat(0.5), width: rationalFromFloat(0.4) },
          end: { center: rationalFromFloat(0.5), width: rationalFromFloat(0.4) },
          leftEasing: "linear",
          rightEasing: "linear",
        }],
      },
      { id: "ground-underneath", type: "hold", timeUs: 650_000, durationUs: 1_000_000, laneStart: 2, laneSpan: 2 },
    );

    const objects = timelineObjects(chart);
    expect(objects.filter((object) => object.kind === "sky-area")).toHaveLength(2);
    expect(objects.find((object) => object.id === "segmented")?.skySegments).toHaveLength(2);
    expect(objects.find((object) => object.id === "segmented")?.skySegments?.[1]).toMatchObject({
      startUs: 1_100_000,
      startCenter: 0.3,
      startWidth: 0.16,
      leftEasing: "ease-in",
    });
    expect(objects.find((object) => object.id === "ground-underneath")).toMatchObject({
      laneStart: 2,
      laneSpan: 2,
    });
  });
});
