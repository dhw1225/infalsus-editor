import { describe, expect, it, vi } from "vitest";
import {
  createAudioAnalysisData,
  createAudioAnalysisDataSync,
  createWaveformData,
  createWaveformDataSync,
  decodeAudioFile,
} from "../src/audio/audioDecoder";
import { buildAudioAnalysisData } from "../src/audio/waveform";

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

  it("keeps Worker and synchronous waveform/transient analysis byte-for-byte consistent", async () => {
    const channel = new Array<number>(48_000).fill(0);
    channel[4_800] = 0.5;
    channel[24_000] = -0.8;
    const buffer = fakeBuffer([channel], 48_000);
    const synchronous = createAudioAnalysisDataSync(buffer);

    class AnalysisWorker {
      onmessage?: (event: MessageEvent<ReturnType<typeof buildAudioAnalysisData>>) => void;
      onerror?: () => void;

      postMessage(message: { channels: Float32Array[]; sampleRate: number }): void {
        queueMicrotask(() => this.onmessage?.({
          data: buildAudioAnalysisData(message.channels, message.sampleRate),
        } as MessageEvent<ReturnType<typeof buildAudioAnalysisData>>));
      }

      terminate(): void {}
    }

    vi.stubGlobal("Worker", AnalysisWorker);
    const worker = await createAudioAnalysisData(buffer);
    expect(worker.waveform).toEqual(synchronous.waveform);
    expect(worker.transientTimesUs).toEqual(synchronous.transientTimesUs);
    vi.unstubAllGlobals();
  });

  it.each(["constructor", "postMessage"] as const)(
    "falls back synchronously when the Worker %s throws",
    async (failurePoint) => {
      const buffer = fakeBuffer([[0, 0.5, -1, 0]], 4);
      const synchronous = createAudioAnalysisDataSync(buffer);
      const terminate = vi.fn();

      class FailingWorker {
        onmessage?: (event: MessageEvent<ReturnType<typeof buildAudioAnalysisData>>) => void;
        onerror?: () => void;
        onmessageerror?: () => void;

        constructor() {
          if (failurePoint === "constructor") throw new Error("Worker unavailable");
        }

        postMessage(): void {
          throw new Error("Transfer failed");
        }

        terminate = terminate;
      }

      vi.stubGlobal("Worker", FailingWorker);
      await expect(createAudioAnalysisData(buffer)).resolves.toEqual(synchronous);
      expect(terminate).toHaveBeenCalledTimes(failurePoint === "constructor" ? 0 : 1);
      vi.unstubAllGlobals();
    },
  );

  it("falls back once and terminates on an asynchronous Worker error", async () => {
    const buffer = fakeBuffer([[0, 0.5, -1, 0]], 4);
    const synchronous = createAudioAnalysisDataSync(buffer);
    const terminate = vi.fn();

    class ErrorWorker {
      onmessage?: (event: MessageEvent<ReturnType<typeof buildAudioAnalysisData>>) => void;
      onerror?: () => void;
      onmessageerror?: () => void;

      postMessage(): void {
        queueMicrotask(() => {
          this.onerror?.();
          this.onmessageerror?.();
        });
      }

      terminate = terminate;
    }

    vi.stubGlobal("Worker", ErrorWorker);
    await expect(createAudioAnalysisData(buffer)).resolves.toEqual(synchronous);
    expect(terminate).toHaveBeenCalledOnce();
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
