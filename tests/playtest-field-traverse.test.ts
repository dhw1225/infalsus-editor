import { describe, expect, it } from "vitest";
import { skyAreaBoundsAt } from "../src/core";
import { compilePlayChart, hasEmptyCrossSection, playWarnings, PlaySession, replay, traceFor, type Motion } from "../src/core/playtest";
import { chart, flick, move, point, rng, segment, settings, sky, T } from "./helpers/playtest";

// Original stress chart. At each turn a 12 ms linear segment crosses 80% of
// the lane. Alternating direction, 12%-wide channel, 2% contact tolerance.
// The reference can therefore use integer cross products, independent of
// both the production easing functions and the moving-edge search.
const duration = 12_000;
const count = 145;
const radius = 80_000;
const center = (i: number) => i % 2 ? 900_000 : 100_000;
const start = (i: number) => T + i * duration;
const segments = Array.from({ length: count }, (_, i) => segment("s-" + i, start(i), start(i + 1),
  point(center(i), 120_000), point(center(i + 1), 120_000)));
const zigzag = sky(...segments);

function packets(gap: number, stall = false) {
  const samples = [move(T - 500_000, center(0))];
  for (let t = T + gap; t <= start(count); t += gap) {
    if (stall && t > T + 120_000 && t < T + 600_000) continue;
    const i = Math.floor((t - T) / duration);
    const x = Math.round(center(i) + (center(i + 1) - center(i)) * (t - start(i)) / duration);
    samples.push(move(t, x, samples.at(-1)!.x));
  }
  return samples;
}

function reference(samples: Motion[]) {
  let linked = true;
  let safeUs = 300_000;
  let forcedUs = 0;
  let current = 0;
  const tails = [];
  for (let i = 0; i < count; i++) {
    const x0 = center(i) * duration;
    const dx = center(i + 1) - center(i);
    const inside = (x: number, k: number) => Math.abs(x * duration - (x0 + k * dx)) <= radius * duration;
    for (let k = 1; k <= duration; k++) {
      if (forcedUs) {
        if (--forcedUs === 0) safeUs = 300_000;
      } else if (inside(samples[current].x, k - 1)) {
        safeUs = Math.min(300_000, safeUs + 1);
      } else if ((safeUs -= 2) <= 0) {
        safeUs = 0;
        forcedUs = 500_000;
        linked = false;
      }
      // Check the old position at the new cross-section, then the new packet.
      if (!forcedUs && inside(samples[current].x, k)) linked = true;
      if (samples[current + 1]?.timeUs === start(i) + k) current++;
      if (!forcedUs && inside(samples[current].x, k)) linked = true;
    }
    tails.push({ linked, safeUs, forcedUs, inside: inside(samples[current].x, duration) });
  }
  return tails;
}

describe("warnings for an actually empty contact band", () => {
  it("checks the selected half-open interval at microsecond resolution without changing the source", () => {
    const s = segment("pinch", T, T + 2, point(100_000, 80_000), point(900_000, 80_000));
    s.leftEasing = "ease-out";
    s.rightEasing = "ease-in";
    const c = chart(sky(s));
    const before = structuredClone(c);
    const oneUs = (t: number) => ({ startUs: t, endUs: t + 1 });
    expect(playWarnings(c, oneUs(T))).toEqual([]);
    expect(compilePlayChart(c, { range: oneUs(T + 1) }).warnings).toEqual([expect.stringContaining("边界交叉")]);
    expect(playWarnings(c, oneUs(T + 2))).toEqual([]);
    expect(c).toEqual(before);
    expect(hasEmptyCrossSection({ ...s, endUs: T + 1 })).toBe(false);
    // Nominal edges invert here but the two 2% tolerances still intersect.
    expect(hasEmptyCrossSection({ ...s, end: point(350_000, 80_000) })).toBe(false);
  });

  it("agrees with enumerating each playable instant for all nine easing pairs and clipped ranges", () => {
    const random = rng(83022);
    const curves = ["linear", "ease-in", "ease-out"] as const;
    let empty = 0;
    for (const leftEasing of curves) for (const rightEasing of curves) for (let k = 0; k < 180; k++) {
      const width = () => Math.floor(random() * 190_000) + 5_000;
      const x = () => Math.floor(random() * 800_000) + 100_000;
      const s = { ...segment("s", T, T + 257, point(x(), width()), point(x(), width())), leftEasing, rightEasing };
      const startUs = T + Math.floor(random() * 300) - 30;
      const endUs = startUs + Math.floor(random() * 280) + 1;
      let expected = false;
      for (let t = Math.max(startUs, T); t <= Math.min(endUs - 1, s.endUs); t++) {
        const { left, right } = skyAreaBoundsAt(s, t);
        if (left - right > .04) { expected = true; break; }
      }
      if (expected) empty++;
      expect(hasEmptyCrossSection(s, { startUs, endUs })).toBe(expected);
    }
    expect(empty).toBeGreaterThan(5);
    expect(playWarnings(chart(zigzag))).toEqual([]);
  });
});

describe("near-horizontal Field traversal", () => {
  it.each([125, 1_000, 1_200, 1_201, 2_000, 4_000, 8_000, 12_000, 32_000])(
    "matches an independent microsecond simulation for all 145 turns at %i µs per packet", (gap) => {
      const motions = packets(gap);
      const oracle = reference(motions);
      const run = new PlaySession(compilePlayChart(chart(zigzag)));
      run.feed(motions);
      const events = run.finish();
      expect(events).toHaveLength(count);
      expect(events.map((e) => e.grade)).toEqual(oracle.map(({ linked }) => linked ? "exactPlus" : "break"));
      for (let i = 0; i < events.length; i++) {
        expect(traceFor(run, events[i].target).at(-1)).toMatchObject(oracle[i]);
      }
    });

  it("keeps real-time state, ownership and combo across render stalls, late inputs and a rate change between runs", () => {
    const strokes = segments.filter((_, i) => i % 3 === 0).map((s, i) =>
      flick("f-" + i, i % 2 ? "left" : "right", s.startUs + duration / 2, 500_000, 100_000));
    const samples = packets(1_000, true);
    const oracle = reference(samples);
    const random = rng(4629);
    for (const rate of [0.75, 1, 2]) {
      const compiled = compilePlayChart(chart(zigzag, ...strokes), { rate });
      const source = new PlaySession(compiled);
      source.feed(samples);
      source.finish();
      const digest = (run: PlaySession) => run.finish().map(({ target, ...event }) =>
        [target.index, target.family === "sky" ? target.span.segment.id : target.noteId, target.timeUs, event]);
      const expected = digest(source);
      expect(source.state.events.filter((e) => e.target.family === "sky").map((e) => e.grade))
        .toEqual(oracle.map(({ linked }) => linked ? "exactPlus" : "break"));
      for (const fps of [30, 60, 90, 120, 144, 165, 240, 0]) {
        const run = new PlaySession(compiled);
        let cursor = 0;
        let frame = 0;
        for (let t = T; t < compiled.finishUs;) {
          // The current packet batch arrives a frame late. The engine has
          // already judged the previous horizon when it learns of it.
          while (samples[cursor]?.timeUs <= t) run.push(samples[cursor++]);
          const stall = [50_000, 100_000, 200_000, 500_000][frame++ - 5];
          t += Math.round(rate * (stall ?? (fps ? T / fps : 2_000 + random() * 48_000)));
          run.advance(t);
        }
        run.feed(samples.slice(cursor));
        expect(digest(run)).toEqual(expected);
        expect(run.state.score.snapshot()).toEqual(source.state.score.snapshot());
        expect(run.revisions).toBeGreaterThan(0);
        const tails = run.state.events.filter((e) => e.target.family === "sky");
        for (let i = 0; i < count; i += 7) expect(traceFor(run, tails[i].target).at(-1)).toMatchObject(oracle[i]);
      }
      expect(digest(replay(compiled, source.recording(settings)))).toEqual(expected);
    }
  });
});
