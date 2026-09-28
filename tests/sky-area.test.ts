import { describe, expect, it } from "vitest";
import {
  applyEasing,
  canMergeSkyAreas,
  createEmptyChart,
  SKY_AREA_BOUNDARY_TOLERANCE,
  skyAreaJoinable,
  skyAreaJoinSpans,
  skyAreaBoundsAt,
  skyAreaEditPoints,
  skyAreaPointAt,
  skyAreaRenderEndUs,
  skyAreaTimeToleranceUs,
  skyAreaTimesConnected,
  initialSkyAreaSafetyState,
  orderSkyAreasForMerge,
  rational,
  rationalToNumber,
  splitSkyAreaAtSegment,
  skyPointBoundsWithinTrack,
  TimingMap,
  updateSkyAreaSafety,
  type SkyAreaNote,
  type SkyAreaSegment,
} from "../src/core";

const segment: SkyAreaSegment = {
  id: "segment",
  startUs: 0,
  endUs: 1_000_000,
  start: { center: { numerator: 1, denominator: 4 }, width: { numerator: 1, denominator: 5 } },
  end: { center: { numerator: 3, denominator: 4 }, width: { numerator: 2, denominator: 5 } },
  leftEasing: "ease-in",
  rightEasing: "ease-out",
};

function skyPoint(center: [number, number], width: [number, number]) {
  return { center: rational(center[0], center[1]), width: rational(width[0], width[1]) };
}

function skySegment(
  id: string,
  startUs: number,
  endUs: number,
  start: ReturnType<typeof skyPoint>,
  end = start,
): SkyAreaSegment {
  return { id, startUs, endUs, start, end, leftEasing: "linear", rightEasing: "linear" };
}

function skyArea(id: string, segments: SkyAreaSegment[]): SkyAreaNote {
  return { id, type: "field", segments };
}

const lowBpmTiming = new TimingMap(createEmptyChart("minimal", 120));

describe("SkyArea interpolation and safety", () => {
  it("implements all three native easing curves", () => {
    expect(applyEasing("linear", 0.5)).toBeCloseTo(0.5);
    expect(applyEasing("ease-out", 0.5)).toBeCloseTo(Math.SQRT1_2);
    expect(applyEasing("ease-in", 0.5)).toBeCloseTo(1 - Math.SQRT1_2);
  });

  it("interpolates left and right boundaries independently", () => {
    const point = skyAreaPointAt(segment, 500_000);
    const left = 0.15 + 0.4 * (1 - Math.SQRT1_2);
    const right = 0.35 + 0.6 * Math.SQRT1_2;
    expect(rationalToNumber(point.center)).toBeCloseTo((left + right) / 2, 5);
    expect(rationalToNumber(point.width)).toBeCloseTo(right - left, 5);
    expect(skyPointBoundsWithinTrack(point)).toBe(true);
  });

  it("adds the confirmed 0.02 boundary tolerance", () => {
    const strict = skyAreaBoundsAt(segment, 0);
    const tolerant = skyAreaBoundsAt(segment, 0, true);
    expect(strict.left - tolerant.left).toBeCloseTo(SKY_AREA_BOUNDARY_TOLERANCE);
    expect(tolerant.right - strict.right).toBeCloseTo(SKY_AREA_BOUNDARY_TOLERANCE);
  });

  it("keeps overlapping SkyArea join areas seamless and exposes separated spans", () => {
    expect(skyAreaJoinSpans({ left: 0.2, right: 0.5 }, { left: 0.3, right: 0.7 }))
      .toEqual([{ left: 0.2, right: 0.3 }, { left: 0.5, right: 0.7 }]);
    expect(skyAreaJoinSpans({ left: 0.2, right: 0.5 }, { left: 0.2, right: 0.5 }))
      .toEqual([]);
    expect(skyAreaJoinSpans({ left: 0.2, right: 0.4 }, { left: 0.6, right: 0.8 }))
      .toEqual([{ left: 0.2, right: 0.4 }, { left: 0.6, right: 0.8 }]);
  });

  it("breaks after 150 ms continuously outside and enforces a 500 ms miss period", () => {
    const almostBroken = updateSkyAreaSafety(initialSkyAreaSafetyState(), 149_999, false);
    expect(almostBroken.broken).toBe(false);
    expect(almostBroken.remainingSafeUs).toBe(2);

    const broken = updateSkyAreaSafety(almostBroken, 1, false);
    expect(broken.broken).toBe(true);
    expect(broken.remainingForcedMissUs).toBe(500_000);

    const forced = updateSkyAreaSafety(broken, 100_000, true);
    expect(forced.broken).toBe(true);
    expect(forced.remainingForcedMissUs).toBe(400_000);
  });

  it("recovers safety at normal speed while inside", () => {
    const drained = updateSkyAreaSafety(initialSkyAreaSafetyState(), 100_000, false);
    const recovered = updateSkyAreaSafety(drained, 100_000, true);
    expect(recovered.remainingSafeUs).toBe(200_000);
    expect(recovered.broken).toBe(false);
  });
});

describe("SkyArea merge eligibility", () => {
  it("uses inclusive BPM-aware microsecond tolerances and bridges only allowed render gaps", () => {
    const highBpmTiming = new TimingMap(createEmptyChart("minimal", 300));
    expect(skyAreaTimeToleranceUs(lowBpmTiming, 100_000, 102_000)).toBe(2_000);
    expect(skyAreaTimesConnected(100_000, 102_000, lowBpmTiming)).toBe(true);
    expect(skyAreaTimesConnected(100_000, 102_001, lowBpmTiming)).toBe(false);
    expect(skyAreaTimesConnected(100_000, 98_000, lowBpmTiming)).toBe(true);
    expect(skyAreaTimesConnected(100_000, 97_999, lowBpmTiming)).toBe(false);
    expect(skyAreaRenderEndUs(100_000, 102_000, lowBpmTiming)).toBe(102_000);
    expect(skyAreaRenderEndUs(100_000, 102_001, lowBpmTiming)).toBe(100_000);
    expect(skyAreaRenderEndUs(100_000, 98_000, lowBpmTiming)).toBe(100_000);

    expect(skyAreaTimeToleranceUs(highBpmTiming, 100_000, 101_000)).toBe(1_000);
    expect(skyAreaTimesConnected(100_000, 101_000, highBpmTiming)).toBe(true);
    expect(skyAreaTimesConnected(100_000, 101_001, highBpmTiming)).toBe(false);

    const chart = createEmptyChart("minimal", 120);
    chart.events.push({
      id: "fast-tempo",
      type: "tempo",
      timeUs: 100_500,
      bpmMicro: 300_000_000,
      beats: { numerator: 4, denominator: 1 },
    });
    const crossingTiming = new TimingMap(chart);
    expect(skyAreaTimeToleranceUs(crossingTiming, 100_000, 102_000)).toBe(1_000);
    expect(skyAreaTimesConnected(100_000, 101_000, crossingTiming)).toBe(true);
    expect(skyAreaTimesConnected(100_000, 101_001, crossingTiming)).toBe(false);
  });

  it("applies the same tolerance to SkyArea joins for gaps and overlaps", () => {
    const previous = skyArea("previous", [skySegment(
      "previous-segment",
      0,
      100_000,
      skyPoint([1, 2], [1, 5]),
    )]);
    const lowGap = skyArea("low-gap", [skySegment(
      "low-gap-segment",
      102_000,
      202_000,
      skyPoint([1, 2], [1, 5]),
    )]);
    const lowOverlap = skyArea("low-overlap", [skySegment(
      "low-overlap-segment",
      98_000,
      198_000,
      skyPoint([1, 2], [1, 5]),
    )]);
    expect(skyAreaJoinable(previous, lowGap, lowBpmTiming)).toBe(true);
    expect(skyAreaJoinable(previous, lowOverlap, lowBpmTiming)).toBe(true);

    const highBpmTiming = new TimingMap(createEmptyChart("minimal", 300));
    const highGap = skyArea("high-gap", [skySegment(
      "high-gap-segment",
      101_000,
      201_000,
      skyPoint([1, 2], [1, 5]),
    )]);
    const highTooFar = skyArea("high-too-far", [skySegment(
      "high-too-far-segment",
      101_001,
      201_001,
      skyPoint([1, 2], [1, 5]),
    )]);
    expect(skyAreaJoinable(previous, highGap, highBpmTiming)).toBe(true);
    expect(skyAreaJoinable(previous, highTooFar, highBpmTiming)).toBe(false);
  });

  it("accepts exactly contiguous notes with a horizontal overlap", () => {
    const previous = skyArea("previous", [skySegment(
      "previous-segment",
      0,
      100,
      skyPoint([1, 2], [1, 5]),
      skyPoint([1, 2], [1, 5]),
    )]);
    const next = skyArea("next", [skySegment(
      "next-segment",
      100,
      200,
      skyPoint([3, 5], [1, 5]),
      skyPoint([3, 5], [1, 5]),
    )]);

    expect(skyAreaJoinable(previous, next, lowBpmTiming)).toBe(true);
    expect(canMergeSkyAreas([previous, next], lowBpmTiming)).toBe(true);
  });

  it("accepts a single-point horizontal contact at the join", () => {
    const previous = skyArea("previous", [skySegment(
      "previous-segment",
      0,
      100,
      skyPoint([3, 10], [1, 5]),
      skyPoint([3, 10], [1, 5]),
    )]);
    const next = skyArea("next", [skySegment(
      "next-segment",
      100,
      200,
      skyPoint([1, 2], [1, 5]),
      skyPoint([1, 2], [1, 5]),
    )]);

    expect(skyAreaJoinable(previous, next, lowBpmTiming)).toBe(true);
  });

  it("rejects a time gap or overlap", () => {
    const previous = skyArea("previous", [skySegment(
      "previous-segment",
      0,
      100_000,
      skyPoint([1, 2], [1, 5]),
    )]);
    const gap = skyArea("gap", [skySegment(
      "gap-segment",
      102_001,
      200_000,
      skyPoint([1, 2], [1, 5]),
    )]);
    const overlap = skyArea("overlap", [skySegment(
      "overlap-segment",
      97_999,
      200_000,
      skyPoint([1, 2], [1, 5]),
    )]);

    expect(skyAreaJoinable(previous, gap, lowBpmTiming)).toBe(false);
    expect(skyAreaJoinable(previous, overlap, lowBpmTiming)).toBe(false);
  });

  it("rejects completely separated horizontal spans", () => {
    const previous = skyArea("previous", [skySegment(
      "previous-segment",
      0,
      100,
      skyPoint([1, 5], [1, 10]),
    )]);
    const next = skyArea("next", [skySegment(
      "next-segment",
      100,
      200,
      skyPoint([4, 5], [1, 10]),
    )]);

    expect(skyAreaJoinable(previous, next, lowBpmTiming)).toBe(false);
    expect(canMergeSkyAreas([previous, next], lowBpmTiming)).toBe(false);
  });

  it("uses outer segments and is independent of selection order", () => {
    const previous = skyArea("previous", [
      skySegment("previous-first", 0, 50, skyPoint([1, 2], [1, 5])),
      skySegment("previous-last", 50, 100, skyPoint([3, 10], [1, 5])),
    ]);
    const next = skyArea("next", [
      skySegment("next-first", 100, 150, skyPoint([1, 2], [1, 5])),
      skySegment("next-last", 150, 200, skyPoint([3, 5], [1, 5])),
    ]);

    expect(orderSkyAreasForMerge([next, previous]).map((note) => note.id))
      .toEqual(["previous", "next"]);
    expect(canMergeSkyAreas([next, previous], lowBpmTiming)).toBe(true);
  });

  it("splits before the selected segment without changing segment data", () => {
    const source = skyArea("chain", [
      skySegment("first", 0, 100, skyPoint([1, 2], [1, 5])),
      {
        ...skySegment("second", 100, 250, skyPoint([1, 3], [1, 4]), skyPoint([2, 3], [1, 4])),
        leftEasing: "ease-in",
        rightEasing: "ease-out",
      },
      skySegment("third", 250, 400, skyPoint([2, 3], [1, 4])),
    ]);
    source.nativeGroupId = 12;

    const result = splitSkyAreaAtSegment(source, "second", "new-chain");
    expect(result).toBeDefined();
    expect(result?.before).toEqual({
      ...source,
      segments: [source.segments[0]],
    });
    expect(result?.after).toEqual({
      ...source,
      id: "new-chain",
      nativeGroupId: undefined,
      segments: [source.segments[1], source.segments[2]],
    });
    expect(source.segments).toHaveLength(3);
    expect(splitSkyAreaAtSegment(source, "first", "unused")).toBeUndefined();
    expect(splitSkyAreaAtSegment(source, "missing", "unused")).toBeUndefined();
    expect(splitSkyAreaAtSegment({ ...source, segments: [source.segments[0]] }, "first", "unused"))
      .toBeUndefined();
  });
});

describe("SkyArea edit points", () => {
  it("lists every segment endpoint and marks the sides of each join", () => {
    const single = skyArea("single", [skySegment("only", 0, 500_000, skyPoint([1, 2], [1, 4]), skyPoint([3, 4], [1, 5]))]);
    expect(skyAreaEditPoints(single, lowBpmTiming)).toEqual([
      { segmentId: "only", endpoint: "start", timeUs: 0, point: skyPoint([1, 2], [1, 4]), joined: false },
      { segmentId: "only", endpoint: "end", timeUs: 500_000, point: skyPoint([3, 4], [1, 5]), joined: false },
    ]);

    const chain = skyArea("chain", [
      skySegment("first", 0, 400_000, skyPoint([1, 4], [1, 5]), skyPoint([1, 2], [1, 4])),
      // Coincident geometry still yields two independently editable sides.
      skySegment("second", 400_000, 800_000, skyPoint([1, 2], [1, 4]), skyPoint([3, 5], [1, 5])),
      // A step: the next start deliberately differs from the previous end.
      skySegment("third", 800_000, 1_200_000, skyPoint([1, 3], [1, 6]), skyPoint([3, 4], [1, 8])),
    ]);
    expect(skyAreaEditPoints(chain, lowBpmTiming).map(({ segmentId, endpoint, timeUs, point, joined }) => ({
      id: `${segmentId}:${endpoint}`,
      timeUs,
      point,
      joined,
    }))).toEqual([
      { id: "first:start", timeUs: 0, point: skyPoint([1, 4], [1, 5]), joined: false },
      { id: "first:end", timeUs: 400_000, point: skyPoint([1, 2], [1, 4]), joined: true },
      { id: "second:start", timeUs: 400_000, point: skyPoint([1, 2], [1, 4]), joined: true },
      { id: "second:end", timeUs: 800_000, point: skyPoint([3, 5], [1, 5]), joined: true },
      { id: "third:start", timeUs: 800_000, point: skyPoint([1, 3], [1, 6]), joined: true },
      { id: "third:end", timeUs: 1_200_000, point: skyPoint([3, 4], [1, 8]), joined: false },
    ]);
  });

  it("treats only joins inside the BPM connection tolerance as joined", () => {
    const chain = skyArea("chain", [
      skySegment("first", 0, 400_000, skyPoint([1, 2], [1, 4])),
      // 1 ms is inside the 120 BPM tolerance; 10 ms is beyond it.
      skySegment("near", 401_000, 800_000, skyPoint([1, 2], [1, 4])),
      skySegment("gap", 810_000, 1_200_000, skyPoint([1, 2], [1, 4])),
    ]);
    expect(skyAreaEditPoints(chain, lowBpmTiming).map(({ segmentId, endpoint, joined }) => (
      `${segmentId}:${endpoint}${joined ? "+" : ""}`
    ))).toEqual([
      "first:start",
      "first:end+",
      "near:start+",
      "near:end",
      "gap:start",
      "gap:end",
    ]);
  });
});
