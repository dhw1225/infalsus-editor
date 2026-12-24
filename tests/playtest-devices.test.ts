import { describe, expect, it, vi } from "vitest";
import { compilePlayChart, PlaySession } from "../src/core/playtest";
import { PlayAudio } from "../src/playtest/audio";
import { ChartClock, eventPerformanceMs, OutputClock } from "../src/playtest/clock";
import { coalesced, PointerSampler } from "../src/playtest/pointer";
import {
  assignKey, bindable, DEFAULT_PLAYTEST, PLAYTEST_STORAGE_KEY, playtestPreferencesSchema,
} from "../src/playtest/preferences";
import {
  AUTOSAVE_STORAGE_KEY, createBrowserAppDataRepository, createDesktopAppDataRepository, DEFAULT_APP_PREFERENCES,
} from "../src/persistence/appDataRepository";
import { chart, down, hold, move, segment, settings, sky, T, tap, up } from "./helpers/playtest";

describe("device preferences", () => {
  it("round-trips bindings and offsets without adding anything to autosave", async () => {
    expect(DEFAULT_PLAYTEST.bindings).toEqual(settings.bindings);
    const bindings = assignKey(DEFAULT_PLAYTEST.bindings, 2, 1, "KeyT");
    const prefs = { ...DEFAULT_APP_PREFERENCES, playtest: { ...DEFAULT_PLAYTEST, bindings, inputOffsetUs: -31_000 } };
    const repo = createBrowserAppDataRepository(localStorage);
    localStorage.clear();
    await repo.writePreferences(prefs);
    expect(await repo.readPreferences()).toEqual(prefs);
    expect(localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
    expect(assignKey(bindings, 2, 1)).toEqual(DEFAULT_PLAYTEST.bindings);
    localStorage.setItem(PLAYTEST_STORAGE_KEY, "{");
    expect(await repo.readPreferences()).toEqual(DEFAULT_APP_PREFERENCES);
    await repo.writePreferences(DEFAULT_APP_PREFERENCES);
    expect(localStorage.getItem(PLAYTEST_STORAGE_KEY)).toBeNull();
  });
  it("keeps old desktop settings and isolates a corrupted nested preference", async () => {
    let contents = JSON.stringify(DEFAULT_APP_PREFERENCES);
    const repo = createDesktopAppDataRepository(async (cmd, args) => {
      if (cmd === "read_app_data") return contents;
      contents = String(args!.contents);
    });
    expect(await repo.readPreferences()).toEqual(DEFAULT_APP_PREFERENCES);
    const next = { ...DEFAULT_APP_PREFERENCES, layout: { timelineHeight: 187 }, playtest: DEFAULT_PLAYTEST };
    await repo.writePreferences(next);
    expect(await repo.readPreferences()).toEqual(next);
    contents = JSON.stringify({ ...next, playtest: { version: -1 } });
    expect(await repo.readPreferences()).toEqual({ ...DEFAULT_APP_PREFERENCES, layout: next.layout });
  });
  it("rejects conflicts, missing lanes, reserved shortcuts and malformed settings", () => {
    for (const code of ["AltRight", "ControlLeft", "MetaLeft", "F9", "Tab", "Enter", "Escape", "Delete", ""]) {
      expect(bindable(code)).toBe(false);
    }
    expect(() => assignKey(DEFAULT_PLAYTEST.bindings, 1, 0, "Space")).toThrow(/第 6 轨/);
    for (const bad of [{ bindings: [["KeyA"]] }, { bindings: Array(6).fill(["KeyQ"]) }, { prerollUs: -1 },
      { sensitivity: NaN }, { inputOffsetUs: 300_001 }, { mode: "off" }, { feedbackVolume: -1 }, { version: 0 }]) {
      expect(playtestPreferencesSchema.safeParse({ ...DEFAULT_PLAYTEST, ...bad }).success).toBe(false);
    }
  });
});

describe("audio-clock mapping", () => {
  it.each([0.25, 0.5, 0.75, 1, 1.25, 2])("keeps event time across a long task at %f×", (rate) => {
    const context = {
      currentTime: 25, baseLatency: 0.01, outputLatency: 0.02,
      getOutputTimestamp: () => ({ contextTime: 24.95, performanceTime: 10_000 }),
    };
    const output = new OutputClock(context);
    expect(output.sync(10_020)).toBeCloseTo(24.97);
    expect(output.source).toBe("output");
    const epoch = 1_735_123_123_123;
    const clock = new ChartClock(24, -100_000, { rate, audioOffsetUs: 60_000, inputOffsetUs: 25_000, visualOffsetUs: -15_000 });
    for (const stamp of [9_820, epoch + 9_820]) {
      const event = output.eventTime(stamp, 10_020, epoch);
      expect(clock.judgeAt(event)).toBe(-100_000 + Math.round(745_000 * rate));
      expect(clock.displayAt(event)).toBe(-100_000 + Math.round(755_000 * rate));
      expect(clock.contextAt(clock.chartAt(event))).toBeCloseTo(event);
    }
    expect(clock.music(10, 4 * T)!.when).toBeCloseTo(24 + 0.1 / rate + 0.06);
  });
  it("ignores stale and unusable timestamp pairs and degrades to the available context latency", () => {
    const context = { currentTime: 5, baseLatency: 0.01, outputLatency: 0.025,
      getOutputTimestamp: () => ({ contextTime: 2, performanceTime: 2000 }) };
    const bridge = new OutputClock(context);
    expect(bridge.sync(6_000)).toBeCloseTo(4.965);
    expect(bridge.source).toBe("latency");
    expect(bridge.eventTime(5_500, 6_000, 0)).toBeCloseTo(4.465);
    context.getOutputTimestamp = () => { throw new Error(); };
    expect(bridge.sync(6_000)).toBeCloseTo(4.965);
    expect(new OutputClock({ currentTime: 20, baseLatency: 0 }).sync(5_000)).toBe(20);
    expect(eventPerformanceMs(NaN, 4000, 0)).toBe(4000);
    expect(eventPerformanceMs(4004, 4000, 0)).toBe(4000);
  });
  it("separates music and visual offsets from compensation, skips exhausted sources and supports resuming", () => {
    for (const sign of [-1, 1]) {
      const c = new ChartClock(10, T, { ...settings, rate: 0.5, inputOffsetUs: sign * 20_000,
        visualOffsetUs: sign * 10_000, audioOffsetUs: sign * 40_000 });
      expect(c.music(0.5, 3 * T)).toBeUndefined();
      expect(c.music(8, T * 2)!.offset).toBeCloseTo(1 - sign * 0.02);
      expect(c.music(8, T * 2)!.stop).toBeCloseTo(12);
      expect(c.judgeAt(10)).toBe(T - sign * 10_000);
      expect(c.displayAt(10)).toBe(T + sign * 5_000);
      expect(c.chartAt(10)).toBe(T);
    }
  });
});

describe("pointer input", () => {
  const bounds = { left: 100, right: 1100, fitScale: 1 };
  it("uses ordered coalesced samples exactly once, without the aggregate", () => {
    const event = { timeStamp: 4, getCoalescedEvents: () => [3, 2, 1].map((timeStamp) => ({ timeStamp })) };
    expect(coalesced(event as PointerEvent).map((e) => e.timeStamp)).toEqual([1, 2, 3]);
    const raw = { timeStamp: 11 } as PointerEvent;
    expect(coalesced(raw)).toEqual([raw]);
  });
  it("normalizes fitted SKY coordinates after resize and retains relative subpixel and overshoot distance", () => {
    const p = new PointerSampler(2);
    const event = { clientX: 400, movementX: 50, timeStamp: 0 };
    expect(p.sample(event, T, 41, false, bounds)).toEqual({ ...move(T, 300_000), deviceUs: 41 });
    expect(p.sample(event, T, 42, false, { ...bounds, right: 700 })!.x).toBe(500_000);
    expect(p.sample(event, T, 43, true, bounds)).toMatchObject({ x: 550_000, dx: 50_000 });
    p.sample({ ...event, movementX: 550 }, T, 44, true, bounds);
    expect(p.sample({ ...event, movementX: -50 }, T, 45, true, bounds)).toMatchObject({ x: T, dx: -50_000 });
    p.reset();
    for (let i = 0; i < 10; i++) p.sample({ ...event, movementX: 0.0004 }, T, 46, true, bounds);
    expect(p.x).toBe(500_004);
  });
});

function instruments(music = false, missing = false) {
  const makeSource = () => ({
    buffer: undefined, playbackRate: { value: 1 }, loop: false, start: vi.fn(), stop: vi.fn(),
    disconnect: vi.fn(), connect: vi.fn(), onended: null,
  });
  const voices: ReturnType<typeof makeSource>[] = [];
  const context = {
    currentTime: 10, resume: vi.fn(), createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    createBufferSource: () => { const node = makeSource(); voices.push(node); return node; },
    createDynamicsCompressor: () => ({ threshold: {}, ratio: {}, release: {}, attack: {}, connect() {}, disconnect() {} }),
  } as unknown as AudioContext;
  const audio = new PlayAudio({ context, music: music ? { duration: 2 } as AudioBuffer : undefined }, async (_, kind) => {
    if (missing) throw new Error("no file");
    return { kind } as unknown as AudioBuffer;
  });
  const clock = new ChartClock(10, T, { ...settings, inputOffsetUs: 0 });
  return { voices, context, audio, clock };
}

describe("playtest audio ownership", () => {
  it("never plays a manual hit on miss, schedules auto only, and stops every node across retries", async () => {
    const { voices, audio, clock } = instruments(true);
    await audio.prepare();
    const c = chart(tap());
    const manual = compilePlayChart(c);
    audio.start(clock, manual, DEFAULT_PLAYTEST);
    audio.hits(new PlaySession(manual).finish(), manual.finishUs, 1);
    expect(voices).toHaveLength(1);
    expect(voices[0].start).toHaveBeenCalledWith(10, 1);
    const auto = compilePlayChart(c, { mode: "auto" });
    for (let i = 0; i < 12; i++) {
      audio.start(clock, auto, DEFAULT_PLAYTEST);
      audio.schedule(auto);
      audio.hits(new PlaySession(auto).finish(), auto.finishUs, 1);
      expect(audio.voiceCount).toBe(2);
    }
    audio.stop();
    expect(audio.voiceCount).toBe(0);
    for (const voice of voices) {
      expect(voice.start).toHaveBeenCalledTimes(1);
      expect(voice.disconnect).toHaveBeenCalledTimes(1);
      expect(voice.stop).toHaveBeenCalled();
    }
  });
  it("starts and cuts sustain loops from actual holds and links, without needing music", async () => {
    const { voices, audio, clock } = instruments();
    await audio.prepare();
    const run = new PlaySession(compilePlayChart(chart(hold(), sky(segment()))));
    audio.start(clock, run.chart, DEFAULT_PLAYTEST);
    expect(voices).toHaveLength(0);
    run.feed([down(), up(T + 1), move(T + 1, 0)]);
    audio.hits(run.advance(T), T, 1);
    audio.syncSustains(run);
    const loops = voices.filter((node) => node.loop);
    expect(loops).toHaveLength(2);
    audio.hits(run.advance(T + 200_000), T + 200_000, 1);
    audio.syncSustains(run);
    for (const node of loops) expect(node.stop).toHaveBeenCalledTimes(1);
    audio.stop();
    expect(audio.voiceCount).toBe(0);
    audio.calibration(12, 0.5);
    expect(audio.voiceCount).toBe(12);
    audio.stop();
    expect(audio.voiceCount).toBe(0);
  });
  it("tolerates missing hit samples, but reports missing calibration sound", async () => {
    const { voices, audio, clock } = instruments(false, true);
    await audio.prepare();
    expect(audio.missing).toHaveLength(7);
    const run = new PlaySession(compilePlayChart(chart(tap())));
    audio.start(clock, run.chart, DEFAULT_PLAYTEST);
    run.push(down());
    audio.hits(run.finish(), run.chart.finishUs, 1);
    expect(voices).toHaveLength(0);
    expect(() => audio.calibration(1, 1)).toThrow(/校准/);
  });
});
