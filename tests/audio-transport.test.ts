import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioTransport } from "../src/audio/AudioTransport";
import type { HitSoundEvent } from "../src/core";

class FakeAudioParam {
  constructor(public value = 0) {}

  setValueAtTime(value: number): void {
    this.value = value;
  }
}

class FakeNode {
  connections: FakeNode[] = [];

  connect(target?: FakeNode): this {
    if (target) this.connections.push(target);
    return this;
  }

  disconnect(): void {}
}

class FakeBuffer {
  duration: number;

  constructor(
    public length: number,
    public sampleRate: number,
  ) {
    this.duration = length / sampleRate;
  }

  copyToChannel(): void {}

  getChannelData(): Float32Array {
    return new Float32Array(this.length);
  }
}

class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  playbackRate = new FakeAudioParam(1);
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  onended: (() => void) | null = null;
  starts: Array<{ when: number; offset?: number }> = [];
  stops: number[] = [];
  stopped = false;

  start(when = 0, offset?: number): void {
    this.starts.push({ when, offset });
  }

  stop(when?: number): void {
    this.stopped = true;
    if (when !== undefined) this.stops.push(when);
  }
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  currentTime = 0;
  sampleRate = 48_000;
  destination = new FakeNode();
  sources: FakeSource[] = [];
  gains: Array<FakeNode & { gain: FakeAudioParam }> = [];

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  async resume(): Promise<void> {}

  async decodeAudioData(): Promise<FakeBuffer> {
    return new FakeBuffer(48_000, 48_000);
  }

  createGain(): FakeNode & { gain: FakeAudioParam } {
    const gain = Object.assign(new FakeNode(), { gain: new FakeAudioParam() });
    this.gains.push(gain);
    return gain;
  }

  createDynamicsCompressor(): FakeNode & {
    threshold: FakeAudioParam;
    knee: FakeAudioParam;
    ratio: FakeAudioParam;
    attack: FakeAudioParam;
    release: FakeAudioParam;
  } {
    return Object.assign(new FakeNode(), {
      threshold: new FakeAudioParam(),
      knee: new FakeAudioParam(),
      ratio: new FakeAudioParam(),
      attack: new FakeAudioParam(),
      release: new FakeAudioParam(),
    });
  }

  createBuffer(_channels: number, length: number, sampleRate: number): FakeBuffer {
    return new FakeBuffer(length, sampleRate);
  }

  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
}

const events: HitSoundEvent[] = [0, 100_000, 200_000].map((timeUs) => ({
  id: String(timeUs),
  timeUs,
  kind: "floor",
  noteId: String(timeUs),
}));

function createTransport(): AudioTransport {
  return new AudioTransport({
    hitSoundBufferLoader: async (context, _kind) => (
      context.createBuffer(1, 4_800, context.sampleRate)
    ),
  });
}

function instrumentedLoopEvents(
  count: number,
  counter: { reads: number },
): HitSoundEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const timeUs = index === 0 ? 150_000 : 1_000_000 + index * 250_000;
    const endTimeUs = index % 1_000 === 0 ? timeUs + 10_000 : undefined;
    const event = {
      id: `stress-${index}`,
      kind: "floor" as const,
      noteId: `stress-${index}`,
    } as HitSoundEvent;
    Object.defineProperties(event, {
      timeUs: {
        enumerable: true,
        get: () => {
          counter.reads += 1;
          return timeUs;
        },
      },
      endTimeUs: {
        enumerable: true,
        get: () => {
          counter.reads += 1;
          return endTimeUs;
        },
      },
    });
    return event;
  });
}

describe("AudioTransport hit-sound scheduling", () => {
  beforeEach(() => {
    FakeAudioContext.instances = [];
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rolls the lookahead window without duplicates and cancels on pause", async () => {
    const transport = createTransport();
    const scheduled: string[] = [];
    transport.onHitSoundScheduled((event) => scheduled.push(event.id));
    transport.setHitSoundEvents(events);
    await transport.play(0);
    expect(scheduled).toEqual(["0", "100000"]);

    const context = FakeAudioContext.instances[0];
    context.currentTime = 0.1;
    vi.advanceTimersByTime(25);
    expect(scheduled).toEqual(["0", "100000", "200000"]);
    vi.advanceTimersByTime(100);
    expect(scheduled).toHaveLength(3);

    transport.pause();
    expect(context.sources.every((source) => source.stopped)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(scheduled).toHaveLength(3);
  });

  it("does not backfill before a seek and rebuilds the horizon for playback rate", async () => {
    const transport = createTransport();
    const scheduled: string[] = [];
    transport.onHitSoundScheduled((event) => scheduled.push(event.id));
    transport.setHitSoundEvents(events);
    transport.seek(150_000);
    await transport.play();
    expect(scheduled).toEqual(["200000"]);
    transport.pause();

    const faster = createTransport();
    const fastScheduled: string[] = [];
    faster.onHitSoundScheduled((event) => fastScheduled.push(event.id));
    faster.setHitSoundEvents([{ ...events[2] }]);
    faster.setPlaybackRate(2);
    await faster.play(0);
    expect(fastScheduled).toEqual(["200000"]);
    const hitSource = FakeAudioContext.instances[1].sources[0];
    expect(hitSource.starts[0].when).toBeCloseTo(0.1);
    expect(hitSource.playbackRate.value).toBe(1);
  });

  it("rejects out-of-range playback rates and rounds accepted numeric callers", async () => {
    const transport = createTransport();
    transport.setHitSoundEvents([{ ...events[1] }]);
    transport.setPlaybackRate(10);
    transport.setPlaybackRate(-1);
    transport.setPlaybackRate(1.236);
    await transport.play(0);
    const source = FakeAudioContext.instances[0].sources[0];
    expect(source.starts[0].when).toBeCloseTo(0.1 / 1.24);
  });

  it("routes only persistent SkyArea sounds through the reduced kind gain", async () => {
    const transport = createTransport();
    transport.setHitSoundEvents([
      { id: "floor", timeUs: 0, kind: "floor", noteId: "floor" },
      { id: "sky-area", timeUs: 0, endTimeUs: 500_000, kind: "sky-area", noteId: "sky-area" },
    ]);
    await transport.play(0);
    const context = FakeAudioContext.instances[0];
    expect(context.gains[2].gain.value).toBe(0.6);
    expect(context.sources[0].connections[0]).toBe(context.gains[1]);
    expect(context.sources[1].connections[0]).toBe(context.gains[2]);
  });

  it("loops persistent sounds until their integer chart end and restarts an active sound after seeking", async () => {
    const transport = createTransport();
    transport.setHitSoundEvents([{
      id: "hold",
      timeUs: 0,
      endTimeUs: 500_000,
      kind: "hold",
      noteId: "hold",
    }]);
    await transport.play(0);
    const context = FakeAudioContext.instances[0];
    const source = context.sources[0];
    expect(source.loop).toBe(true);
    expect(source.starts[0].when).toBe(0);
    expect(source.stops[0]).toBeCloseTo(0.5);
    transport.pause();
    expect(source.stopped).toBe(true);

    const resumed = createTransport();
    resumed.setHitSoundEvents([{
      id: "sky-area",
      timeUs: 0,
      endTimeUs: 500_000,
      kind: "sky-area",
      noteId: "sky-area",
    }]);
    resumed.seek(250_000);
    await resumed.play();
    const resumedSource = FakeAudioContext.instances[1].sources[0];
    expect(resumedSource.loop).toBe(true);
    expect(resumedSource.starts[0].when).toBe(0);
    expect(resumedSource.stops[0]).toBeCloseTo(0.25);
  });

  it("wraps the Web Audio clock and configures native music looping", async () => {
    const transport = createTransport();
    await transport.load({
      name: "loop.wav",
      arrayBuffer: async () => new ArrayBuffer(32),
    } as File);
    transport.setLoopRange({ startUs: 100_000, endUs: 300_000 });
    await transport.play(100_000);
    const context = FakeAudioContext.instances[0];
    const music = context.sources[0];
    expect(music.loop).toBe(true);
    expect(music.loopStart).toBeCloseTo(0.1);
    expect(music.loopEnd).toBeCloseTo(0.3);
    context.currentTime = 0.25;
    expect(transport.currentTimeUs()).toBe(150_000);
  });

  it("finishes at the decoded duration and notifies listeners when music ends", async () => {
    const transport = createTransport();
    const ended = vi.fn();
    transport.onEnded(ended);
    await transport.load({
      name: "ending.wav",
      arrayBuffer: async () => new ArrayBuffer(32),
    } as File);
    await transport.play(0);
    const music = FakeAudioContext.instances[0].sources[0];
    music.onended?.();
    expect(transport.isPlaying()).toBe(false);
    expect(transport.currentTimeUs()).toBe(1_000_000);
    expect(ended).toHaveBeenCalledOnce();
  });

  it("repeats hit-sound occurrences across a loop boundary", async () => {
    const transport = createTransport();
    const scheduled: string[] = [];
    transport.onHitSoundScheduled((event) => scheduled.push(event.id));
    transport.setHitSoundEvents([{ id: "loop-hit", timeUs: 150_000, kind: "floor", noteId: "loop-hit" }]);
    transport.setLoopRange({ startUs: 100_000, endUs: 200_000 });
    await transport.play(100_000);
    expect(scheduled).toEqual(["loop-hit"]);
    const context = FakeAudioContext.instances[0];
    context.currentTime = 0.09;
    vi.advanceTimersByTime(25);
    expect(scheduled).toEqual(["loop-hit", "loop-hit"]);
  });

  it("enters a silent loop from before its start and normalizes starts beyond its tail at playback rate", async () => {
    const transport = createTransport();
    transport.setLoopRange({ startUs: 100_000, endUs: 300_000 });
    transport.setPlaybackRate(2);
    await transport.play(0);
    const context = FakeAudioContext.instances[0];
    context.currentTime = 0.1;
    expect(transport.currentTimeUs()).toBe(200_000);
    context.currentTime = 0.2;
    expect(transport.currentTimeUs()).toBe(200_000);

    transport.pause();
    await transport.play(550_000);
    expect(transport.currentTimeUs()).toBe(150_000);
  });

  it("does not duplicate an already-scheduled persistent sound after the loop wraps", async () => {
    const transport = createTransport();
    const scheduled: string[] = [];
    transport.onHitSoundScheduled((event) => scheduled.push(event.id));
    transport.setHitSoundEvents([{
      id: "crossing-sky-area",
      timeUs: 50_000,
      endTimeUs: 150_000,
      kind: "sky-area",
      noteId: "crossing-sky-area",
    }]);
    transport.setLoopRange({ startUs: 100_000, endUs: 200_000 });
    await transport.play(100_000);
    expect(scheduled).toEqual(["crossing-sky-area", "crossing-sky-area"]);
    const context = FakeAudioContext.instances[0];
    context.currentTime = 0.11;
    vi.advanceTimersByTime(25);
    expect(scheduled).toEqual(["crossing-sky-area", "crossing-sky-area", "crossing-sky-area"]);
  });

  it.each([1_000, 10_000, 30_000])(
    "keeps repeated loop-window work local with %i indexed objects",
    async (count) => {
      const counter = { reads: 0 };
      const transport = createTransport();
      let scheduled = 0;
      transport.onHitSoundScheduled(() => { scheduled += 1; });
      transport.setHitSoundEvents(instrumentedLoopEvents(count, counter));
      transport.setLoopRange({ startUs: 100_000, endUs: 200_000 });
      await transport.play(100_000);

      counter.reads = 0;
      const context = FakeAudioContext.instances[0];
      for (let tick = 1; tick <= 20; tick += 1) {
        context.currentTime = tick * 0.025;
        vi.advanceTimersByTime(25);
      }

      expect(scheduled).toBeGreaterThanOrEqual(5);
      expect(counter.reads).toBeLessThan(5_000);
    },
  );
});
