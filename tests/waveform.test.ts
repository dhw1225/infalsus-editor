import { describe, expect, it } from "vitest";
import {
  adjacentTransientIndex,
  buildWaveformData,
  detectTransientTimesUs,
} from "../src/audio/waveform";

describe("waveform pyramid", () => {
  it("builds a 256-frame peak base and pairwise maximum levels", () => {
    const left = new Float32Array(600);
    const right = new Float32Array(600);
    left[10] = -0.25;
    right[300] = 0.75;
    left[599] = 0.5;
    const waveform = buildWaveformData([left, right], 48_000);
    expect(waveform.sampleRate).toBe(48_000);
    expect(waveform.sampleCount).toBe(600);
    expect(Array.from(waveform.levels[0].peaks)).toEqual([0.25, 0.75, 0.5]);
    expect(Array.from(waveform.levels[1].peaks)).toEqual([0.75, 0.5]);
    expect(Array.from(waveform.levels[2].peaks)).toEqual([0.75]);
  });

  it("returns an empty value for missing audio samples", () => {
    expect(buildWaveformData([], 48_000).levels).toEqual([]);
  });

  it("detects fixed-threshold pulse anchors without flooding steady audio", () => {
    const channel = new Float32Array(24_000);
    channel[4_800] = 0.05;
    channel[14_400] = -0.08;
    expect(Array.from(detectTransientTimesUs([channel], 48_000))).toEqual([100_000, 300_000]);

    const steady = Float32Array.from({ length: 24_000 }, (_, index) => (
      Math.sin(2 * Math.PI * 440 * index / 48_000) * 0.2
    ));
    expect(detectTransientTimesUs([steady], 48_000).length).toBeLessThanOrEqual(1);
    expect(detectTransientTimesUs([new Float32Array(4_800)], 48_000)).toHaveLength(0);
  });

  it("keeps a weak onset above the fixed -60 dB energy floor", () => {
    const channel = new Float32Array(12_000);
    channel.fill(0.0025, 4_800, 5_056);
    expect(Array.from(detectTransientTimesUs([channel], 48_000))).toEqual([100_000]);
  });

  it("suppresses nearby candidates and navigates strict boundaries", () => {
    const channel = new Float32Array(12_000);
    channel[4_800] = 0.08;
    channel[6_720] = 0.2;
    expect(detectTransientTimesUs([channel], 48_000)).toHaveLength(1);

    const anchors = Float64Array.from([100_000, 200_000, 300_000]);
    expect(adjacentTransientIndex(anchors, 0, 1)).toBe(0);
    expect(adjacentTransientIndex(anchors, 100_000, -1)).toBeUndefined();
    expect(adjacentTransientIndex(anchors, 100_000, 1)).toBe(1);
    expect(adjacentTransientIndex(anchors, 250_000, -1)).toBe(1);
    expect(adjacentTransientIndex(anchors, 300_000, 1)).toBeUndefined();
  });
});
