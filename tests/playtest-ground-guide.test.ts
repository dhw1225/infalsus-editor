import { describe, expect, it } from "vitest";
import { compilePlayChart, type PlayInput } from "../src/core/playtest";
import { GroundGuide } from "../src/playtest/groundGuide";
import { chart, down, hold, play, T, tap, up } from "./helpers/playtest";

const wide = hold("wide", 2, 2);
function pattern(lanes: number[], gap = 62_500) {
  const taps = lanes.map((lane, i) => tap("tap" + i, lane, 1, T + (i + 1) * gap));
  return { taps, notes: [wide, ...taps] };
}

describe("assisted fingering for embedded taps", () => {
  for (const lanes of [[2], [3], [2, 2, 2], [3, 3, 3], [2, 3, 2, 3], [3, 2, 3, 2],
    [3, 2, 2, 3, 3, 2, 3, 2, 3, 2, 2, 2], [1, 2, 1, 3, 4, 3, 5, 2, 0]]) {
    it("plays the displayed key changes through manual judgement for " + lanes.join(" "), () => {
      const { taps, notes } = pattern(lanes);
      const guide = new GroundGuide(compilePlayChart(chart(...notes), { mode: "auto" }));
      expect(guide.maskAt(T - 1)).toBe(0);
      for (const { timeUs, laneStart } of taps) {
        const before = guide.maskAt(timeUs - 1);
        const chord = guide.maskAt(timeUs);
        expect(before & (1 << laneStart)).toBe(0);
        expect(chord).toBe(before | (1 << laneStart));
        expect([4, 8]).toContain(guide.maskAt(timeUs + 55_000));
      }
      expect(guide.maskAt(2 * T)).toBe(0);
      const inputs: PlayInput[] = [];
      let held = 0;
      for (let t = T; t <= 2 * T; t += 250) {
        const mask = guide.maskAt(t);
        if (t < 2 * T && !(mask & 12)) throw new Error("uncovered Hold at " + t);
        if (mask === held) continue;
        for (let i = 0; i < 6; i++) if ((mask ^ held) & (1 << i)) {
          inputs.push((mask & (1 << i) ? down : up)(t, i));
        }
        held = mask;
      }
      expect(play(notes, inputs).map((e) => e.grade)).toEqual(Array(5 + lanes.length).fill("exactPlus"));
    });
  }

  it.each([-100_000, 0, 180_000])("follows song time for a mixed-mode cut-in at offset %i", (inputOffsetUs) => {
    const { notes, taps } = pattern([2, 3, 2]);
    const range = { startUs: T + 25_000, endUs: T + 170_000 };
    const guide = new GroundGuide(compilePlayChart(chart(...notes), { mode: "sky", rate: 1.25, range, inputOffsetUs }));
    expect(guide.maskAt(range.startUs - 1)).toBe(0);
    expect(guide.maskAt(range.startUs)).toBe(8);
    expect(guide.maskAt(taps[0].timeUs)).toBe(12);
    expect(guide.maskAt(taps[1].timeUs - 1)).toBe(4);
    expect(guide.maskAt(taps[1].timeUs)).toBe(12);
    expect(guide.maskAt(range.endUs)).toBe(0);
  });

  it("reserves narrow chord keys, ignores ticks and releases a long held key without a fresh pulse", () => {
    const guide = new GroundGuide(compilePlayChart(chart(wide, tap("narrow", 2), tap("again", 2, 1, T + 300_000)),
      { mode: "auto" }));
    expect([0, 100_000, 250_000, 300_000, 500_000, 750_000, T].map((dt) => guide.maskAt(T + dt)))
      .toEqual([12, 8, 8, 12, 8, 8, 0]);
  });
});
