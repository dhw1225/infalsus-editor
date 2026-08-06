import { describe, expect, it } from "vitest";
import { clampTimelineTimeUs } from "../src/components/TimelineScrubber";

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
