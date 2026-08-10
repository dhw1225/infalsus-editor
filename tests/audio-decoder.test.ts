import { describe, expect, it, vi } from "vitest";
import {
  createWaveformData,
  createWaveformDataSync,
  decodeAudioFile,
} from "../src/audio/audioDecoder";

function fakeBuffer(channels: number[][], sampleRate = 4): AudioBuffer {
  return {
    duration: channels[0].length / sampleRate,
    numberOfChannels: channels.length,
    sampleRate,
    getChannelData: (index: number) => Float32Array.from(channels[index]),
  } as AudioBuffer;
}

describe("audio decoding and waveform generation", () => {
  it("builds the same synchronous waveform used by the Worker fallback", async () => {
    const buffer = fakeBuffer([[0, -0.25, 0.5, -1], [0.75, 0, 0, 0]], 4);
    const synchronous = createWaveformDataSync(buffer);
    vi.stubGlobal("Worker", undefined);
    await expect(createWaveformData(buffer)).resolves.toEqual(synchronous);
    expect(synchronous.sampleCount).toBe(4);
    expect([...synchronous.levels[0].peaks]).toEqual([1]);
    vi.unstubAllGlobals();
  });

  it("decodes one file and reports integer microseconds without hiding failures", async () => {
    const buffer = fakeBuffer([[0, 1, 0, -1]], 4);
    const context = {
      decodeAudioData: vi.fn(async () => buffer),
    } as unknown as AudioContext;
    const file = {
      name: "pulse.wav",
      arrayBuffer: vi.fn(async () => new ArrayBuffer(16)),
    } as unknown as File;
    vi.stubGlobal("Worker", undefined);
    await expect(decodeAudioFile(context, file)).resolves.toMatchObject({
      name: "pulse.wav",
      buffer,
      durationUs: 1_000_000,
    });
    expect(context.decodeAudioData).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();

    const failingContext = {
      decodeAudioData: vi.fn(async () => { throw new Error("decode failed"); }),
    } as unknown as AudioContext;
    await expect(decodeAudioFile(failingContext, file)).rejects.toThrow("decode failed");
  });
});
