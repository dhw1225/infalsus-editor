import { describe, expect, it } from "vitest";
import {
  initialSkyAreaSafetyState, skyAreaBoundsAt, updateSkyAreaSafety, type Easing,
  type SkyAreaSafetyState, type SkyAreaSegment,
} from "../src/core";
import { analyze, compilePlayChart, DEMO_RULES, PlaySession, replay, SkyTrack, traceFor } from "../src/core/playtest";
import { chart, down, move, play, point, rng, segment, settings, sky, T, tap } from "./helpers/playtest";

function track(s: SkyAreaSegment, x: number) {
  return new SkyTrack({ segment: s, startUs: s.startUs, endUs: s.endUs, noteId: "n" }, x);
}

describe("Field timing eligibility and independent safety", () => {
  // A 130 ms tick puts the fifth sample exactly on the first unlock. Until
  // then the cursor has not touched this field. A later contact can be Shiny,
  // Perfect or Near, but must precede the next exhaustion at +800 ms.
  const target = T + 650_000;
  function unlocked(s = segment()) {
    const c = chart(sky(s));
    c.baseTiming.bpmMicro = 230_769_231;
    return c;
  }
  it.each([
    [0, "exactPlus"], [49_999, "exactPlus"], [50_000, "exactPlus"], [50_001, "exact"],
    [99_999, "exact"], [100_000, "exact"], [100_001, "near"], [149_999, "near"],
    [150_000, "break"], [150_001, "break"], [199_999, "break"], [200_000, "break"], [200_001, "break"],
  ] as const)("evaluates a first effective link %i µs after unlock", (delay, grade) => {
    const run = new PlaySession(compilePlayChart(unlocked()));
    run.feed([move(T - 500_000, 0), move(target + delay, 500_000, 0)]);
    const events = run.finish();
    const event = events.find((e) => e.target.timeUs === target)!;
    expect(event.grade).toBe(grade);
    expect(event.errorUs).toBeUndefined();
    expect(event.decidedUs).toBe(target + Math.min(150_000, delay));
    if (grade === "break") {
      expect(event.reason).toBe("unlinked");
      expect(event.evidenceUs).toBeUndefined();
    } else if (delay) {
      expect(event.evidenceUs).toBe(target + delay);
      expect(traceFor(run, event.target).find((p) => p.linked)?.timeUs).toBe(event.evidenceUs);
    }
    const locked = events.find((e) => e.target.timeUs === T + 520_000)!;
    expect(locked).toMatchObject({ grade: "break", reason: "penalty", decidedUs: T + 520_000 });
    expect(analyze(events).stats).toBeUndefined();
    expect(events).toHaveLength(run.chart.targets.length);
    expect(run.state.score.pending?.sky).toBe(0);
    expect(replay(run.chart, run.recording(settings)).finish()).toEqual(events);
  });

  it("keeps the Demo's immediate unlinked result as a versioned comparison", () => {
    const c = unlocked();
    const inputs = [move(T - 500_000, 0), move(target + 70_000, 500_000, 0)];
    const demo = new PlaySession(compilePlayChart(c, { rules: DEMO_RULES }));
    const retail = new PlaySession(compilePlayChart(c));
    for (const s of [demo, retail]) {
      s.feed(inputs);
      s.advance(target);
    }
    expect(demo.state.events.at(-1)).toMatchObject({ grade: "break", reason: "unlinked", decidedUs: target });
    expect(retail.state.events.at(-1)?.target.timeUs).toBe(T + 520_000);
    expect(retail.advance(target + 69_999)).toEqual([]);
    expect(retail.advance(target + 70_000)[0]).toMatchObject({
      grade: "exact", decidedUs: target + 70_000, evidenceUs: target + 70_000,
    });
    expect(retail.finish().length).toBe(demo.finish().length);
  });

  it.each([49_999, 50_000, 50_001, 99_999, 100_000, 100_001])(
    "accepts a moving segment edge reaching a stationary cursor at its inclusive end +%i", (delay) => {
      const end = target + delay;
      const c = unlocked(segment("drift", T, end, point(100_000), point(380_000)));
      const run = new PlaySession(compilePlayChart(c));
      run.advance(end - 1);
      expect(run.state.events.every((e) => e.target.timeUs < target)).toBe(true);
      const final = run.advance(end);
      expect(final).toHaveLength(2);
      const [tick, tail] = final;
      expect(tick).toMatchObject({ grade: delay <= 50_000 ? "exactPlus" : delay <= 100_000 ? "exact" : "near",
        target: { timeUs: target, part: "tick" }, evidenceUs: end, decidedUs: end });
      expect(tail).toMatchObject({ grade: "exactPlus", target: { timeUs: end, part: "tail" }, decidedUs: end });
      expect(traceFor(run, tick.target).at(-1)).toMatchObject({ timeUs: end, linked: true });
      expect(analyze(final).timed).toEqual([]);
      expect(run.inputs).toEqual([]);
    });

  it("schedules the exact moving-edge crossing without a frame, input or compiled step", () => {
    const c = unlocked(segment("drift", T, 2 * T, point(100_000), point(475_000)));
    const touch = T + 746_667;
    c.notes.push(tap("tap", 1, 1, touch));
    const compiled = compilePlayChart(c);
    expect(compiled.steps.some((step) => step.at === touch)).toBe(false);
    const reference = new PlaySession(compiled);
    reference.push(down(touch));
    const events = reference.finish();
    expect(events.filter((e) => e.decidedUs === touch).map((e) => e.target.family)).toEqual(["tap", "sky"]);
    const tick = events.find((e) => e.target.timeUs === target)!;
    expect(tick).toMatchObject({ grade: "exact", evidenceUs: touch, decidedUs: touch });
    expect(tick.errorUs).toBeUndefined();
    const trace = traceFor(reference, tick.target);
    expect(trace.find((p) => p.timeUs === target)).toMatchObject({ inside: false, linked: false });
    expect(trace.find((p) => p.linked)?.timeUs).toBe(touch);
    const stepwise = new PlaySession(compiled);
    for (let t = target; t < touch; t++) stepwise.advance(t);
    expect(stepwise.state.events.at(-1)?.target.timeUs).toBe(T + 520_000);
    expect(stepwise.advance(touch)[0].target.family).toBe("sky");
    stepwise.push(down(touch));
    expect(stepwise.finish()).toEqual(events);
    expect(stepwise.revisions).toBe(1);
    expect(stepwise.state.score.snapshot()).toEqual(reference.state.score.snapshot());
  });

  it.each([-1, 0, 1])("closes a pending tick at the exclusive practice cut, input offset %i", (offset) => {
    const endUs = target + 70_000;
    const c = compilePlayChart(unlocked(), { range: { startUs: T, endUs } });
    const run = new PlaySession(c);
    run.feed([move(T - 500_000, 0), move(endUs + offset, 500_000, 0)]);
    const last = run.finish().at(-1)!;
    expect(last).toMatchObject({ grade: offset < 0 ? "exact" : "break", decidedUs: endUs - 1, target: { timeUs: target } });
    expect(last.evidenceUs).toBe(offset < 0 ? endUs - 1 : undefined);
    expect(traceFor(run, last.target).at(-1)).toMatchObject({ timeUs: endUs - 1, linked: offset < 0 });
    expect(run.state.score.pending?.sky).toBe(0);
    expect(run.state.sky.size).toBe(0);
  });

  it("recovers the complete delayed queue after a checkpoint, including simultaneous fields", () => {
    const c = chart(sky(segment("a")), sky(segment("b")));
    c.baseTiming.bpmMicro = 1_200_000_000;
    const compiled = compilePlayChart(c);
    const inputs = [move(T - 500_000, 0), move(T + 128_777, 500_000, 0)];
    const run = new PlaySession(compiled);
    run.push(inputs[0]);
    run.finish();
    run.push(inputs[1]);
    const final = run.finish();
    const reference = new PlaySession(compiled);
    reference.feed(inputs);
    expect(final).toEqual(reference.finish());
    const delayed = final.filter((e) => e.evidenceUs === T + 128_777);
    expect(delayed.map((e) => e.target.noteId)).toEqual(["field-a", "field-a", "field-b", "field-b"]);
    expect(delayed.map((e) => e.grade)).toEqual(["exact", "exactPlus", "exact", "exactPlus"]);
    expect(run.state.score.pending?.sky).toBe(0);
  });

  it("matches a one-microsecond reference for moving fields, late contact and overlapping windows", () => {
    const random = rng(0x615a);
    const easings = ["linear", "ease-in", "ease-out"] as const;
    for (let trial = 0; trial < 6; trial++) {
      const end = 900_000;
      const s = segment("moving", 0, end, point(120_000, 150_000), point(850_000, 70_000));
      s.leftEasing = easings[trial % 3];
      s.rightEasing = easings[(trial + 1 + Math.floor(trial / 3)) % 3];
      const c = chart(sky(s));
      c.baseTiming.bpmMicro = 1_200_000_000; // One sample every 50 ms.
      const run = new PlaySession(compilePlayChart(c));
      let x = 500_000;
      const inputs = Array.from({ length: 9 }, (_, i) => {
        const at = i * 100_000 + 1 + Math.floor(random() * 99_999);
        const to = trial % 2 || i > 1 ? Math.floor(random() * T) : 0;
        const event = move(at, to, x);
        x = to;
        return event;
      });
      run.feed(inputs);
      const expected: unknown[] = [];
      const waiting: number[] = [];
      let safe = 300_000;
      let forced = 0;
      let inside = false;
      let linked = false;
      let input = 0;
      x = 500_000;
      for (let t = 0; t <= end; t++) {
        if (t > 0) {
          if (forced) {
            if (!--forced) safe = 300_000;
          } else if (inside) safe = Math.min(300_000, safe + 1);
          else if ((safe -= 2) <= 0) {
            safe = 0;
            forced = 500_000;
            linked = false;
          }
        }
        const { left, right } = skyAreaBoundsAt(s, t, true);
        inside = left <= x / T && x / T <= right;
        if (!forced && inside) linked = true;
        if (inputs[input]?.timeUs === t) {
          x = inputs[input++].x;
          inside = left <= x / T && x / T <= right;
          if (!forced && inside) linked = true;
        }
        if (linked || forced || t === end) {
          for (const at of waiting) {
            const grade = !linked ? "break" : t - at <= 50_000 ? "exactPlus" : t - at <= 100_000 ? "exact" : "near";
            expected.push([at, t, grade, linked ? t : undefined]);
          }
          waiting.length = 0;
        }
        if (t > 0 && !(t % 50_000)) {
          if (!linked && !forced && t < end) waiting.push(t);
          else expected.push([t, t, linked ? "exactPlus" : "break", undefined]);
        }
      }
      expect(run.finish().map((e) => [e.target.timeUs, e.decidedUs, e.grade, e.evidenceUs])).toEqual(expected);
    }
  });
});

describe("continuous SkyArea credit", () => {
  it.each([
    [0, 300_000, 0], [149_999, 2, 0], [150_000, 0, 500_000], [150_001, 0, 499_999],
    [200_000, 0, 450_000], [649_999, 0, 1], [650_000, 300_000, 0], [650_001, 299_998, 0],
    [799_999, 2, 0], [800_000, 0, 500_000], [1_300_000, 300_000, 0], [650_000 * 1000 + 155_000, 0, 495_000],
  ])("integrates an outside jump of %i µs", (dt, safe, forced) => {
    expect(updateSkyAreaSafety(initialSkyAreaSafetyState(), dt, false)).toEqual({
      remainingSafeUs: safe, remainingForcedMissUs: forced, broken: forced > 0,
    });
  });
  it("matches a scalar reference through arbitrary entrances, gaps and repeated exhaustion", () => {
    const random = rng(628);
    let state: SkyAreaSafetyState = initialSkyAreaSafetyState();
    let safe = 300_000;
    let forced = 0;
    for (let step = 0; step < 120; step++) {
      const dt = Math.floor(random() * 200_000);
      const inside = random() < 0.35;
      const active = random() > 0.16;
      for (let i = 0; i < dt; i++) {
        if (forced) {
          if (!--forced) safe = 300_000;
        } else if (inside || !active) safe = Math.min(300_000, safe + 1);
        else {
          safe = Math.max(0, safe - 2);
          if (safe === 0) forced = 500_000;
        }
      }
      state = updateSkyAreaSafety(state, dt, inside, active);
      expect(state).toEqual({ remainingSafeUs: safe, remainingForcedMissUs: forced, broken: !!forced });
    }
  });

  it("carries fractional recovery across repeated brief departures", () => {
    const a = track(segment(), 500_000);
    for (let i = 0; i < 10; i++) {
      a.move(0, 500_000);
      a.advance(T + i * 15_001 + 10_000, 0);
      a.move(500_000, 0);
      a.advance(T + (i + 1) * 15_001, 500_000);
    }
    expect(a.state.safety.remainingSafeUs).toBe(150_010);
    expect(a.state.linked).toBe(true);
  });

  it("spends the first microsecond with an exhausted odd balance in transition and carries all excess", () => {
    const odd = { remainingSafeUs: 3, remainingForcedMissUs: 0, broken: false };
    expect(updateSkyAreaSafety(odd, 1, false).remainingSafeUs).toBe(1);
    expect(updateSkyAreaSafety(odd, 2, false).remainingForcedMissUs).toBe(500_000);
    expect(updateSkyAreaSafety(odd, 3, false).remainingForcedMissUs).toBe(499_999);
    expect(updateSkyAreaSafety(odd, 500_002, false)).toEqual(initialSkyAreaSafetyState());
  });
});

describe("SkyArea geometry", () => {
  it.each([
    [379_999, false], [380_000, true], [380_001, true], [619_999, true], [620_000, true], [620_001, false],
  ] as const)("tests tolerance at x = %i ppm", (x, inside) => {
    const a = track(segment(), x);
    expect(a.state.inside).toBe(inside);
    expect(a.state.linked).toBe(inside);
    expect(a.at(T + 100_000, x).safety.remainingSafeUs).toBe(inside ? 300_000 : 100_000);
    expect(a.state.timeUs).toBe(T);
  });
  it("covers the track edges, narrow shapes and both crossings of a stationary pointer", () => {
    expect(track(segment("a", 0, 5000, point(1, 2)), 0).state.inside).toBe(true);
    expect(track(segment("b", 0, 5000, point(T - 1, 2)), T).state.inside).toBe(true);
    const a = track(segment("move", 0, 200_000, point(100_000), point(900_000)), 500_000);
    expect(a.at(69_999, 500_000).inside).toBe(false);
    expect(a.at(70_000, 500_000).inside).toBe(true);
    expect(a.at(130_000, 500_000).inside).toBe(true);
    expect(a.at(130_001, 500_000).inside).toBe(false);
    expect(a.advance(200_000, 500_000)).toMatchObject({ linked: true, inside: false,
      safety: { remainingSafeUs: 80_003 } });
  });
  it("compares large jumps with individual microseconds across exhaustion and a moving boundary", () => {
    const s = segment("link", 0, 1_800_000, point(100_000, 180_000), point(900_000, 180_000));
    s.leftEasing = "ease-in";
    s.rightEasing = "ease-out";
    const a = track(s, 500_000);
    let inside = false;
    let linked = false;
    let forced = 0;
    let safe = 300_000;
    let t = 0;
    for (const end of [149_999, 150_000, 649_999, 650_000, 650_001, 1_500_000, s.endUs]) {
      while (t < end) {
        if (forced > 0) {
          if (--forced === 0) safe = 300_000;
        } else if (inside) safe = Math.min(safe + 1, 300_000);
        else {
          safe = Math.max(0, safe - 2);
          if (!safe) { forced = 500_000; linked = false; }
        }
        const { left, right } = skyAreaBoundsAt(s, ++t, true);
        inside = left <= 0.5 && right >= 0.5;
        if (!forced && inside) linked = true;
      }
      expect(a.advance(end, 500_000)).toEqual({ timeUs: end, inside, linked, safety: {
        remainingSafeUs: safe, remainingForcedMissUs: forced, broken: forced > 0,
      } });
    }
  });
  const easing: Easing[] = ["linear", "ease-in", "ease-out"];
  for (const left of easing) for (const right of easing) {
    it("matches a microsecond-by-microsecond geometric reference for " + left + " / " + right, () => {
      for (const x of [153_000, 482_000, 842_000]) {
        const s = segment("s", 0, 21_712, point(105_000, 100_000), point(875_000, 215_000));
        s.leftEasing = left;
        s.rightEasing = right;
        const a = track(s, x);
        let safe = 300_000;
        let linked = false;
        for (let t = 0; t < s.endUs; t++) {
          const { left, right } = skyAreaBoundsAt(s, t, true);
          const inside = x / T >= left && x / T <= right;
          safe = inside ? Math.min(300_000, safe + 1) : safe - 2;
          linked ||= inside;
        }
        expect(a.advance(s.endUs, x)).toMatchObject({ linked, safety: { remainingSafeUs: safe } });
      }
    });
  }
});

describe("nonstandard concurrent Field groups", () => {
  const end = T + 200_000;
  const a = segment("a", T, end, point(100_000)); // locked from +150 to +650 ms
  const b = segment("b", T, end);
  it.each([0, 1_000, 2_000, 2_001, 100_000])(
    "shares the same serial lockout with every simultaneous new group after %i µs", (gap) => {
      const c = segment("c", end + gap, end + gap + 50_000);
      const d = segment("d", end + gap, end + gap + 50_000);
      for (const order of [[a, b, c], [b, a, c], [a, c, d], [a, d, c], [b, a, c, d], [a, b, d, c]]) {
        for (const notes of [[sky(...order)], order.map((s) => sky(s))]) {
          const run = new PlaySession(compilePlayChart(chart(...notes)));
          run.advance(end);
          const final = run.finish();
          const after = final.filter((e) => e.target.timeUs > end);
          expect(after).toHaveLength(order.includes(d) ? 2 : 1);
          for (const event of after) {
            expect(event).toMatchObject({ grade: "break", reason: "penalty" });
            if (event.target.family !== "sky") throw new Error("Expected Field");
            expect(event.target.span.previous).toBeUndefined();
            expect(traceFor(run, event.target).at(-1)?.forcedUs).toBe(T + 650_000 - c.endUs);
          }
          run.advance(end - 1);
          expect(run.finish()).toEqual(final);
        }
      }
    });
  it.each([-1, 0, 1])("uses the latest unlock of simultaneous endings, tail offset %i µs", (delta) => {
    const c = sky(segment("c", T + 300_000, T + 680_000 + delta, point(900_000)));
    const exit = move(T + 30_000, 900_000); // b spends 30 ms longer inside than a
    for (const order of [[sky(a), sky(b), c], [sky(b), sky(a), c]]) {
      const run = new PlaySession(compilePlayChart(chart(...order)));
      run.push(exit);
      run.advance(end);
      const final = run.finish();
      const tail = final.at(-1)!;
      expect(tail).toMatchObject({ grade: delta < 0 ? "break" : "exactPlus", target: { part: "tail", noteId: c.id } });
      expect(traceFor(run, tail.target).at(-1)?.forcedUs).toBe(Math.max(0, -delta));
      run.advance(end);
      expect(run.finish()).toEqual(final);
    }
  });
  it.each([0, 1_000, 2_000])("prioritizes an explicit predecessor, including over a %i µs bridge", (gap) => {
    // A locked field cannot replace the actual linked predecessor of a
    // neighbouring chain, either at a touching end or from a checkpoint.
    const linked = sky(b, segment("b2", end + gap, end + gap + 50_000, point(100_000)));
    for (const order of [[sky(a), linked], [linked, sky(a)]]) {
      const run = new PlaySession(compilePlayChart(chart(...order)));
      run.advance(end);
      const final = run.finish();
      expect(final.at(-1)).toMatchObject({ grade: "exactPlus", target: { span: { previous: { segment: { id: "b" } } } } });
      run.advance(end);
      expect(run.finish()).toEqual(final);
    }
    const locked = sky(a, segment("a2", end + gap, end + gap + 50_000));
    for (const start of new Set([end, end + gap, end + Math.floor(gap / 2)])) {
      const parallel = sky(segment("p", start, end + 60_000));
      for (const order of [[locked, parallel], [parallel, locked]]) {
        const events = play(order);
        expect(events.at(-2)).toMatchObject({ grade: "break", reason: "penalty",
          target: { span: { previous: { segment: { id: "a" } } } } });
        expect(events.at(-1)).toMatchObject({ grade: "exactPlus", target: { noteId: parallel.id } });
      }
    }
  });
  it("chooses only a unique possible join and never lends the first row's contact to ambiguous branches", () => {
    const mid = T + 100_000;
    const p = segment("p", T, mid);
    const q = segment("q", T, mid, point(100_000));
    const next = segment("r", mid, mid + 50_000, point(100_000));
    const duplicate = segment("s", mid, mid + 50_000, point(100_000));
    for (const order of [[p, q, next], [q, p, next], [p, next, duplicate], [p, duplicate, next]]) {
      for (const notes of [[sky(...order)], order.map((s) => sky(s))]) {
        const after = play(notes).filter((e) => e.target.timeUs > mid);
        expect(after.map((e) => e.reason)).toEqual(order.includes(duplicate) ? ["unlinked", "unlinked"] : ["unlinked"]);
      }
    }
    for (const order of [[p, a, next], [a, p, next]]) {
      for (const notes of [[sky(...order)], order.map((s) => sky(s))]) {
        expect(play(notes).find((e) => e.target.timeUs === next.endUs)).toMatchObject({
          grade: "exactPlus", target: { span: { previous: { segment: { id: "p" } } } },
        });
      }
    }
  });
});

describe("SkyArea transitions, joins and sampled decisions", () => {
  it("requires a first link even when starting with full credit, but accepts a sweep across the start", () => {
    const short = sky(segment("s", T, T + 100_000));
    const outside = move(T - 500_000, 0);
    expect(play([short], [outside])[0]).toMatchObject({ grade: "break", reason: "unlinked" });
    expect(play([short], [outside, move(T - 50_000, T, 0)])[0].grade).toBe("exactPlus");
    expect(play([short], [outside, move(T - 50_001, T, 0)])[0].grade).toBe("break");
    expect(play([short], [outside, move(T + 90_000, 500_000, 0)])[0].grade).toBe("exactPlus");
    expect(play([short], [outside, move(T + 90_000, T, 0)])[0].grade).toBe("break");
  });
  it.each([59_999, 60_000, 60_001])("tests an initial sweep at rational left edge 0.06 from %i", (origin) => {
    const short = sky(segment("s", T, T + 100_000, point(70_000, 20_000)));
    const inputs = [move(T - 500_000, origin), move(T - 1, 0, origin)];
    expect(play([short], inputs)[0].grade).toBe(origin >= 60_000 ? "exactPlus" : "break");
  });
  it("distinguishes brief departures, overdue entrances and uninterrupted absence", () => {
    const s = sky(segment());
    const grades = (offset: number) => play([s], [move(T + 10_000, 0), move(T + 10_000 + offset, 500_000, 0)])
      .map((event) => event.grade);
    expect(grades(149_999)).toEqual(Array(4).fill("exactPlus"));
    expect(grades(150_000)).toEqual(["break", "break", "exactPlus", "exactPlus"]);
    expect(grades(150_001)).toEqual(grades(150_000));
    expect(play([s], [move(T - 500_000, 0)]).map((e) => e.reason)).toEqual(["penalty", "penalty", "unlinked", "penalty"]);
  });

  it.each([[149_999, true], [150_000, false], [150_001, false], [649_999, false], [650_000, true], [650_001, true]] as const)(
    "grades a tail at a safety transition %i", (duration, ok) => {
      const s = sky(segment("s", T, T + duration));
      const events = play([s], [move(T, 0), move(T + 200_000, 500_000, 0)]);
      const tail = events.at(-1)!;
      expect(tail).toMatchObject({ target: { timeUs: T + duration, part: "tail" }, grade: ok ? "exactPlus" : "break" });
    });
  it.each([[649_999, "break"], [650_000, "exactPlus"], [650_001, "exactPlus"]] as const)(
    "processes a lockout expiry before a simultaneous departure at +%i µs", (exit, grade) => {
      const s = sky(segment("s", T, T + 650_000));
      const events = play([s], [move(T, 0), move(T + 450_000, 500_000, 0), move(T + exit, 0)]);
      expect(events.at(-1)).toMatchObject({ grade, target: { part: "tail", timeUs: T + 650_000 } });
    });
  it.each([-2001, -2000, -1999, -1, 0, 1, 1000, 1001, 1999, 2000, 2001, 5000])("connects previous state over %i µs", (gap) => {
    const a = segment("a", T, T + 100_000);
    const b = segment("b", a.endUs + gap, a.endUs + gap + 50_000, point(100_000));
    const c = chart(sky(a), sky(b));
    c.baseTiming.bpmMicro = 350_000_000;
    const events = new PlaySession(compilePlayChart(c)).finish();
    expect(events.map((e) => e.grade)).toEqual(["exactPlus", Math.abs(gap) <= 2000 ? "exactPlus" : "break"]);
    expect(events[1].target).toMatchObject({ noteId: "field-b", span: { segment: { id: "b" } } });
  });

  it("retains active lockout across a new group and clears it when sufficient time has elapsed", () => {
    const a = segment("a", T, T + 200_000, point(100_000));
    const b = segment("b", T + 320_000, T + 420_000);
    const c = segment("c", T + 650_000, T + 750_000);
    expect(play([sky(a, b, c)]).map((e) => e.grade)).toEqual(["break", "break", "exactPlus"]);
  });
  it("resolves overlapping segments independently and retains coincident samples", () => {
    const a = segment("a");
    const b = segment("b", T, 2 * T, point(100_000));
    const events = play([sky(a, b), sky(segment("c"))]);
    expect(events.filter((e) => e.grade === "exactPlus")).toHaveLength(8);
    expect(events.filter((e) => e.grade === "break")).toHaveLength(4);
    expect(events.filter((e) => e.target.timeUs === T * 2)).toHaveLength(3);
  });
  it("does not turn simultaneous 2 ms segments into a linked sequence", () => {
    const a = segment("a", T, T + 2_000);
    const b = segment("b", T, T + 2_000, point(100_000));
    const events = play([sky(a, b)]);
    expect(events.map((e) => e.grade)).toEqual(["exactPlus", "break"]);
    expect(events.every((e) => e.target.timeUs === T + 2_000)).toBe(true);
  });
  it.each([-1_000, 0, 1, 1_000, 2_000])("keeps independent links across two simultaneous joins with gap %i", (gap) => {
    const mid = T + 75_000;
    const a = sky(segment("a", T, mid), segment("aa", mid + gap, mid + gap + 50_000, point(100_000)));
    const b = sky(segment("b", T, mid, point(100_000)), segment("bb", mid + gap, mid + gap + 50_000, point(100_000)));
    for (const notes of [[a, b], [b, a]]) {
      const c = compilePlayChart(chart(...notes));
      const run = new PlaySession(c);
      run.advance(mid);
      const events = run.finish();
      expect(events.filter((e) => e.target.noteId === a.id).map((e) => e.grade)).toEqual(["exactPlus", "exactPlus"]);
      expect(events.filter((e) => e.target.noteId === b.id).map((e) => e.reason)).toEqual(["unlinked", "unlinked"]);
      run.advance(mid);
      expect(run.finish()).toEqual(events);
    }
  });
  it("computes the same critical state for replay traces, projected feedback and judgement ticks", () => {
    const c = compilePlayChart(chart(sky(segment("s", T, T + 900_000))));
    const run = new PlaySession(c);
    run.feed([move(T + 100_000, 0), move(T + 750_000, 500_000, 0)]);
    const times = [T + 250_000, T + 500_000, T + 750_000];
    const states = times.map((time) => {
      run.advance(time);
      const [active] = run.state.sky.values();
      return active.at(time, run.state.x);
    });
    const events = run.finish();
    expect(events.map((e) => e.grade)).toEqual(["break", "break", "exactPlus", "exactPlus"]);
    expect(states.map((s) => s.safety.remainingForcedMissUs)).toEqual([500_000, 250_000, 0]);
    for (const [i, timeUs] of times.entries()) {
      const trace = traceFor(run, events[i].target);
      const state = states[i];
      expect(trace.filter((p) => p.timeUs === timeUs).at(-1)).toMatchObject({
        linked: state.linked, inside: state.inside,
        safeUs: state.safety.remainingSafeUs, forcedUs: state.safety.remainingForcedMissUs,
      });
    }
  });
  it("keeps exact edge and penalty transitions between drawing samples", () => {
    const drift = segment("drift", T, T + 200_003, point(100_000), point(900_000));
    const moving = new PlaySession(compilePlayChart(chart(sky(drift))));
    const [tail] = moving.finish();
    const crossing = traceFor(moving, tail.target);
    expect(crossing.find((p) => p.inside)?.timeUs).toBe(T + 70_002);
    expect(crossing.find((p) => p.linked && !p.inside)?.timeUs).toBe(T + 130_002);
    const fixed = new PlaySession(compilePlayChart(chart(sky(segment()))));
    fixed.feed([move(T + 43_277, 0), move(T + 550_000, 500_000, 0)]);
    const events = fixed.finish();
    const penalty = traceFor(fixed, events[2].target);
    expect(penalty.find((p) => p.forcedUs)?.timeUs).toBe(T + 193_277);
    expect(penalty.find((p) => p.timeUs === T + 693_276)).toMatchObject({ forcedUs: 1, safeUs: 0, linked: false });
    expect(penalty.find((p) => p.timeUs === T + 693_277)).toMatchObject({ forcedUs: 0, safeUs: 300_000, linked: true });
  });
  it("agrees with live state after arbitrary drawing subdivisions and long repeated lockouts", () => {
    const random = rng(0x5716);
    const s = segment("drift", 0, 30 * T, point(80_000, 50_000), point(860_000, 70_000));
    s.leftEasing = "ease-in";
    s.rightEasing = "ease-out";
    let x = 0;
    const actual = track(s, x);
    const review = track(s, x);
    let previous = -1;
    for (let t = 0; t < s.endUs; t += Math.floor(random() * 2 * T) + 1) {
      actual.advance(t, x);
      review.traceUntil(t, x, (at) => {
        expect(at).toBeGreaterThan(previous);
        expect(at).toBeLessThan(t);
        previous = at;
      });
      expect(review.state).toEqual(actual.state);
      const next = Math.floor(random() * T);
      actual.move(next, x);
      review.move(next, x);
      x = next;
      previous = t;
    }
  });
  it("creates no head or fabricated cut sample and does not count earlier misses", () => {
    const s = sky(segment());
    const events = play([s], [], { range: { startUs: T + 500_000, endUs: T + 750_000 } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ grade: "exactPlus", target: { part: "tick", timeUs: T + 500_000 } });
    expect(play([sky(segment("s", 0, 1999))])).toEqual([]);
    expect(play([sky(segment("s", 0, 2000))])).toHaveLength(1);
  });
});
