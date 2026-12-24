import { describe, expect, it } from "vitest";
import {
  initialSkyAreaSafetyState, skyAreaBoundsAt, updateSkyAreaSafety, type Easing,
  type SkyAreaSafetyState, type SkyAreaSegment,
} from "../src/core";
import { compilePlayChart, PlaySession, SkyTrack } from "../src/core/playtest";
import { chart, move, play, point, rng, segment, sky, T } from "./helpers/playtest";

function track(s: SkyAreaSegment, x: number) {
  return new SkyTrack({ segment: s, startUs: s.startUs, endUs: s.endUs, noteId: "n" }, x);
}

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
  it.each([0, 1, 1000, 1001, 1999, 2000, 2001, 5000])("connects previous state over %i µs", (gap) => {
    const a = segment("a", T, T + 100_000);
    const b = segment("b", a.endUs + gap, a.endUs + gap + 50_000, point(100_000));
    const c = chart(sky(a), sky(b));
    c.baseTiming.bpmMicro = 350_000_000;
    const events = new PlaySession(compilePlayChart(c)).finish();
    expect(events.map((e) => e.grade)).toEqual(["exactPlus", gap <= 2000 ? "exactPlus" : "break"]);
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
  it("creates no head or fabricated cut sample and does not count earlier misses", () => {
    const s = sky(segment());
    const events = play([s], [], { range: { startUs: T + 500_000, endUs: T + 750_000 } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ grade: "exactPlus", target: { part: "tick", timeUs: T + 500_000 } });
    expect(play([sky(segment("s", 0, 1999))])).toEqual([]);
    expect(play([sky(segment("s", 0, 2000))])).toHaveLength(1);
  });
});
