import { afterEach, describe, expect, it, vi } from "vitest";
import { compilePlayChart, DEMO_RULES, PLAYTEST_RULES, PlaySession, replay, type InputRecording } from "../src/core/playtest";
import type { NoteV1 } from "../src/core/types";
import { PlayAudio } from "../src/playtest/audio";
import { practiceChart, type PracticePlan, type PracticeSource } from "../src/playtest/practice";
import { DEFAULT_PLAYTEST, type PlaytestPreferences } from "../src/playtest/preferences";
import { PointerSampler } from "../src/playtest/pointer";
import { PlayRunner } from "../src/playtest/runner";
import { FeedbackState } from "../src/components/playtest/feedbackState";
import { skyAreaBoundsAt } from "../src/core/skyArea";
import { chart, flick, hold, point, rng, segment, sky, T, tap } from "./helpers/playtest";

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The synthetic output clock is independent of the animation queue. A draw
// may occur zero, one or many times after a given DOM timestamp.
function device(
  notes: NoteV1[], preferences: Partial<PlaytestPreferences> = {},
  options: Partial<PracticePlan> = {}, recording?: InputRecording,
) {
  let now = 5_000;
  let serial = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(++serial, cb);
    return serial;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const context = Object.assign(new EventTarget(), {
    currentTime: 5, state: "running", baseLatency: 0.01, outputLatency: 0.02,
    getOutputTimestamp: () => ({ contextTime: context.currentTime, performanceTime: now }),
    resume: vi.fn(() => Promise.resolve()),
    createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    createWaveShaper: () => ({ connect() {}, disconnect() {} }),
    createBufferSource: vi.fn(() => ({
      buffer: undefined as { kind?: string } | undefined, playbackRate: { value: 1 }, loop: false,
      start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), connect: vi.fn(), onended: null,
    })),
  });
  const audio = new PlayAudio({ context: context as unknown as AudioContext, music: { duration: 2 } as AudioBuffer },
    async (_, kind) => ({ kind } as unknown as AudioBuffer));
  const host = document.createElement("div");
  host.tabIndex = -1;
  document.body.appendChild(host);
  const source: PracticeSource = {
    chart: practiceChart({ ...chart(...notes), chartId: "devices" }, preferences.mirror ?? false),
    title: "", rate: 1, chartSpeed: 5, missingAudio: false, positionUs: 0, durationUs: 2 * T,
  };
  const plan: PracticePlan = {
    label: "", whole: true, repeat: false, range: { startUs: 0, endUs: 2 * T + 1 },
    chartSpeed: 5, rate: 1,
    prefs: { ...DEFAULT_PLAYTEST, prerollUs: 0, pointerMode: "absolute", ...preferences }, ...options,
  };
  const view = {
    paint: vi.fn(), cursor: vi.fn(), notify: vi.fn(), error: vi.fn(),
    bounds: vi.fn(() => ({ left: 0, right: 1000, fitScale: 1 })),
  };
  const run = new PlayRunner(source, plan, audio, host, view, recording);
  cleanup.push(() => { run.dispose(); host.remove(); });
  function at(ms: number) {
    now = ms;
    context.currentTime = ms / 1000;
  }
  function frame(ms: number) {
    at(ms);
    const callbacks = Array.from(frames.values());
    frames.clear();
    for (const cb of callbacks) cb(now);
  }
  function key(code: string, down = true, timeStamp = now, options: KeyboardEventInit = {}) {
    const e = new KeyboardEvent(down ? "keydown" : "keyup", { code, cancelable: true, ...options });
    Object.defineProperty(e, "timeStamp", { value: timeStamp });
    window.dispatchEvent(e);
    return e;
  }
  function pointer(type: string, sample: Record<string, unknown> = {}) {
    const e = new MouseEvent(type);
    for (const [key, value] of Object.entries({ pointerType: "mouse", timeStamp: now, ...sample })) {
      Object.defineProperty(e, key, { value });
    }
    window.dispatchEvent(e);
  }
  const voices = () => context.createBufferSource.mock.results.map((r) => r.value);
  return { run, view, audio, context, host, at, frame, frames, key, pointer, voices };
}

function lockAPI() {
  let locked: HTMLElement | null = null;
  const exit = vi.fn(() => set(null));
  function set(element: HTMLElement | null) {
    locked = element;
    document.dispatchEvent(new Event("pointerlockchange"));
  }
  Object.defineProperties(document, {
    pointerLockElement: { configurable: true, get: () => locked },
    exitPointerLock: { configurable: true, value: exit },
  });
  cleanup.push(() => {
    Reflect.deleteProperty(document, "pointerLockElement");
    Reflect.deleteProperty(document, "exitPointerLock");
  });
  return { set, exit };
}

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("rapid Field motion on the output clock", () => {
  const sweep = segment("cross", T, T + 12_000, point(100_000, 40_000), point(900_000, 40_000));
  const after = segment("stop", sweep.endUs, sweep.endUs + 100_000, sweep.end);

  it.each([0.5, 1, 1.25, 2])("keeps the live contact at the rendered cross-section at %f×", async (rate) => {
    const { run, frame } = device([sky(sweep, after)], {}, { rate });
    await run.start();
    const feedback = new FeedbackState();
    frame(5025 + 1006 / rate);
    feedback.sample(run);
    const [active, status] = [...feedback.contacts][0];
    expect(active.id).toBe("cross");
    const centerAt = (t: number) => {
      const { left, right } = skyAreaBoundsAt(active, t);
      return (left + right) / 2;
    };
    expect(centerAt(run.displayUs)).toBeCloseTo(0.5, 9);
    expect(centerAt(status.timeUs)).toBeCloseTo(0.5, 9);
    expect(status).toMatchObject({ inside: true, linked: true });
    frame(5025 + 1012 / rate);
    feedback.sample(run);
    expect([...feedback.contacts.keys()].map((s) => s.id)).toEqual(["stop"]);
    expect([...feedback.contacts.values()][0]).toMatchObject({ linked: true, inside: false });
  });

  it.each([1, 1_000, 2_000])("bridges a %i µs visual seam and shows only the forced portion of later turns", async (gap) => {
    const left = point(100_000, 120_000);
    const a = segment("a", T, T + 200_000, left);
    const b = segment("b", a.endUs + gap, T + 215_000, left, point());
    const c = segment("c", b.endUs, T + 670_000);
    const d = segment("d", c.endUs, T + 800_000);
    const parallel = segment("safe", T, T + 750_000);
    const next = new Map([[a, b], [b, c], [c, d]]);
    const { run, frame } = device([sky(a, b, c, d), sky(parallel)]);
    const feedback = new FeedbackState();
    await run.start();
    frame(6225);
    feedback.sample(run, next);
    expect([...feedback.lockedUntil]).toEqual([[a, T + 650_000], [b, T + 650_000], [c, T + 650_000]]);
    expect(feedback.contacts.get(a)?.safety.remainingForcedMissUs).toBe(450_000);
    expect(feedback.contacts.has(b)).toBe(false);
    expect(feedback.areas.get(parallel)).toBe(0);
    const count = run.session.state.events.length;
    frame(6225 + (gap - 1) / 1_000);
    feedback.sample(run, next, b.endUs);
    expect([...feedback.lockedUntil.keys()]).toEqual([a, b]);
    expect(run.session.state.events.length).toBe(count);
    frame(6225 + gap / 1_000);
    feedback.sample(run, next);
    expect([...feedback.lockedUntil.keys()]).toEqual([b, c]);
    expect(feedback.contacts.get(b)?.safety.remainingForcedMissUs).toBe(450_000 - gap);
    frame(6674.999);
    feedback.sample(run, next);
    expect(feedback.lockedUntil.get(c)).toBe(T + 650_000);
    expect(feedback.contacts.get(c)?.safety.remainingForcedMissUs).toBe(1);
    frame(6675);
    feedback.sample(run, next);
    expect(feedback.lockedUntil.size).toBe(0);
    expect(feedback.contacts.get(c)).toMatchObject({ inside: true, linked: true });
    expect(feedback.areas.get(c)).toBe(0);
  });

  it("applies explicit input and picture offsets independently, without a hidden frame delay", async () => {
    const { run, frame } = device([sky(sweep)], { inputOffsetUs: 3_000, visualOffsetUs: -2_000 });
    await run.start();
    frame(6034);
    expect(run.positionUs).toBe(T + 9_000);
    expect(run.displayUs).toBe(T + 7_000);
    expect(run.session.timeUs).toBe(T + 6_000);
  });
});

describe("DOM input to the audio-clock playtest", () => {
  it("uses all six physical lanes and permits an alternate key while rejecting shortcuts, IME and repeats", async () => {
    const bindings = DEFAULT_PLAYTEST.bindings.map((codes) => codes.slice());
    bindings[2].push("KeyK");
    const { run, key, at, voices, audio, frames } = device(bindings.map((_, i) => tap(String(i), i)), { bindings });
    await run.start();
    at(6025);
    expect(key("KeyS", true, 6025, { ctrlKey: true }).defaultPrevented).toBe(true);
    key("KeyA", true, 6025, { isComposing: true });
    key("KeyS", true, 6025, { altKey: true });
    key("KeyF", true, 6025, { metaKey: true });
    key("KeyD", true, 6025, { repeat: true });
    expect(run.session.inputs).toHaveLength(0);
    for (const [code] of bindings) key(code, true, 6025, { shiftKey: true });
    key("KeyD");
    key("KeyK");
    expect(run.session.state.events.map((e) => e.lane)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(run.session.state.score.counts.exactPlus).toBe(6);
    expect(run.session.inputs).toHaveLength(7);
    expect(run.controls.heldMask).toBe(63);
    expect(run.session.state.ground.held[2]).toBe(2);
    key("KeyS", false, 6025, { ctrlKey: true });
    expect(run.session.state.ground.held[2]).toBe(1);
    key("KeyK", false);
    expect(run.controls.heldMask).toBe(59);
    expect(voices().map((v) => v.buffer?.kind)).toEqual([undefined, "side", "floor"]);
    run.dispose();
    expect(audio.voiceCount).toBe(0);
    expect(frames.size).toBe(0);
    expect(key("Space").defaultPrevented).toBe(false);
  });

  it("revises a past miss from a delayed epoch timestamp at half speed without replaying stale audio", async () => {
    const { run, key, frame, voices } = device([tap()], {
      audioOffsetUs: 100_000, inputOffsetUs: 35_000, visualOffsetUs: -20_000,
    }, { whole: false, rate: 0.5, chartSpeed: 12 });
    await run.start();
    frame(7310);
    expect(run.session.state.events[0].grade).toBe("break");
    expect(run.displayUs).toBe(1_132_500);
    key("KeyA", true, performance.timeOrigin + 7060);
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", errorUs: 0, decidedUs: T });
    expect(run.session.revisions).toBe(1);
    expect(voices()).toHaveLength(1);
    expect(voices()[0].playbackRate.value).toBe(0.5);
    expect(voices()[0].start.mock.calls[0][1]).toBeCloseTo(0.05);
    frame(9400);
    expect(run.phase).toBe("practice");
    expect(run.result?.clockSource).toBe("output");
    expect(run.result?.recording.settings).toMatchObject({ inputOffsetUs: 35_000, chartSpeed: 12, rate: 0.5 });
  });

  it("re-primes sustained input through repeated focus loss without spending fresh taps or swipes", async () => {
    const notes = [hold(), tap("tap", 2, 1, 1_100_000), flick("f", "right", 1_100_000)];
    const { run, audio, view, at, key, frame, pointer } = device(notes);
    await run.start();
    at(6025);
    key("KeyA");
    at(6075);
    window.dispatchEvent(new Event("blur"));
    expect(run.phase).toBe("paused");
    expect(run.positionUs).toBe(1_050_000);
    expect(audio.voiceCount).toBe(0);
    expect(run.controls.heldMask).toBe(0);
    run.resume();
    await settled();
    frame(6700);
    key("KeyA");
    window.dispatchEvent(new Event("blur"));
    expect(run.phase).toBe("paused");
    expect(run.positionUs).toBe(1_050_000);
    run.resume();
    await settled();
    at(7100);
    key("KeyA");
    key("KeyS");
    pointer("pointermove", { clientX: 750 });
    view.paint.mockClear();
    frame(7100);
    expect(view.paint).toHaveBeenCalledOnce();
    expect(run.phase).toBe("resuming");
    expect(run.controls.heldMask).toBe(6);
    expect(run.controls.x).toBe(750_000);
    expect(run.session.inputs.map((event) => event.kind)).toEqual(["down", "reset"]);
    frame(7735);
    expect(run.session.inputs.at(-1)).toMatchObject({ kind: "prime", x: 750_000, timeUs: 1_050_001 });
    expect(run.session.state.ground.held[1]).toBe(1);
    expect(run.session.state.ground.held[2]).toBe(1);
    expect(run.session.state.events).toHaveLength(1);
    at(7775);
    key("KeyS", false);
    key("KeyS");
    expect(run.session.state.events.find((e) => e.target.noteId === "tap")?.errorUs).toBe(0);
    frame(9150);
    expect(run.phase).toBe("results");
    expect(run.session.state.events.filter((e) => e.target.family === "hold").every((e) => e.grade === "exactPlus")).toBe(true);
    expect(run.session.state.events.find((e) => e.target.family === "flick")?.reason).toBe("no-motion");
    const playback = device(notes, {}, {}, run.result!.recording);
    await playback.run.start();
    playback.frame(6025);
    playback.key("KeyS");
    playback.pointer("pointermove", { clientX: 0 });
    playback.run.pause();
    playback.run.resume();
    await settled();
    playback.frame(8400);
    expect(playback.run.result?.replaying).toBe(true);
    expect(playback.run.session.inputs).toEqual(run.session.inputs);
    expect(playback.run.session.state.events).toEqual(run.session.state.events);
  });

  it("judges the first post-resume key even if the next animation frame is late", async () => {
    const { run, at, key } = device([tap()]);
    await run.start();
    at(5925);
    run.pause();
    run.resume();
    await settled();
    at(7050);
    key("KeyA");
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", errorUs: 0 });
  });

  it("corrects a delayed pre-resume mouse batch without absorbing a later keyboard hit into the held state", async () => {
    const { run, at, key, frame, pointer } = device([tap()]);
    await run.start();
    at(5925);
    run.pause();
    run.resume();
    await settled();
    at(7050);
    key("KeyA");
    expect(run.session.state.events[0].grade).toBe("exactPlus");
    pointer("pointermove", { getCoalescedEvents: () => [
      { timeStamp: 6948, clientX: 760 }, { timeStamp: 6949, clientX: 750 },
    ] });
    frame(7060);
    expect(run.session.inputs.filter((input) => input.kind === "prime")).toEqual([
      { kind: "prime", timeUs: 900_001, keys: [], x: 750_000 },
    ]);
    expect(run.session.state.x).toBe(750_000);
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", errorUs: 0 });
    expect(run.session.state.ground.held[1]).toBe(1);
  });

  it("keeps a post-resume swipe distinct from a delayed key release in the count-in", async () => {
    const { run, at, key, frame, pointer } = device([flick()]);
    await run.start();
    at(5925);
    run.pause();
    run.resume();
    await settled();
    at(6500);
    key("KeyA");
    at(7050);
    pointer("pointermove", { clientX: 750 });
    frame(7055);
    key("KeyA", false, 6949);
    frame(7060);
    expect(run.session.inputs.filter((input) => input.kind === "prime")).toEqual([
      { kind: "prime", timeUs: 900_001, keys: [], x: 500_000 },
    ]);
    expect(run.session.state.x).toBe(750_000);
    expect(run.session.state.ground.held[1]).toBe(0);
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", errorUs: 0 });
  });

  it.each(["absolute", "relative"] as const)("repairs the %s path when an earlier mouse packet arrives in a later DOM event", async (pointerMode) => {
    const lock = lockAPI();
    const notes = [flick("right", "right", T, 200_000, 40_000), tap("late", 4, 1, 1_800_000)];
    const { run, host, at, key, frame, pointer } = device(notes, { pointerMode });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    if (pointerMode === "relative") lock.set(host);
    // A fast return from 10% to 85% actually crosses 20%. Without the
    // delayed outbound packet a gesture from the centre misses this target.
    at(6027);
    key("KeyS", true, 6024.5);
    pointer("pointerrawupdate", { timeStamp: 6025, clientX: 850, movementX: 1500 });
    frame(6240);
    expect(run.session.state.events[0]?.grade).toBe("break");
    pointer("pointerrawupdate", { timeStamp: 6024, clientX: 100, movementX: -800 });
    frame(6242);
    expect(run.session.state.x).toBe(850_000);
    expect(run.session.state.rawX).toBe(850_000);
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", target: { family: "flick" } });
    pointer("pointerrawupdate", { clientX: 650, movementX: -400 });
    frame(6250);
    const path = run.session.inputs.filter((e) => e.kind === "move");
    expect(path.map(({ x, dx }) => [x, dx])).toEqual([[100_000, -400_000], [850_000, 750_000], [650_000, -200_000]]);
    frame(7400);
    const recorded = run.result!.recording;
    const copy = replay(run.session.chart, recorded);
    expect(copy.finish()).toEqual(run.session.state.events);
  });

  it.each([false, true])("rounds a subpixel reversal at the 0.001 Flick boundary in device order (delayed %s)", async delayed => {
    const lock = lockAPI();
    const { run, host, view, at, frame, pointer } = device([flick()], { pointerMode: "relative", sensitivity: .5 });
    view.bounds.mockReturnValue({ left: 0, right: 1000, fitScale: 1920 / 1439 });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    lock.set(host);
    const samples = [{ movementX: -4, timeStamp: 6024 }, { movementX: 3, timeStamp: 6025 }];
    at(6026);
    for (const e of delayed ? samples.reverse() : samples) pointer("pointerrawupdate", e);
    frame(6240);
    expect(run.session.inputs).toMatchObject([
      { x: 498_666, dx: -1334 }, { x: 499_666, dx: 1000 },
    ]);
    expect(run.session.state.events[0].grade).toBe("break");
  });

  it.each([.05, .5, 1, 1.37, 5])("matches a chronological locked cursor at sensitivity %f after shuffled reversals and resizes", async sensitivity => {
    const lock = lockAPI();
    const notes = [sky(segment("small", 800_000, 1_600_000, point(500_000, 80_000))),
      ...Array.from({ length: 32 }, (_, i) => flick(String(i), i % 2 ? "left" : "right", T + i * 12_000))];
    const { run, host, view, at, frame, pointer } = device(notes, { pointerMode: "relative", sensitivity });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    lock.set(host);
    const reference = new PlaySession(run.session.chart);
    const sampler = new PointerSampler(sensitivity);
    const random = rng(523);
    const packets = Array.from({ length: 800 }, (_, i) => {
      const bounds = { left: 0, right: 1000, fitScale: 1920 / [1439, 1366, 1024, 1920, 2560][Math.floor(i / 160)] };
      const jump = i === 495 ? 2600 : i === 496 ? -2600 : 0;
      const movementX = Math.floor(random() * 7) - 3 + jump;
      const timeStamp = 5825 + i;
      const sample = { clientX: 0, movementX, timeStamp };
      reference.push(sampler.sample(sample, (timeStamp - 5025) * 1000, timeStamp * 1000, true, bounds)!);
      return { sample, bounds, order: i + random() * 56 };
    });
    at(6700);
    packets.sort((a, b) => a.order - b.order).forEach(({ sample, bounds }, i) => {
      view.bounds.mockReturnValue(bounds);
      pointer("pointerrawupdate", sample);
      if (i % 40 === 39) frame(6700 + i / 10);
    });
    frame(7450);
    expect(run.result!.recording.inputs).toEqual(reference.inputs);
    expect(run.session.state.events).toEqual(reference.finish());
    expect(replay(run.session.chart, JSON.parse(JSON.stringify(run.result!.recording))).finish())
      .toEqual(reference.state.events);
    expect(run.session.state.rawX).toBe(sampler.rawX);
  });

  it.each(["absolute", "relative"] as const)("matches chronological %s samples after shuffled batches and overshoots", async (pointerMode) => {
    const lock = lockAPI();
    const notes = [flick("left", "left"), flick("right", "right", 1_050_000), sky(segment())];
    const { run, host, at, frame, pointer } = device(notes, { pointerMode });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    if (pointerMode === "relative") lock.set(host);
    const reference = new PlaySession(run.session.chart);
    const random = rng(471293);
    let raw = 500;
    const clip = (x: number) => Math.max(0, Math.min(1000, x));
    const packets = Array.from({ length: 150 }, (_, i) => {
      const clientX = Math.floor(random() * 1500) - 250;
      const movementX = 2 * (clientX - raw);
      const timeStamp = 5900 + 2 * i;
      const relative = pointerMode === "relative";
      reference.push({
        kind: "move", timeUs: (timeStamp - 5025) * 1000, deviceUs: timeStamp * 1000,
        x: clip(clientX) * 1000,
        dx: relative ? movementX * 500 : (clip(clientX) - clip(raw)) * 1000,
        ...(relative && clientX !== clip(clientX) ? { rawX: clientX * 1000 } : {}),
      });
      raw = clientX;
      return { timeStamp, clientX, movementX, delivery: i + random() * 42 };
    });
    at(6200);
    packets.sort((a, b) => a.delivery - b.delivery).forEach((packet, i) => {
      pointer("pointerrawupdate", packet);
      if (i % 13 === 12) frame(6200 + i);
    });
    frame(7400);
    expect(run.result!.recording.inputs).toEqual(reference.inputs);
    expect(run.session.state.events).toEqual(reference.finish());
    expect(run.session.state.skySeeds).toEqual(reference.state.skySeeds);
  });

  it("keeps transient pointer batches ordered and distinct from the aggregate, even if raw delivery stops", async () => {
    const { run, at, frame, pointer } = device([flick(), sky(segment())]);
    await run.start();
    at(6030);
    pointer("pointerrawupdate", {
      getCoalescedEvents: () => [{ clientX: 570, timeStamp: 6025 }, { clientX: 410, timeStamp: 6024 }],
    });
    pointer("pointermove", { clientX: 555 });
    expect(run.session.pending).toBe(2);
    pointer("pointermove", { clientX: 520 });
    pointer("pointermove", { pointerType: "pen", clientX: 0 });
    frame(6030);
    expect(run.session.inputs.map((e) => e.timeUs)).toEqual([999_000, T, 1_005_000]);
    expect(run.session.state.x).toBe(520_000);
    expect(run.maxPending).toBe(3);
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", target: { family: "flick" } });
    pointer("pointercancel");
    expect(run.phase).toBe("paused");
    expect(run.controls.source).toBe("pointerrawupdate + pointermove");
  });
});

describe("playtest input ownership and round boundaries", () => {
  it.each(["relative", "absolute"] as const)("moves the %s indicator synchronously once per batch and scores all samples", async pointerMode => {
    const lock = lockAPI();
    const { run, host, at, frame, pointer, view } = device([flick("f", "right", T, 780_000, 20_000)],
      { pointerMode });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    if (pointerMode === "relative") lock.set(host);
    const before = view.paint.mock.calls.length;
    // Both batches arrive together. Only the last two move samples are new.
    at(6028);
    pointer("pointerrawupdate", { getCoalescedEvents: () => [
      { timeStamp: 6026, clientX: 300, movementX: -1000 },
      { timeStamp: 6024, clientX: 530, movementX: 60 },
      { timeStamp: 6025, clientX: 800, movementX: 540 },
    ] });
    expect(view.cursor.mock.calls).toEqual([[300_000]]);
    expect(run.session.pending).toBe(3);
    expect(run.session.state.x).toBe(500_000);
    expect(view.paint).toHaveBeenCalledTimes(before);
    pointer("pointermove", { getCoalescedEvents: () => [
      { timeStamp: 6025, clientX: 800, movementX: 540 },
      { timeStamp: 6026, clientX: 300, movementX: -1000 },
      { timeStamp: 6027, clientX: 280, movementX: -40 },
      { timeStamp: 6028, clientX: 470, movementX: 380 },
    ] });
    expect(view.cursor.mock.calls).toEqual([[300_000], [470_000]]);
    expect(run.session.pending).toBe(5);
    frame(6030);
    expect(run.session.state.x).toBe(470_000);
    expect(run.session.state.events[0]).toMatchObject({ grade: "exactPlus", evidenceUs: T });
    frame(7450);
    expect(replay(run.chart, run.result!.recording).finish()).toEqual(run.session.state.events);
  });

  it("keeps a late absolute sample in judgement without snapping the live cursor back", async () => {
    const { run, at, frame, pointer, view } = device([flick()]);
    await run.start();
    at(6040);
    pointer("pointerrawupdate", { clientX: 650 });
    pointer("pointerrawupdate", { timeStamp: 6020, clientX: 320 });
    expect(view.cursor.mock.calls).toEqual([[650_000]]);
    frame(6050);
    expect(run.session.state.x).toBe(650_000);
    expect(run.session.inputs).toMatchObject([{ x: 320_000 }, { x: 650_000 }]);
    run.pause();
    pointer("pointermove", { clientX: 900 });
    expect(view.cursor).toHaveBeenCalledTimes(1);
    run.resume();
    await settled();
    at(6200);
    pointer("pointermove", { clientX: 780 });
    expect(view.cursor).toHaveBeenLastCalledWith(780_000);
    expect(run.phase).toBe("resuming");
    frame(7300);
    expect(run.session.state.x).toBe(780_000);
    run.dispose();
    pointer("pointermove", { clientX: 110 });
    expect(view.cursor).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("requests raw movement only for enabled relative control (%s)", async (enabled) => {
    const lock = lockAPI();
    const { run, host } = device([flick()], { pointerMode: "relative", unadjustedMovement: enabled });
    const acquire = vi.fn(async (_opts?: PointerLockOptions) => {});
    host.requestPointerLock = acquire;
    await run.start();
    expect(acquire.mock.calls).toEqual(enabled ? [[{ unadjustedMovement: true }]] : [[]]);
    lock.set(host);
    expect(run.controls.rawLock).toBe(enabled);
  });

  it("falls back to normal pointer lock if unadjusted movement is unsupported, even with a stray error event", async () => {
    const lock = lockAPI();
    const { run, host, pointer, view } = device([flick()], { pointerMode: "relative" });
    const acquire = vi.fn(async (opts?: PointerLockOptions) => {
      if (opts?.unadjustedMovement) throw new DOMException("unsupported", "NotSupportedError");
    });
    host.requestPointerLock = acquire;
    await run.start();
    document.dispatchEvent(new Event("pointerlockerror"));
    expect(acquire.mock.calls).toEqual([[{ unadjustedMovement: true }], []]);
    expect(run.controls.absoluteFallback).toBe(false);
    pointer("pointermove", { clientX: 250 });
    expect(view.cursor).not.toHaveBeenCalled();
    lock.set(host);
    expect(run.controls.rawLock).toBe(false);
    pointer("pointerrawupdate", { movementX: 160 });
    expect(view.cursor).toHaveBeenCalledWith(580_000);
  });

  it("never retries a denied lock or a disposed request", async () => {
    const { host, run } = device([], { pointerMode: "relative" });
    const deny = vi.fn(async () => { throw new DOMException("denied", "NotAllowedError"); });
    host.requestPointerLock = deny;
    await run.start();
    expect(deny).toHaveBeenCalledOnce();
    expect(run.controls.absoluteFallback).toBe(true);
    run.pause();
    let reject!: (e: Error) => void;
    const delayed = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    host.requestPointerLock = delayed;
    run.resume();
    run.dispose();
    reject(new DOMException("unsupported", "NotSupportedError"));
    await settled();
    expect(delayed).toHaveBeenCalledOnce();
  });

  it("waits for lock, preserves overshoot, and pauses when pointer lock is released", async () => {
    const lock = lockAPI();
    const { run, host, pointer, frame } = device([flick()], { pointerMode: "relative" });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    pointer("pointermove", { clientX: 0 });
    expect(run.session.inputs).toHaveLength(0);
    lock.set(host);
    pointer("pointerrawupdate", { movementX: 0 });
    pointer("pointermove", { movementX: 1200 });
    pointer("pointerrawupdate", { movementX: -100 });
    pointer("pointermove", { movementX: -100 });
    frame(5100);
    expect(run.session.inputs).toHaveLength(2);
    expect(run.session.state.rawX).toBe(1_050_000);
    expect(run.session.state.x).toBe(T);
    lock.set(null);
    expect(run.phase).toBe("paused");
    expect(run.controls.locked).toBe(false);
    expect(lock.exit).not.toHaveBeenCalled();
  });

  it("releases a delayed lock after disposal and falls back to absolute input on rejection", async () => {
    const lock = lockAPI();
    const abandoned = device([], { pointerMode: "relative" });
    let release!: () => void;
    abandoned.host.requestPointerLock = () => new Promise<void>((resolve) => { release = resolve; });
    await abandoned.run.start();
    abandoned.run.dispose();
    lock.set(abandoned.host);
    release();
    await settled();
    expect(lock.exit).toHaveBeenCalledOnce();
    const { run, host, pointer, frame } = device([flick()], { pointerMode: "relative" });
    host.requestPointerLock = () => Promise.reject(new Error("denied"));
    await run.start();
    expect(run.controls.absoluteFallback).toBe(true);
    pointer("pointermove", { clientX: 250 });
    frame(5300);
    expect(run.session.state.x).toBe(250_000);
    frame(7300);
    expect(run.result?.recording.settings.pointerMode).toBe("absolute");
  });

  it("does not release a new lock when an obsolete request resolves on the same host", async () => {
    const lock = lockAPI();
    const { run, host, pointer, frame } = device([flick()], { pointerMode: "relative" });
    let release!: () => void;
    host.requestPointerLock = () => new Promise<void>((resolve) => { release = resolve; });
    await run.start();
    run.pause();
    host.requestPointerLock = () => Promise.resolve();
    run.resume();
    await settled();
    lock.set(host);
    release();
    await settled();
    expect(lock.exit).not.toHaveBeenCalled();
    expect(run.controls.locked).toBe(true);
    frame(6100);
    pointer("pointerrawupdate", { movementX: 10 });
    frame(6110);
    expect(run.session.state.x).toBe(505_000);
    run.dispose();
    run.dispose();
    expect(lock.exit).toHaveBeenCalledOnce();
  });

  it("retains diagnostics across a change from locked raw input to unlocked fallback after a pause", async () => {
    const lock = lockAPI();
    const { run, host, pointer, frame } = device([flick()], { pointerMode: "relative" });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    lock.set(host);
    frame(5300);
    pointer("pointerrawupdate", { movementX: 10 });
    run.pause();
    host.requestPointerLock = () => Promise.reject(new Error("lock unavailable"));
    run.resume();
    await settled();
    frame(6400);
    pointer("pointermove", { clientX: 250 });
    frame(8400);
    expect(run.result?.recording.settings.pointerMode).toBe("relative + absolute");
    expect(run.result?.pointerSource).toBe("pointerrawupdate + pointermove");
    expect(run.result?.session.state.x).toBe(250_000);
  });

  it("drops stale asynchronous starts and leaves no voices, keys or frames on device suspension or failure", async () => {
    const { run, context, key, audio, frames, view } = device([tap()]);
    let reject!: (reason: Error) => void;
    context.resume.mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
    const stale = run.start();
    for (let i = 0; i < 10; i++) key("F9");
    await settled();
    reject(new Error("stale"));
    await stale;
    expect(view.error).not.toHaveBeenCalled();
    expect(audio.voiceCount).toBe(1);
    expect(frames.size).toBe(1);
    context.state = "suspended";
    context.dispatchEvent(new Event("statechange"));
    expect(run.phase).toBe("paused");
    expect(frames.size).toBe(0);
    expect(audio.voiceCount).toBe(0);
    context.resume.mockRejectedValueOnce(new Error("closed"));
    run.resume();
    await settled();
    expect(view.error).toHaveBeenCalledWith("closed");
    expect(key("KeyS").defaultPrevented).toBe(false);
    expect(frames.size).toBe(0);
    expect(audio.voiceCount).toBe(0);
  });

  it("handles suspension during startup, then releases the graph if rendering fails", async () => {
    const { run, context, key, audio, view, frames } = device([tap()]);
    context.state = "suspended";
    await run.start();
    expect(run.phase).toBe("paused");
    expect(audio.voiceCount).toBe(0);
    expect(frames.size).toBe(0);
    context.state = "running";
    view.paint.mockImplementationOnce(() => { throw new Error("renderer unavailable"); });
    run.resume();
    await settled();
    expect(view.error).toHaveBeenCalledWith("renderer unavailable");
    expect(frames.size).toBe(0);
    expect(audio.voiceCount).toBe(0);
    expect(key("KeyA").defaultPrevented).toBe(false);
  });

  it("uses the retail aggregate ceiling for live and round points while keeping the legacy Demo distinction", async () => {
    const { run, key, frame, at } = device([tap(), tap("b", 2), tap("c", 3)]);
    await run.start();
    at(6025);
    key("KeyA");
    frame(7300);
    expect(run.result?.recording.rules).toBe(PLAYTEST_RULES);
    expect(run.session.state.score.points).toBe(33_333_335);
    expect(run.result?.rounds[0].points).toBe(33_333_335);
    const demo = new PlaySession(compilePlayChart(run.chart.source, { range: run.chart.range, rules: DEMO_RULES }));
    demo.feed(run.session.inputs);
    demo.finish();
    expect(demo.state.score.points).toBe(33_333_335);
    expect(demo.state.score.resultPoints).toBe(33_333_334);
    expect(run.result?.pointerSource).toBe("未采样");
  });

  it("keeps the physical keyboard order and swipe direction aligned to the mirrored practice copy", async () => {
    const notes = [tap("side", 0), tap("inner", 1), flick("f", "right", T, 300_000)];
    const original = structuredClone(notes);
    const { run, key, frame, at, pointer } = device(notes, { mirror: true });
    await run.start();
    at(5975);
    pointer("pointermove", { clientX: 850 });
    at(6025);
    pointer("pointermove", { clientX: 670 });
    key("Space");
    key("KeyF");
    frame(7300);
    expect(run.session.state.events.map((e) => e.target.noteId)).toEqual(["side", "inner", "f"]);
    expect(run.session.state.score.counts.exactPlus).toBe(3);
    expect(notes).toEqual(original);
    const recording = run.result!.recording;
    expect(recording.settings.mirror).toBe(true);
    const wrong = compilePlayChart(run.chart.source, { range: run.chart.range, mirror: false });
    expect(() => replay(wrong, recording)).toThrow(/回放/);
    const playback = device(notes, { mirror: true }, {}, recording);
    await playback.run.start();
    playback.frame(7300);
    expect(playback.run.session.state.events).toEqual(run.session.state.events);
  });

  it("resets state on a practice loop and uses F8 to stop at the end of the current pass", async () => {
    const { run, frame, at, key, pointer, frames } = device([tap()], {}, {
      whole: false, repeat: true, range: { startUs: T, endUs: T + 1 },
    });
    await run.start();
    at(5025);
    key("KeyA");
    pointer("pointermove", { clientX: 0 });
    frame(5220);
    expect(run.rounds).toHaveLength(1);
    expect(run.controls.heldMask).toBe(0);
    expect(run.controls.x).toBe(500_000);
    expect(run.session.inputs).toHaveLength(0);
    key("KeyA", true, 5025);
    key("KeyA", true, 5220, { repeat: true });
    key("F8", true, 5025);
    key("Escape", true, 5025);
    pointer("pointercancel", { timeStamp: 5025 });
    expect(run.repeat).toBe(true);
    expect(run.phase).toBe("playing");
    key("F8");
    frame(5460);
    expect(run.phase).toBe("practice");
    expect(run.rounds.map((r) => r.breaks)).toEqual([0, 1]);
    expect(frames.size).toBe(0);
    expect(run.result?.recording.inputs).toHaveLength(0);
  });

  it.each([-1, 1])("preserves both ends of complete audio at the maximum signed offset %i s", async (sign) => {
    const { run, frame, voices } = device([tap()], { audioOffsetUs: sign * T, mode: "auto" });
    await run.start();
    const node = voices()[0];
    expect(node.start.mock.calls[0][1]).toBe(0);
    expect(node.stop.mock.calls[0][0] - node.start.mock.calls[0][0]).toBeCloseTo(2);
    frame(7900);
    expect(run.phase).toBe("playing");
    frame(8320);
    expect(run.phase).toBe("results");
    expect(run.result?.session.state.score.counts.exactPlus).toBe(1);
  });

  it.each(["manual", "auto", "ground", "sky"] as const)("expires %s hit effects during delayed audio tails", async (mode) => {
    const { run, frame } = device([tap("last", 1, 1, 2 * T)], { mode, audioOffsetUs: -T, inputOffsetUs: 250_000 });
    await run.start();
    frame(7950);
    expect(run.phase).toBe("playing");
    expect(run.session.timeUs).toBe(run.chart.finishUs);
    expect(run.feedbackUs - run.session.state.events.at(-1)!.decidedUs).toBeGreaterThan(530_000);
    expect(run.feedbackUs).toBe(mode === "auto" ? 2_925_000 : 2_675_000);
    run.pause();
    frame(8450);
    expect(run.feedbackUs).toBe(mode === "auto" ? 2_925_000 : 2_675_000);
  });

  it.each(["absolute", "relative"] as const)("ignores a post-window %s sample before a late final reversal", async pointerMode => {
    const lock = lockAPI();
    const { run, host, frame, at, pointer } = device([flick("last", "right", T, 520_000, 10_000)], { pointerMode },
      { whole: false, range: { startUs: 0, endUs: T + 1 } });
    host.requestPointerLock = () => Promise.resolve();
    await run.start();
    if (pointerMode === "relative") lock.set(host);
    frame(6226);
    expect(run.session.state.events[0].grade).toBe("break");
    at(6245);
    pointer("pointerrawupdate", { timeStamp: 6244, clientX: 100, movementX: -800 });
    pointer("pointerrawupdate", { timeStamp: 6225, clientX: 530, movementX: 60 });
    frame(6260);
    expect(run.phase).toBe("practice");
    expect(run.result!.recording.inputs).toMatchObject([{ kind: "move", timeUs: T + 200_000, x: 530_000, dx: 30_000 }]);
    expect(run.result!.session.state.events[0]).toMatchObject({ grade: "near", errorUs: 200_000 });
  });

  it("accepts the last compensated pointer packet after the visual interval has ended", async () => {
    const { run, frame, pointer } = device([flick()], { inputOffsetUs: 300_000 }, {
      whole: false, range: { startUs: 0, endUs: T + 1 },
    });
    await run.start();
    frame(6530);
    expect(run.phase).toBe("playing");
    pointer("pointermove", { clientX: 580, timeStamp: 6525 });
    frame(6560);
    expect(run.phase).toBe("practice");
    expect(run.result?.session.state.events[0]).toMatchObject({ grade: "near", errorUs: 200_000 });
  });
});

describe("assisted audio and judgement clock alignment", () => {
  for (const mode of ["ground", "sky"] as const) for (const correction of [-300_000, 300_000]) {
    const prefs = { mode, inputOffsetUs: correction };
    it.each([0.5, 1, 2])(mode + " manual with " + correction + " µs correction at %f×", async (rate) => {
      const notes = mode === "ground"
        ? [flick(), sky(segment("s", T, T + 100_000)), tap("manual", 1, 1, T + 800_000)]
        : [hold("h", 1, 1, 100_000), flick("manual", "right", T + 800_000)];
      const { run, voices, frame, at, key, pointer } = device(notes, prefs, { rate });
      await run.start();
      const assisted = 5025 + 1000 / rate;
      const manual = 5025 + 1800 / rate + correction / 1000;
      frame(assisted - 50);
      expect(run.session.state.events).toHaveLength(0);
      const sustained = voices().filter((voice) => voice.loop);
      expect(sustained).toHaveLength(1);
      expect(sustained[0].start.mock.calls[0][0]).toBeCloseTo(assisted / 1000);
      expect(sustained[0].stop.mock.calls[0][0]).toBeCloseTo(assisted / 1000 + 0.1 / rate);
      const attacks = voices().filter((voice) => voice.buffer?.kind === (mode === "ground" ? "flick" : "floor"));
      expect(attacks).toHaveLength(1);
      expect(attacks[0].start.mock.calls[0][0]).toBeCloseTo(assisted / 1000);
      const active = () => run.session.state.sky.size + run.session.state.ground.active.size;
      expect(active()).toBe(0);
      frame(assisted);
      expect(run.positionUs).toBe(T);
      expect(active()).toBe(1);
      expect(run.session.state.events[0]).toMatchObject({
        target: { timeUs: T }, auto: true, decidedUs: T - correction * rate, grade: "exactPlus",
      });
      frame(assisted + 100 / rate);
      expect(active()).toBe(0);
      at(manual);
      if (mode === "ground") key("KeyA");
      else pointer("pointermove", { clientX: 570 });
      frame(manual + 1);
      expect(run.session.state.events.find((e) => !e.auto)).toMatchObject({
        target: { noteId: "manual" }, grade: "exactPlus", errorUs: 0,
      });
      frame(6025 + 2500 / rate);
      expect(run.result?.session.state.score.counts.break).toBe(0);
      expect(run.result?.session.state.score.judged).toBe(run.chart.targets.length);
      const playback = device(notes, prefs, { rate }, run.result!.recording);
      await playback.run.start();
      playback.frame(assisted);
      expect(playback.run.session.state.events[0]).toEqual(run.session.state.events[0]);
      playback.frame(6025 + 2500 / rate);
      expect(playback.run.result?.session.state.events).toEqual(run.session.state.events);
    });

    it(mode + " manual keeps clipped automatic loops on the original negative range with " + correction + " µs", async () => {
      const notes = mode === "ground"
        ? [sky(segment("s", -500_000, 500_000))] : [hold("h", 1, 1, T, -500_000)];
      const { run, voices, frame, key } = device(notes, prefs, {
        rate: 0.75, whole: false, repeat: true, range: { startUs: -100_000, endUs: 100_000 },
      });
      await run.start();
      const active = () => run.session.state.sky.size + run.session.state.ground.active.size;
      expect(active()).toBe(0);
      frame(5025);
      expect(active()).toBe(1);
      expect(run.positionUs).toBe(-100_000);
      const sustained = voices().filter((voice) => voice.loop);
      expect(sustained).toHaveLength(1);
      expect(sustained[0].start.mock.calls[0][0]).toBeCloseTo(5.025);
      expect(sustained[0].stop.mock.calls[0][0]).toBeCloseTo(5.025 + 0.2 / 0.75);
      frame(5300);
      expect(active()).toBe(0);
      frame(5700);
      expect(run.round).toBe(2);
      expect(active()).toBe(0);
      expect(run.session.state.events).toHaveLength(0);
      key("F8");
      frame(6400);
      expect(run.phase).toBe("practice");
      expect(run.rounds.map((r) => r.breaks)).toEqual([0, 0]);
    });
  }
});
