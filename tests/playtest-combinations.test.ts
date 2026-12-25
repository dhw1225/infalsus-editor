import { describe, expect, it } from "vitest";
import { groundConflictWitnesses } from "../src/core/noteEditing";
import { analyze, compilePlayChart, PlaySession, replay, type PlayInput } from "../src/core/playtest";
import { chart, down, hold, play, settings, T, tap, up } from "./helpers/playtest";

describe("manual taps embedded in a wide Hold", () => {
  const wide = hold("23", 2, 2);
  const tap2 = tap("2", 2, 1, T + 500_000);

  it.each([
    ["cover 3, strike 2", [down(T, 3), down(tap2.timeUs, 2)], "exactPlus", "K2"],
    ["switch to 3 before reusing 2", [down(T, 2), down(T + 300_000, 3), up(T + 300_001, 2),
      down(tap2.timeUs, 2)], "exactPlus", "K2"],
    ["alternate physical key", [down(T, 2), down(tap2.timeUs, 2, "spare")], "exactPlus", "spare"],
    ["held 2 is not a tap", [down(T, 2), down(tap2.timeUs, 2)], "break", undefined],
    ["3 cannot play a 2", [down(T, 2), down(tap2.timeUs, 3)], "break", undefined],
  ] as const)("%s", (_, inputs, grade, code) => {
    expect(groundConflictWitnesses([wide, tap2])).toEqual([]);
    const events = play([tap2, wide], [...inputs]);
    const hits = events.filter((e) => e.target.noteId === "23");
    expect(hits.map((e) => e.grade)).toEqual(Array(5).fill("exactPlus"));
    const tapHit = events.find((e) => e.target.noteId === "2")!;
    expect([tapHit.grade, tapHit.code]).toEqual([grade, code]);
    expect(tapHit.lane).toBe(code ? 2 : undefined);
    expect(analyze(events).groups.hold.total).toBe(5);
  });

  for (const first of [2, 3]) {
    it.each([0, 1, 18_000, 56_000])("switches from " + first + " at every nested Tap with %i µs overlap", (overlap) => {
      // Twelve attacks 62.5 ms apart, including taps at the sustain probes.
      // Every attack acquires the Hold before releasing the previous finger.
      const taps = Array.from({ length: 12 }, (_, i) =>
        tap("t" + i, i % 2 ? first : 5 - first, 1, T + 100_000 + 62_500 * i));
      const compiled = compilePlayChart(chart(wide, ...taps.slice().reverse()));
      expect(groundConflictWitnesses(compiled.source.notes)).toEqual([]);
      const live = new PlaySession(compiled);
      live.push(down(T, first));
      live.advance(T);
      const inputs: PlayInput[] = [down(T, first)];
      for (const { timeUs, laneStart, id } of taps) {
        const press = down(timeUs, laneStart);
        const release = up(timeUs + overlap, 5 - laneStart);
        inputs.push(press, release);
        live.push(press);
        expect(live.advance(timeUs).filter((e) => e.code).map((e) => e.target.noteId)).toEqual([id]);
        expect(live.state.ground.held.slice(2, 4)).toEqual(new Uint16Array([1, 1]));
        live.push(release);
        live.advance(release.timeUs);
        expect(live.state.ground.sustaining(wide)).toBe(true);
        expect(live.state.ground.held[laneStart]).toBe(1);
        expect(live.state.ground.held[5 - laneStart]).toBe(0);
      }
      const events = live.finish();
      expect(events).toHaveLength(17);
      expect(events.every((e) => e.grade === "exactPlus")).toBe(true);
      expect(events.filter((e) => e.code).map((e) => e.target.noteId)).toEqual(["23", ...taps.map((t) => t.id)]);
      expect(analyze(events).lanes.map((g) => g.total)).toEqual([0, 0, first === 2 ? 7 : 6, first === 3 ? 7 : 6, 0, 0]);
      expect(live.state.score.maxCombo).toBe(17);
      expect(replay(compiled, live.recording(settings)).finish()).toEqual(events);
      // Deliver one transfer after the next tick. Its true timestamp, including
      // equal-time key order, must repair BOTH the hold and all later tap owners.
      const late = new PlaySession(compiled);
      late.feed(inputs.slice(0, 5));
      late.advance(T + 550_000);
      late.feed(inputs.slice(5));
      expect(late.finish()).toEqual(events);
    });
  }

  it.each([0, 1, 60_000])("accounts for a release-first switch at a %i µs gap only once", (gap) => {
    const events = play([wide, tap2], [
      down(T, 3), up(tap2.timeUs - gap, 3), down(tap2.timeUs, 2),
    ]);
    expect(events.filter((e) => e.grade !== "exactPlus")).toMatchObject([{
      target: { noteId: "23", timeUs: T + (gap > 25_000 ? 500_000 : 750_000) },
      grade: "near", reason: "interrupted",
    }]);
    expect(events.find((e) => e.target.noteId === "2")).toMatchObject({ grade: "exactPlus", lane: 2 });
  });

  it("maintains two partially overlapping Holds and attacks the exposed keys", () => {
    const other = hold("34", 3, 2);
    const events = play([wide, other, tap2, tap("4", 4, 1, tap2.timeUs)], [
      down(T, 2), down(T, 3), up(T + 1, 2), down(tap2.timeUs, 2), down(tap2.timeUs, 4),
      up(tap2.timeUs + 1, 2), up(tap2.timeUs + 1, 4),
    ]);
    expect(events.filter((e) => e.code).map((e) => [e.target.noteId, e.lane])).toEqual([
      ["23", 2], ["34", 3], ["2", 2], ["4", 4],
    ]);
    expect(events.map((e) => e.grade)).toEqual(Array(12).fill("exactPlus"));
  });

  it("starts practice on an embedded tap and never reintroduces a clipped wide head", () => {
    const range = { startUs: tap2.timeUs, endUs: 2 * T };
    const events = play([wide, tap2], [down(range.startUs - 1, 3), down(range.startUs, 2),
      up(range.startUs + 1, 3)], { range });
    expect(events.map((e) => [e.target.noteId, e.target.part, e.grade])).toEqual([
      ["2", "head", "exactPlus"], ["23", "tick", "exactPlus"], ["23", "tick", "exactPlus"],
    ]);
  });
});
