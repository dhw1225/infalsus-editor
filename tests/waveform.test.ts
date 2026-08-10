import { describe, expect, it } from "vitest";
import { buildWaveformData } from "../src/audio/waveform";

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
});
