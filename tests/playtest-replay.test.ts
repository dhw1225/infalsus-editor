import { describe, expect, it } from "vitest";
import type { NoteV1 } from "../src/core";
import {
  analyze, automatic, calibrate, compilePlayChart, MODES, PlaySession, pointerIntervals, rank,
  replay, Score, traceFor, type PlayInput,
} from "../src/core/playtest";
import { chart, down, flick, hold, move, point, rng, segment, settings, sky, T, tap, up } from "./helpers/playtest";

function denseRun() {
  const rand = rng(0xc011ab);
  const notes: NoteV1[] = [];
  const inputs: PlayInput[] = [];
  for (let i = 0; i < 100; i++) {
    const t = i * 50_000;
    const lane = 1 + Math.floor(rand() * 3);
    const a = t + Math.floor((rand() - 0.55) * 210_000);
    if (i % 4 === 0) notes.push(hold("h" + i, lane, 2, 668_123, t));
    else notes.push(tap("t" + i, lane, 1, t));
    if (i % 3 === 0) notes.push(flick("f" + i, i % 2 ? "left" : "right", t));
    inputs.push(down(a, lane), up(a + Math.floor(rand() * 240_000), lane));
    if (i % 10 === 0) notes.push(sky(segment("a" + i, t, t + 500_000, point(300_000), point(700_000))));
  }
  let x = T / 2;
  for (let timeUs = 0; timeUs < 5 * T; timeUs += 1_000) {
    const next = Math.round(T * (0.5 + Math.sin(timeUs / 80_000) * (rand() * 0.04 + 0.4)));
    inputs.push(move(timeUs, next, x));
    x = next;
  }
  inputs.push({ kind: "reset", timeUs: 2_400_000 });
  inputs.sort((a, b) => a.timeUs - b.timeUs);
  const compiled = compilePlayChart(chart(...notes), { rate: 0.75 });
  const session = new PlaySession(compiled);
  session.feed(inputs);
  session.finish();
  return { compiled, session, inputs };
}

function digest(s: PlaySession) {
  const { state: e } = s;
  return {
    events: e.events.map(({ target, ...j }) => ({ target: target.index, id: target.noteId,
      segment: target.family === "sky" ? target.span.segment.id : undefined, ...j })),
    score: { ...e.score, accuracy: e.score.accuracy, completion: e.score.completion },
    safety: [...e.skySeeds.values()],
    held: [...e.ground.held], x: e.x, pending: s.pending,
    errors: analyze(e.events).stats,
  };
}

describe("frame independent evaluation and input recording", () => {
  const { compiled, session, inputs } = denseRun();
  const expected = digest(session);
  it.each([30, 60, 90, 120, 144, 165, 240, "random", "50 ms", "100 ms", "200 ms", "2000 ms"] as const)(
    "matches every one-shot decision, safety and combo at %s", (fps) => {
      const rand = rng(10911);
      const run = new PlaySession(compiled);
      let index = 0;
      let t = -300_000;
      let stall = typeof fps === "string" && fps !== "random" ? parseInt(fps) * 1_000 : 0;
      while (t < compiled.finishUs) {
        t += typeof fps === "number" ? Math.round(T / fps) : Math.floor(rand() * 34_000) + 100;
        if (stall && t > T) { t += stall; stall = 0; }
        while (inputs[index]?.timeUs <= t) run.push(inputs[index++]);
        run.advance(t);
        for (const a of run.state.sky.values()) a.at(t, run.state.x);
      }
      expect(run.revisions).toBe(0);
      expect(digest(run)).toEqual(expected);
      expect(run.finish()).toHaveLength(compiled.targets.length);
    });

  it("replays captured physical inputs, recovers from late batches and supports a backwards analysis seek", () => {
    const recording = session.recording(settings);
    expect(recording.settings.rate).toBe(0.75);
    const run = replay(compiled, structuredClone(recording));
    run.finish();
    expect(digest(run)).toEqual(expected);
    run.advance(T);
    expect(run.state.events.length).toBeLessThan(compiled.targets.length);
    run.finish();
    expect(digest(run)).toEqual(expected);
    const late = new PlaySession(compiled);
    late.feed(inputs.slice(200));
    late.advance(3 * T);
    late.feed(inputs.slice(0, 200));
    late.finish();
    expect(late.revisions).toBe(1);
    expect(digest(late)).toEqual(expected);
    for (const bad of [{ chartId: "other" }, { rules: "old" }, { range: { startUs: 11, endUs: T } }]) {
      expect(() => replay(compiled, { ...recording, ...bad })).toThrow(/不匹配/);
    }
  });

  it("corrects a delivered miss using the original timestamp and maintains stable equal timestamps", () => {
    const run = new PlaySession(compilePlayChart(chart(tap(), tap("b", 1, 1, T + 2))));
    run.finish();
    expect(run.state.score.counts.break).toBe(2);
    run.feed([down(T), up(T), down(T)]);
    run.finish();
    expect(run.state.score.counts.exactPlus).toBe(2);
    expect(run.inputs.map((e) => e.kind)).toEqual(["down", "up", "down"]);
    expect(() => run.push(down(0.5))).toThrow(/整数/);
    expect(() => run.push(move(0, -1))).toThrow(/鼠标/);
    expect(() => run.push(up(T, 6))).toThrow(/轨道/);
  });

  it.each(MODES)("marks only the assisted part in %s mode", (mode) => {
    const run = new PlaySession(compilePlayChart(chart(tap(), hold("h", 2), flick(), sky(segment())), { mode }));
    run.push(move(T - 500_000, 0));
    for (const event of run.finish()) {
      const auto = automatic(mode, event.target.family);
      expect(event.auto).toBe(auto);
      expect(event.grade).toBe(auto ? "exactPlus" : "break");
      expect(event.errorUs).toBeUndefined();
    }
    expect(analyze(run.state.events).stats).toBeUndefined();
  });
});

describe("score, aggregate and trajectory analysis", () => {
  it("does a single aggregate ceiling and gives NEAR a continuing combo", () => {
    const s = new Score(3);
    s.add("exactPlus");
    expect(s.points).toBe(33_333_335);
    s.add("near");
    expect(s.points).toBe(50_000_001);
    expect(s.combo).toBe(2);
    s.add("break");
    expect(s.combo).toBe(0);
    expect(s.maxCombo).toBe(2);
    expect(s.accuracy).toBe(0.5);
    expect(s.completion).toBe("Dive Cleared");
    const perfect = new Score(3);
    for (let i = 0; i < 3; i++) perfect.add("exactPlus");
    expect(perfect.points).toBe(100_000_003);
    expect(perfect.completion).toBe("Perfect Dive");
    const link = new Score(2);
    link.add("exact");
    link.add("near");
    expect(link.completion).toBe("Full Link");
    expect(link.points).toBe(75_000_000);
    const fail = new Score(14);
    for (let i = 0; i < 14; i++) fail.add("break");
    expect(fail.completion).toBe("Dive Failed");
    expect(fail.pace).toBe(-1);
    expect(new Score(0).completion).toBe("—");
  });
  it.each([[99, "EX+", "EX"], [98, "EX", "AA"], [95, "AA", "A"], [90, "A", "B"], [85, "B", "C"],
    [80, "C", "D"]] as const)("uses the %i million rank cutoff", (value, on, below) => {
    expect(rank(value * T)).toBe(on);
    expect(rank(value * T - 1)).toBe(below);
  });

  it("excludes automatic events, ticks, and undefined errors and credits the actual wide lane", () => {
    const c = compilePlayChart(chart(tap("a", 1, 2), hold("b", 3), tap("c", 5), sky(segment())), { mode: "ground" });
    const run = new PlaySession(c);
    run.feed([down(T - 20_000, 2), down(T + 40_000, 3)]);
    const a = analyze(run.finish());
    expect(a.total.total).toBe(11);
    expect(a.stats).toEqual({ mean: 10_000, median: 10_000, sd: 30_000, early: 1, late: 1, size: 2 });
    expect(a.histogram[8]).toBe(1);
    expect(a.histogram[14]).toBe(1);
    expect(a.groups.sky.assisted).toBe(4);
    expect(a.lanes[1].total).toBe(0);
    expect(a.lanes[2].stats!.median).toBe(-20_000);
  });

  it("requires five calibration inliers, rejects an outlier, and measures pointer intervals in device time", () => {
    expect(calibrate([])).toBeUndefined();
    expect(calibrate([1, 2])?.recommendedUs).toBeUndefined();
    expect(calibrate([27_000, 26_000, 28_000, 29_000, 27_000, -140_000])).toMatchObject({
      rejected: 1, recommendedUs: 27_000, size: 5,
    });
    expect(pointerIntervals([0, 500, 500, 4500, 9000, 19_000, 120_000].map((t) => move(t, 0)), 0.5))
      .toMatchObject({ p50: 8000, p95: 20_000, p99: 20_000, maxUs: 202_000, same: 1, idle: 1, size: 5, over8: 0.4 });
  });

  it("rebuilds actual pointer samples, inherited safety and forced intervals without mutating scores", () => {
    const s = sky(segment("a", T, T + 100_000), segment("b", T + 100_000, T + 350_000));
    const p = new PlaySession(compilePlayChart(chart(s, flick())));
    p.feed([move(T, T), move(T + 301_027, 500_000, T)]);
    const events = p.finish();
    const before = digest(p);
    const trace = traceFor(p, events.at(-1)!.target);
    expect(trace[0].safeUs).toBe(100_000);
    expect(trace.at(-1)).toMatchObject({ x: 0.5, forcedUs: 300_000, linked: false, inside: true });
    expect(trace.some((point) => point.timeUs === T + 301_027)).toBe(true);
    const swipe = traceFor(p, events.find((e) => e.target.family === "flick")!.target);
    expect(swipe.filter((p) => p.timeUs === T).map((p) => p.x)).toContain(T / T);
    expect(digest(p)).toEqual(before);
  });
});
