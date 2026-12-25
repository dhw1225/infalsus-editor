import { describe, expect, it, vi } from "vitest";
import { compilePlayChart, PlaySession } from "../src/core/playtest";
import { PlayAudio } from "../src/playtest/audio";
import { ChartClock, eventPerformanceMs, OutputClock } from "../src/playtest/clock";
import { coalesced, PointerSampler } from "../src/playtest/pointer";
import {
  assignKey, bindable, DEFAULT_PLAYTEST, hitSoundsMuted, PLAYTEST_STORAGE_KEY, playtestPreferencesSchema,
} from "../src/playtest/preferences";
import {
  AUTOSAVE_STORAGE_KEY, createBrowserAppDataRepository, createDesktopAppDataRepository, DEFAULT_APP_PREFERENCES,
} from "../src/persistence/appDataRepository";
import { chart, down, flick, hold, move, segment, settings, sky, T, tap, up } from "./helpers/playtest";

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
  it.each([
    [1, -300_000, 300_000], [1, -63_500, 64_000], [1, 0, 0], [1, 499, 0], [1, 63_500, -64_000], [1, 300_000, -300_000],
    [2, -T, -T], [2, -100_000, -100_000], [2, 0, 0], [2, 99_000, 99_000], [2, T, T],
  ])("migrates v%i offset %i µs once, preserving bindings, schema and autosaves", async (version, oldUs, newUs) => {
    const legacy = {
      version, audioOffsetUs: oldUs, visualOffsetUs: 23, inputOffsetUs: -289, mode: "sky", pointerMode: "absolute",
      bindings: assignKey(DEFAULT_PLAYTEST.bindings, 4, 1, "Numpad0"), sensitivity: 0.85,
      prerollUs: T, hud: "compact", earlyLate: false, musicVolume: 0.6, feedbackVolume: 0.11, metronome: true,
      reducedMotion: true,
    };
    const migrated = { ...DEFAULT_PLAYTEST, ...legacy, version: 4, audioOffsetUs: newUs, keyHints: "always" };
    const app = { ...DEFAULT_APP_PREFERENCES, hitSoundVolume: 0.8, metronomeVolume: 0.4, layout: { timelineHeight: 187 } };
    let contents = JSON.stringify({ ...app, playtest: legacy });
    const desktop = createDesktopAppDataRepository(async (cmd, args) => {
      if (cmd === "read_app_data") return contents;
      contents = String(args!.contents);
    });
    const saved = (await desktop.readPreferences())!;
    expect(saved).toEqual({ ...app, schemaVersion: 1, playtest: migrated });
    await desktop.writePreferences(saved);
    expect(JSON.parse(contents)).toEqual(saved);
    expect(await desktop.readPreferences()).toEqual(saved);
    const browser = createBrowserAppDataRepository(localStorage);
    localStorage.clear();
    localStorage.setItem(PLAYTEST_STORAGE_KEY, JSON.stringify(legacy));
    localStorage.setItem(AUTOSAVE_STORAGE_KEY, "untouched");
    const web = (await browser.readPreferences())!;
    expect(web.playtest).toEqual(migrated);
    await browser.writePreferences(web);
    expect(JSON.parse(localStorage.getItem(PLAYTEST_STORAGE_KEY)!)).toEqual(migrated);
    expect(await browser.readPreferences()).toEqual(web);
    expect(localStorage.getItem(AUTOSAVE_STORAGE_KEY)).toBe("untouched");
    localStorage.clear();
  });
  it("upgrades v3 without replacing custom sensitivity and accepts opting out of raw motion", () => {
    const { unadjustedMovement, ...prior } = DEFAULT_PLAYTEST;
    const v3 = { ...prior, version: 3, sensitivity: 2.37, mirror: true, audioOffsetUs: -37_000 };
    const next = playtestPreferencesSchema.parse(v3);
    expect(unadjustedMovement).toBe(true);
    expect(next).toEqual({ ...v3, version: 4, unadjustedMovement: true });
    expect(playtestPreferencesSchema.parse({ ...next, unadjustedMovement: false }).unadjustedMovement).toBe(false);
    expect(playtestPreferencesSchema.safeParse({ ...next, unadjustedMovement: "false" }).success).toBe(false);
  });
  it("round-trips separate volumes, key hints and timing indicators in the current settings", async () => {
    expect(DEFAULT_PLAYTEST).toMatchObject({
      version: 4, keyHints: "start", earlyLatePosition: "default", earlyLate: true, exactEarlyLate: true, mirror: false,
      masterVolume: 1, tapVolume: 1, holdVolume: 1, flickVolume: 1, skyVolume: 1,
    });
    const playtest = playtestPreferencesSchema.parse({
      ...DEFAULT_PLAYTEST, tapVolume: 0.42, holdVolume: 0.12, flickVolume: 0.3, skyVolume: 0.6, masterVolume: 0.95,
      keyHints: "off", earlyLatePosition: "high", exactEarlyLate: false, mirror: true,
    });
    const browser = createBrowserAppDataRepository(localStorage);
    localStorage.clear();
    await browser.writePreferences({ ...DEFAULT_APP_PREFERENCES, playtest });
    expect((await browser.readPreferences())!.playtest).toEqual(playtest);
    localStorage.clear();
  });
  it("rejects conflicts, missing lanes, reserved shortcuts and malformed settings", () => {
    for (const code of ["AltRight", "ControlLeft", "MetaLeft", "F9", "Tab", "Enter", "Escape", "Delete", ""]) {
      expect(bindable(code)).toBe(false);
    }
    expect(() => assignKey(DEFAULT_PLAYTEST.bindings, 1, 0, "Space")).toThrow(/第 6 轨/);
    for (const bad of [{ bindings: [["KeyA"]] }, { bindings: Array(6).fill(["KeyQ"]) }, { prerollUs: -1 },
      { sensitivity: NaN }, { inputOffsetUs: 300_001 }, { mode: "off" }, { feedbackVolume: -1 }, { version: 0 },
      { masterVolume: 1.01 }, { flickVolume: -0.1 }, { holdVolume: NaN }, { skyVolume: 9 }, { tapVolume: null },
      { keyHints: true }, { mirror: "true" }, { earlyLatePosition: "low" }, { exactEarlyLate: "false" }]) {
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
    const music = clock.music(10, 4 * T)!;
    expect(music.when - music.offset / rate).toBeCloseTo(24 + 0.1 / rate - 0.06);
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
  it("rejects zero and inconsistent pairs and never reads latency twice for a valid output sample", () => {
    const context = {
      currentTime: 8, baseLatency: 0.005,
      get outputLatency(): number { throw new Error("endpoint unavailable"); },
      getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }),
    };
    const clock = new OutputClock(context);
    expect(clock.sync(5_000)).toBeCloseTo(7.995);
    expect(clock.source).toBe("latency");
    for (const pair of [
      { contextTime: 8.002, performanceTime: 5_003 }, { contextTime: 7.99, performanceTime: 5_020 },
      { contextTime: NaN, performanceTime: 5_000 }, { contextTime: 7.7, performanceTime: 4_740 },
    ]) {
      context.getOutputTimestamp = () => pair;
      expect(clock.sync(5_000)).toBeCloseTo(7.995);
      expect(clock.source).toBe("latency");
    }
    context.getOutputTimestamp = () => ({ contextTime: 7.975, performanceTime: 5_000 });
    expect(clock.sync(5_000)).toBeCloseTo(7.975);
    expect(clock.source).toBe("output");
    // performance.now() may keep advancing through a stall in the audio device.
    expect(clock.eventTime(5_080, 5_080)).toBe(8);
    clock.reset();
    context.getOutputTimestamp = () => ({ contextTime: 7.99, performanceTime: 5_010 });
    expect(clock.eventTime(5_010, 5_010)).toBeCloseTo(7.99);
  });
  it("separates music and visual offsets from compensation, skips exhausted sources and supports resuming", () => {
    for (const sign of [-1, 1]) {
      const c = new ChartClock(10, T, { ...settings, rate: 0.5, inputOffsetUs: sign * 20_000,
        visualOffsetUs: sign * 10_000, audioOffsetUs: sign * 40_000 });
      expect(c.music(0.5, 3 * T)).toBeUndefined();
      expect(c.music(8, T * 2)!.offset).toBeCloseTo(1 + sign * 0.02);
      expect(c.music(8, T * 2)!.stop).toBeCloseTo(12);
      expect(c.judgeAt(10)).toBe(T - sign * 10_000);
      expect(c.displayAt(10)).toBe(T + sign * 5_000);
      expect(c.chartAt(10)).toBe(T);
    }
  });
  it.each([-1000, -1, 0, 1, 1000])("uses the Demo sign for %i ms and plays the whole audio tail", (ms) => {
    const audioOffsetUs = ms * 1000;
    const prefs = { ...DEFAULT_PLAYTEST, audioOffsetUs };
    expect(playtestPreferencesSchema.parse(prefs)).toEqual(prefs);
    for (const rate of [0.25, 1, 2]) {
      const c = new ChartClock(5, -3 * T, { ...prefs, rate });
      const cue = c.music(6, 6 * T, true)!;
      expect(cue.offset).toBe(0);
      const beat = cue.when + 1 / rate;
      expect(c.chartAt(beat)).toBe(T - Math.round(audioOffsetUs * rate));
      expect(c.judgeAt(beat + ms / 1000)).toBe(T);
      expect(c.displayAt(beat + ms / 1000)).toBe(T);
      expect(cue.stop).toBeCloseTo(cue.when + 6 / rate);
    }
  });
  it.each([-1_001_000, 1_001_000, 999_001])("rejects out-of-range or fractional Demo offsets %i µs", (audioOffsetUs) => {
    expect(playtestPreferencesSchema.safeParse({ ...DEFAULT_PLAYTEST, audioOffsetUs }).success).toBe(false);
  });
});

describe("pointer input", () => {
  const bounds = { left: 100, right: 1100, fitScale: 1 };
  it("uses ordered coalesced samples exactly once, without the aggregate", () => {
    const event = { timeStamp: 4, getCoalescedEvents: () => [3, 2, 1].map((timeStamp) => ({ timeStamp })) };
    expect(coalesced(event as PointerEvent).map((e) => e.timeStamp)).toEqual([1, 2, 3]);
    const raw = { timeStamp: 11 } as PointerEvent;
    expect(coalesced(raw)).toEqual([raw]);
    const unsupported = { getCoalescedEvents() { throw new DOMException(); } } as unknown as PointerEvent;
    expect(coalesced(unsupported)).toEqual([unsupported]);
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
  it("tracks unclipped travel only for relative motion, and refuses corrupt or zero-width samples", () => {
    const p = new PointerSampler(1);
    const event = { clientX: 0, movementX: -1100, timeStamp: 1 };
    expect(p.sample(event, T, 1, true, bounds)).toMatchObject({ x: 0, rawX: -50_000 });
    expect(p.rawX).toBe(-50_000);
    expect(p.sample(event, T, 2, true, { ...bounds, right: 100 })).toBeUndefined();
    expect(p.sample({ ...event, movementX: Infinity }, T, 3, true, bounds)).toBeUndefined();
    expect(p.sample({ ...event, movementX: 1e24 }, T, 4, true, bounds)).toBeUndefined();
    expect(p.rawX).toBe(-50_000);
    expect(p.sample(event, T, 5, false, bounds)?.rawX).toBeUndefined();
    expect(p.rawX).toBe(0);
  });
});

function instruments(music = false, missing: boolean | string = false) {
  const makeSource = () => ({
    buffer: undefined as { kind?: string } | undefined, playbackRate: { value: 1 }, loop: false, start: vi.fn(), stop: vi.fn(),
    disconnect: vi.fn(), connect: vi.fn(), onended: null as null | (() => void),
  });
  const voices: ReturnType<typeof makeSource>[] = [];
  const context = {
    currentTime: 10, resume: vi.fn(), createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    createBufferSource: () => { const node = makeSource(); voices.push(node); return node; },
    createWaveShaper: () => ({ connect() {}, disconnect() {} }),
  };
  const resources = { context: context as unknown as AudioContext, music: music ? { duration: 2 } as AudioBuffer : undefined };
  const audio = new PlayAudio(resources, async (_, kind) => {
    if (missing === true || missing === kind) throw new Error("no file");
    return { kind } as unknown as AudioBuffer;
  });
  const clock = new ChartClock(10, T, { ...settings, inputOffsetUs: 0 });
  return { voices, context, audio, clock };
}

describe("release hit-sound settings", () => {
  it.each([
    [-100_001, true], [-100_000, true], [-99_999, false], [0, false],
    [99_999, false], [100_000, true], [100_001, true],
  ] as const)("checks the signed offset boundary at %i µs", (offsetUs, muted) => {
    expect(hitSoundsMuted(offsetUs)).toBe(muted);
  });

  for (const mode of ["manual", "ground", "sky", "auto"] as const) {
    it.each([-101, -100, -99, 99, 100, 101])(mode + " at %i ms preserves music, metronome and score", async (ms) => {
      const { voices, audio, context } = instruments(true);
      await audio.prepare();
      const prefs = { ...DEFAULT_PLAYTEST, mode, metronome: true, audioOffsetUs: ms * 1000 };
      const clock = new ChartClock(10, T, { ...settings, ...prefs });
      const run = new PlaySession(compilePlayChart(chart(hold(), tap("side", 0), flick(), sky(segment())), { mode }));
      audio.start(clock, run.chart, prefs);
      run.feed([down(), down(T, 0), move(T, 570_000)]);
      audio.hits(run.advance(T + 1), T + 1, 1);
      audio.syncSustains(run);
      context.currentTime = 10.14;
      audio.schedule(run.chart);
      context.currentTime = 10.25;
      audio.hits(run.advance(T + 250_000), T + 250_000, 1);
      audio.syncSustains(run);
      expect(run.state.score.counts.exactPlus).toBe(5);
      expect(run.state.score.counts.break).toBe(0);
      expect(voices[0].buffer?.kind).toBeUndefined();
      const clicks = voices.filter((v) => v.playbackRate.value === 1.35);
      expect(clicks).toHaveLength(1);
      const notes = voices.filter((v) => v.buffer?.kind && v.playbackRate.value !== 1.35);
      if (Math.abs(ms) >= 100) {
        expect(notes).toHaveLength(0);
        expect(voices).toHaveLength(2);
      } else {
        expect(notes.map((v) => v.buffer?.kind).sort()).toEqual(
          ["flick", "floor", "hold", "side", "sky", "sky-area", "tick", "tick"]);
      }
      audio.stop();
      expect(audio.voiceCount).toBe(0);
    });
  }

  it.each(["manual", "auto"] as const)("routes %s head, sustain and shared tick samples by note family", async (mode) => {
    const { voices, audio, context, clock } = instruments(true);
    await audio.prepare();
    const prefs = {
      ...DEFAULT_PLAYTEST, mode, masterVolume: 0.5, musicVolume: 0.4, feedbackVolume: 0.5,
      tapVolume: 0.1, holdVolume: 0.2, flickVolume: 0.3, skyVolume: 0.4,
    };
    const run = new PlaySession(compilePlayChart(chart(hold(), tap("side", 0), flick(), sky(segment())), { mode }));
    audio.start(clock, run.chart, prefs);
    run.feed([down(), down(T, 0), move(T, 570_000)]);
    audio.hits(run.advance(T + 1), T + 1, 1);
    audio.syncSustains(run);
    context.currentTime = 10.25;
    audio.schedule(run.chart);
    audio.hits(run.advance(T + 250_000), T + 250_000, 1);
    const levels = (kind?: string) => voices.filter((v) => v.buffer?.kind === kind)
      .map((v) => v.connect.mock.calls[0][0].gain.value as number).sort((a, b) => a - b);
    expect(levels()).toEqual([0.2]);
    expect(levels("side")).toEqual([0.025]);
    expect(levels("floor")).toEqual([0.05]);
    expect(levels("hold")).toEqual([0.05]);
    expect(levels("flick")).toEqual([0.075]);
    expect(levels("sky")).toEqual([0.1]);
    expect(levels("sky-area")).toEqual([0.06]);
    expect(levels("tick")).toEqual([0.05, 0.1]);
  });

  it("can silence a Hold without suppressing a simultaneous Tap using the same sample", async () => {
    const { voices, audio, clock } = instruments();
    await audio.prepare();
    const run = new PlaySession(compilePlayChart(chart(hold(), tap("same", 2))));
    audio.start(clock, run.chart, { ...DEFAULT_PLAYTEST, holdVolume: 0, tapVolume: 0.7 });
    run.feed([down(), down(T, 2)]);
    audio.hits(run.advance(T), T, 1);
    audio.syncSustains(run);
    expect(voices).toHaveLength(1);
    expect(voices[0].connect.mock.calls[0][0].gain.value).toBeCloseTo(0.7 * DEFAULT_PLAYTEST.feedbackVolume);
    expect(run.state.score.judged).toBe(2);
  });

  it("honors master mute and keeps the calibration reference independent of note settings", async () => {
    const { voices, audio, clock } = instruments(true);
    await audio.prepare();
    const auto = compilePlayChart(chart(hold(), sky(segment())), { mode: "auto" });
    audio.start(clock, auto, { ...DEFAULT_PLAYTEST, metronome: true, masterVolume: 0 });
    audio.schedule(auto);
    expect(voices).toHaveLength(0);
    expect(() => audio.calibration(16, 0.5, 0)).toThrow(/主音量/);
    audio.start(clock, auto, { ...DEFAULT_PLAYTEST, audioOffsetUs: -100_000, feedbackVolume: 0, musicVolume: 0 });
    audio.calibration(16, 0.5, 0.4);
    expect(audio.voiceCount).toBe(16);
    expect(voices[0].connect.mock.calls[0][0].gain.value).toBeCloseTo(0.26);
    audio.stop();
    expect(audio.voiceCount).toBe(0);
  });
  it("refreshes the audio mute across retries, independent of rate, visual and judgement corrections", async () => {
    const { audio, voices } = instruments();
    await audio.prepare();
    for (const rate of [0.25, 0.75, 1, 2]) {
      const c = compilePlayChart(chart(hold(), sky(segment())), { mode: "auto", rate });
      for (const ms of [0, 100, 99, -100, -99, 1000, -1000, 0]) {
        const prefs = { ...DEFAULT_PLAYTEST, audioOffsetUs: ms * 1000, inputOffsetUs: -300_000, visualOffsetUs: 300_000 };
        const clock = new ChartClock(10, T, { ...prefs, rate });
        const oldCount = voices.length;
        audio.start(clock, c, prefs);
        audio.schedule(c);
        for (const voice of voices.slice(0, oldCount)) expect(voice.disconnect).toHaveBeenCalledOnce();
        expect(audio.voiceCount).toBe(Math.abs(ms) >= 100 ? 0 : 4);
      }
    }
    audio.stop();
    expect(audio.voiceCount).toBe(0);
  });
});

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
  it("does not retrigger an entrance on every draw if only the sustained SKY sample is unavailable", async () => {
    const { voices, context, audio, clock } = instruments(false, "sky-area");
    await audio.prepare();
    const run = new PlaySession(compilePlayChart(chart(sky(segment()))));
    audio.start(clock, run.chart, DEFAULT_PLAYTEST);
    for (let i = 0; i < 50; i++) {
      context.currentTime = 10 + i / 60;
      run.advance(T + Math.round(i * T / 60));
      audio.syncSustains(run);
    }
    expect(voices.map((node) => node.buffer?.kind)).toEqual(["sky"]);
    voices[0].onended!();
    expect(audio.voiceCount).toBe(0);
    audio.stop();
    expect(voices[0].disconnect).toHaveBeenCalledTimes(1);
  });
  it("starts a missed-head Hold only after recovery and stops on the last release", async () => {
    const { voices, audio, clock } = instruments();
    await audio.prepare();
    const run = new PlaySession(compilePlayChart(chart(hold("h", 1, 2))));
    audio.start(clock, run.chart, DEFAULT_PLAYTEST);
    run.feed([down(T + 101_000, 1), down(T + 105_000, 2), up(T + 106_000, 1), up(T + 107_000, 2)]);
    run.advance(T + 100_001);
    audio.syncSustains(run);
    expect(run.state.events[0]).toMatchObject({ grade: "break", target: { part: "head" } });
    expect(voices).toHaveLength(0);
    run.advance(T + 101_000);
    audio.syncSustains(run);
    expect(voices).toHaveLength(1);
    expect(voices[0]).toMatchObject({ loop: true, buffer: { kind: "hold" } });
    run.advance(T + 106_000);
    audio.syncSustains(run);
    expect(voices[0].stop).not.toHaveBeenCalled();
    run.advance(T + 107_000);
    audio.syncSustains(run);
    expect(voices[0].stop).toHaveBeenCalledOnce();
  });
  for (const mode of ["manual", "ground", "sky", "auto"] as const) {
    it.each([1, 1_000, 2_000, 2_001])("keeps a single " + mode + " loop across a connected %i µs Field gap", async (gap) => {
      const { voices, context, audio, clock } = instruments();
      await audio.prepare();
      const run = new PlaySession(compilePlayChart(chart(sky(segment("a", T, T + 200_000),
        segment("b", T + 200_000 + gap, T + 500_000))), { mode }));
      audio.start(clock, run.chart, DEFAULT_PLAYTEST);
      for (const dt of [0, 100_000, 200_000, 200_000 + gap, 250_000, 500_000]) {
        context.currentTime = 10 + dt / T;
        run.advance(T + dt);
        audio.schedule(run.chart);
        audio.syncSustains(run);
      }
      const loops = voices.filter((v) => v.buffer?.kind === "sky-area");
      const attacks = voices.filter((v) => v.buffer?.kind === "sky");
      expect(loops).toHaveLength(gap <= 2_000 ? 1 : 2);
      expect(attacks).toHaveLength(loops.length);
      for (const voice of loops) expect(voice.stop).toHaveBeenCalledOnce();
      expect(run.finish().map((e) => e.grade)).toEqual(Array(3).fill("exactPlus"));
    });
  }

  it("merges assisted sustains and seeks into a loop without retriggering its head", async () => {
    const { voices, context, audio, clock } = instruments();
    await audio.prepare();
    const c = compilePlayChart(chart(
      hold(), hold("h2", 2, 1, T, 1_500_000),
      sky(segment("a", T, 1_500_000), segment("b", 1_500_000, 2_500_000)),
    ), { mode: "auto", range: { startUs: T, endUs: 2_250_000 } });
    audio.start(clock, c, DEFAULT_PLAYTEST);
    const loops = voices.filter((node) => node.loop);
    expect(loops.map((node) => node.buffer?.kind)).toEqual(["hold", "sky-area"]);
    for (const loop of loops) {
      expect(loop.start).toHaveBeenCalledWith(10);
      expect(loop.stop).toHaveBeenCalledWith(11.25);
    }
    const resume = new ChartClock(20, 1_250_000, { ...settings, inputOffsetUs: 300_000 });
    context.currentTime = 19.9;
    const firstCount = voices.length;
    audio.start(resume, c, DEFAULT_PLAYTEST, true);
    const resumed = voices.slice(firstCount);
    expect(resumed.filter((v) => v.loop)).toHaveLength(2);
    for (const loop of resumed.filter((v) => v.loop)) {
      expect(loop.start).toHaveBeenCalledWith(20);
      expect(loop.stop).toHaveBeenCalledWith(21);
    }
    expect(resumed.some((v) => v.buffer?.kind === "sky" || v.buffer?.kind === "floor")).toBe(false);
  });
  it.each([9_999, 10_000, 10_001])("uses a strictly greater-than 10 ms gap for the same attack at %i µs", async (gap) => {
    const { voices, context, audio } = instruments();
    await audio.prepare();
    const rate = 2;
    const clock = new ChartClock(10, T, { ...settings, rate, audioOffsetUs: 99_000 });
    const run = new PlaySession(compilePlayChart(chart(tap(), tap("b", 2, 1, T + gap * rate)), { rate }));
    audio.start(clock, run.chart, { ...DEFAULT_PLAYTEST, audioOffsetUs: 99_000 });
    run.feed([down(), down(T + gap * rate, 2)]);
    audio.hits(run.advance(T), T, rate);
    context.currentTime += gap / T;
    audio.hits(run.advance(T + gap * rate), T + gap * rate, rate);
    expect(run.state.score.counts.exactPlus).toBe(2);
    expect(voices).toHaveLength(gap > 10_000 ? 2 : 1);
  });
  it("keeps a future assisted onset audible when a negative compensation has already scored it", async () => {
    const { voices, context, audio } = instruments();
    await audio.prepare();
    const clock = new ChartClock(10, 700_000, { ...settings, inputOffsetUs: -300_000 });
    const run = new PlaySession(compilePlayChart(chart(tap()), { mode: "sky" }));
    audio.start(clock, run.chart, DEFAULT_PLAYTEST);
    audio.hits(run.advance(T), T, 1);
    expect(voices).toHaveLength(0);
    context.currentTime = 10.2;
    audio.schedule(run.chart);
    audio.schedule(run.chart);
    expect(voices).toHaveLength(1);
    expect(voices[0].start.mock.calls[0][0]).toBeCloseTo(10.3);
  });
  it("schedules the metronome at a slow boundary and across a BPM change without replaying manual hits", async () => {
    const { voices, context, audio } = instruments();
    await audio.prepare();
    const clock = new ChartClock(10, 0, { ...settings, rate: 0.5 });
    const source = chart(tap());
    source.baseTiming.bpmMicro = 30_000_000;
    source.events.push({ type: "tempo", id: "b", timeUs: T, bpmMicro: 120_000_000, beats: source.baseTiming.beats });
    const c = compilePlayChart(source, { rate: 0.5, range: { startUs: 0, endUs: 1_750_000 } });
    audio.start(clock, c, { ...DEFAULT_PLAYTEST, metronome: true });
    for (const t of [10, 11.9, 12.4, 12.45, 13.45]) {
      context.currentTime = t;
      audio.schedule(c);
    }
    expect(voices.map((v) => v.start.mock.calls[0][0])).toEqual([10, 12.5]);
    expect(voices.every((node) => node.buffer?.kind === "tick" && node.playbackRate.value === 1.35)).toBe(true);
    audio.stop();
    audio.schedule(c);
    expect(audio.voiceCount).toBe(0);
  });
});
