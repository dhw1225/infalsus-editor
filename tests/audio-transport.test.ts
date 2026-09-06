import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioLoadSupersededError, AudioTransport } from "../src/audio/AudioTransport";
import { createEmptyChart, type HitSoundEvent } from "../src/core";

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
  static decodeResults: Array<Promise<FakeBuffer>> = [];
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
    return FakeAudioContext.decodeResults.shift() ?? new FakeBuffer(48_000, 48_000);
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

async function flushPlaybackRestarts(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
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
    FakeAudioContext.decodeResults = [];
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

  it("lets the latest concurrent audio load win and rejects the stale decode", async () => {
    let resolveFirst!: (buffer: FakeBuffer) => void;
    let resolveSecond!: (buffer: FakeBuffer) => void;
    FakeAudioContext.decodeResults = [
      new Promise((resolve) => { resolveFirst = resolve; }),
      new Promise((resolve) => { resolveSecond = resolve; }),
    ];
    const transport = createTransport();
    const first = transport.load({
      name: "old.wav",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File);
    await Promise.resolve();
    expect(FakeAudioContext.decodeResults).toHaveLength(1);
    const second = transport.load({
      name: "new.wav",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File);
    await Promise.resolve();
    expect(FakeAudioContext.decodeResults).toHaveLength(0);

    resolveSecond(new FakeBuffer(96_000, 48_000));
    await expect(second).resolves.toMatchObject({ name: "new.wav", durationUs: 2_000_000 });
    resolveFirst(new FakeBuffer(48_000, 48_000));
    await expect(first).rejects.toBeInstanceOf(AudioLoadSupersededError);
    expect(transport.durationUs()).toBe(2_000_000);
  });

  it("invalidates an in-flight audio load when the project unloads", async () => {
    let resolveDecode!: (buffer: FakeBuffer) => void;
    FakeAudioContext.decodeResults = [new Promise((resolve) => { resolveDecode = resolve; })];
    const transport = createTransport();
    const loading = transport.load({
      name: "stale.wav",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File);
    await Promise.resolve();
    expect(FakeAudioContext.decodeResults).toHaveLength(0);
    transport.unload();
    resolveDecode(new FakeBuffer(48_000, 48_000));

    await expect(loading).rejects.toBeInstanceOf(AudioLoadSupersededError);
    expect(transport.hasAudio()).toBe(false);
  });

  it("keeps an in-flight decode alive when an idle pause is requested", async () => {
    let resolveDecode!: (buffer: FakeBuffer) => void;
    FakeAudioContext.decodeResults = [new Promise((resolve) => { resolveDecode = resolve; })];
    const transport = createTransport();
    const loading = transport.load({
      name: "keep-loading.wav",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File);
    await Promise.resolve();

    transport.pause();
    resolveDecode(new FakeBuffer(48_000, 48_000));

    await expect(loading).resolves.toMatchObject({ name: "keep-loading.wav" });
    expect(transport.hasAudio()).toBe(true);
  });

  it("lets an explicit play supersede an in-flight decode", async () => {
    let resolveDecode!: (buffer: FakeBuffer) => void;
    FakeAudioContext.decodeResults = [new Promise((resolve) => { resolveDecode = resolve; })];
    const transport = createTransport();
    const loading = transport.load({
      name: "stale-after-play.wav",
      arrayBuffer: async () => new ArrayBuffer(8),
    } as File);
    await Promise.resolve();

    await transport.play(0);
    resolveDecode(new FakeBuffer(48_000, 48_000));

    await expect(loading).rejects.toBeInstanceOf(AudioLoadSupersededError);
    transport.pause();
  });

  it("returns the actual safe normalized seek position", () => {
    const transport = createTransport();
    expect(transport.seek(Number.NaN)).toBe(0);
    expect(transport.seek(-9_000_000)).toBe(-5_000_000);
    expect(transport.seek(Number.MAX_VALUE)).toBe(Number.MAX_SAFE_INTEGER);
    expect(transport.currentTimeUs()).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("prepares the audio context without starting playback or changing the position", async () => {
    const transport = createTransport();
    transport.seek(123_456);

    await transport.prepareForPlayback();

    expect(transport.isPlaying()).toBe(false);
    expect(transport.currentTimeUs()).toBe(123_456);
    expect(FakeAudioContext.instances[0].sources).toHaveLength(0);
  });

  it("keeps the transport paused when seek follows pause", async () => {
    const transport = createTransport();
    await transport.play(100_000);
    transport.pause();

    expect(transport.seek(250_000)).toBe(250_000);
    expect(transport.isPlaying()).toBe(false);
    expect(transport.currentTimeUs()).toBe(250_000);
  });

  it("does not start playback after pause wins a pending hit-sound preparation", async () => {
    let resolveBuffer!: (buffer: AudioBuffer) => void;
    const loaderStarted = vi.fn();
    const pendingBuffer = new Promise<AudioBuffer>((resolve) => { resolveBuffer = resolve; });
    const transport = new AudioTransport({
      hitSoundBufferLoader: async () => {
        loaderStarted();
        return pendingBuffer;
      },
    });
    transport.setHitSoundEvents([{ id: "pending", timeUs: 100_000, kind: "floor", noteId: "pending" }]);

    const play = transport.play(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(loaderStarted).toHaveBeenCalledOnce();
    transport.pause();
    resolveBuffer(new FakeBuffer(4_800, 48_000) as unknown as AudioBuffer);
    await play;

    expect(transport.isPlaying()).toBe(false);
    expect(FakeAudioContext.instances[0].sources).toHaveLength(0);
  });

  it("keeps the latest playback restart alive across rapid seek, rate, and loop updates", async () => {
    const transport = createTransport();
    await transport.play(0);
    const context = FakeAudioContext.instances[0];

    transport.seek(100_000);
    transport.seek(200_000);
    transport.setPlaybackRate(1.25);
    transport.setPlaybackRate(1.5);
    transport.setLoopRange({ startUs: 100_000, endUs: 500_000 });
    transport.setLoopRange({ startUs: 100_000, endUs: 600_000 });
    await flushPlaybackRestarts();

    expect(transport.isPlaying()).toBe(true);
    expect(transport.currentTimeUs()).toBe(200_000);
    context.currentTime = 0.1;
    expect(transport.currentTimeUs()).toBe(350_000);
  });

  it("schedules accented metronome beats from the timing map and repeats loop starts", async () => {
    const transport = createTransport();
    const chart = createEmptyChart("minimal", 120, "");
    const scheduled: Array<{ timeUs: number; major: boolean; iteration: number }> = [];
    transport.setMetronomeChart(chart);
    transport.setMetronomeVolume(0.23);
    transport.setMetronomeEnabled(true);
    transport.setLoopRange({ startUs: 0, endUs: 500_000 });
    transport.onMetronomeScheduled((beat) => scheduled.push(beat));

    await transport.play(-50_000);
    expect(scheduled).toEqual([{ timeUs: 0, beat: 0, major: true, iteration: 0 }]);
    const context = FakeAudioContext.instances[0];
    context.currentTime = 0.45;
    vi.advanceTimersByTime(25);
    expect(scheduled.some((beat) => beat.timeUs === 0 && beat.iteration === 1)).toBe(true);
    expect(context.gains.some((gain) => gain.gain.value === 0.23)).toBe(true);

    transport.pause();
    const count = scheduled.length;
    vi.advanceTimersByTime(100);
    expect(scheduled).toHaveLength(count);
  });

  it("schedules every metronome occurrence when one horizon crosses several short loops", async () => {
    const transport = createTransport();
    const scheduled: Array<{ timeUs: number; iteration: number }> = [];
    transport.setMetronomeChart(createEmptyChart("minimal", 120, ""));
    transport.setMetronomeEnabled(true);
    transport.setLoopRange({ startUs: 0, endUs: 50_000 });
    transport.onMetronomeScheduled((beat) => scheduled.push(beat));

    await transport.play(-1);

    expect(scheduled).toEqual([
      { timeUs: 0, beat: 0, major: true, iteration: 0 },
      { timeUs: 0, beat: 0, major: true, iteration: 1 },
      { timeUs: 0, beat: 0, major: true, iteration: 2 },
    ]);
  });

  it("uses normal and accented clicks across BPM/meter changes at playback rate", async () => {
    const transport = createTransport();
    const chart = createEmptyChart("minimal", 120, "");
    chart.events.push({
      id: "fast-duple",
      type: "tempo",
      timeUs: 500_000,
      bpmMicro: 240_000_000,
      beats: { numerator: 2, denominator: 1 },
    });
    const scheduled: Array<{ timeUs: number; major: boolean }> = [];
    transport.setMetronomeChart(chart);
    transport.setMetronomeEnabled(true);
    transport.setPlaybackRate(2);
    transport.onMetronomeScheduled((beat) => scheduled.push(beat));

    await transport.play(-100_000);
    const context = FakeAudioContext.instances[0];
    expect(scheduled).toEqual([{ timeUs: 0, beat: 0, major: true, iteration: 0 }]);
    expect(context.sources[0].buffer?.length).toBe(1_920);
    expect(context.sources[0].starts[0].when).toBeCloseTo(0.05);

    context.currentTime = 0.2;
    vi.advanceTimersByTime(25);
    expect(scheduled.at(-1)).toMatchObject({ timeUs: 500_000, major: false });
    expect(context.sources[1].buffer?.length).toBe(1_440);
    expect(context.sources[1].starts[0].when).toBeCloseTo(0.3);

    context.currentTime = 0.32;
    vi.advanceTimersByTime(25);
    expect(scheduled.at(-1)).toMatchObject({ timeUs: 750_000, major: true });
    expect(context.sources[2].buffer?.length).toBe(1_920);
    expect(context.sources[2].starts[0].when).toBeCloseTo(0.425);
  });

  it("starts on the next beat after dynamic enable, seek, and timing rebuild", async () => {
    const transport = createTransport();
    const scheduled: number[] = [];
    transport.setMetronomeChart(createEmptyChart("minimal", 120, ""));
    transport.onMetronomeScheduled((beat) => scheduled.push(beat.timeUs));
    await transport.play(100_000);
    const context = FakeAudioContext.instances[0];
    expect(scheduled).toEqual([]);

    context.currentTime = 0.35;
    transport.setMetronomeEnabled(true);
    expect(scheduled).toEqual([500_000]);
    const firstClick = context.sources[0];
    transport.setMetronomeEnabled(false);
    expect(firstClick.stopped).toBe(true);

    transport.pause();
    transport.seek(750_000);
    transport.setMetronomeEnabled(true);
    await transport.play();
    expect(scheduled).toEqual([500_000]);
    context.currentTime = 0.5;
    vi.advanceTimersByTime(25);
    expect(scheduled).toEqual([500_000, 1_000_000]);
    const preRebuildClick = context.sources.at(-1)!;

    const rebuilt = createEmptyChart("minimal", 120, "");
    rebuilt.baseTiming.offsetUs = 950_000;
    transport.setMetronomeChart(rebuilt);
    expect(preRebuildClick.stopped).toBe(true);
    expect(scheduled).toEqual([500_000, 1_000_000, 950_000]);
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

  it("stops synchronously when a playing transport seeks to the decoded tail", async () => {
    const transport = createTransport();
    const ended = vi.fn();
    transport.onEnded(ended);
    await transport.load({
      name: "tail-seek.wav",
      arrayBuffer: async () => new ArrayBuffer(32),
    } as File);
    await transport.play(100_000);

    expect(transport.seek(1_000_000)).toBe(1_000_000);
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
