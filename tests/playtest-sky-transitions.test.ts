import { describe, expect, it } from "vitest";
import { compilePlayChart, PlaySession, replay, traceFor, type PlayInput } from "../src/core/playtest";
import { chart, flick, move, play, point, segment, settings, sky, T } from "./helpers/playtest";

describe("a Field that jumps horizontally at a join", () => {
  const join = T + 100_000;
  const a = segment("left", T, join, point(100_000, 80_000));
  const b = segment("right", join, join + 30_000, point(900_000, 80_000));
  const contact = move(join, 100_000);

  it.each([-1, 0, 1, 1_999, 2_000, 2_001])("carries a final touch across a gap of %i µs", (gap) => {
    const next = { ...b, startUs: join + gap };
    const expected = gap >= 0 && gap <= 2_000 ? "exactPlus" : "break";
    // A successor already open at the time of contact must not borrow future input.
    for (const notes of [[sky(a, next)], [sky(next), sky(a)]]) {
      const run = new PlaySession(compilePlayChart(chart(...notes)));
      run.push(contact);
      const hits = run.finish();
      expect(hits.map((e) => e.grade)).toEqual(["exactPlus", expected]);
      const trace = traceFor(run, hits[1].target);
      expect(trace.at(-1)).toMatchObject({ inside: false, linked: expected === "exactPlus" });
      if (gap >= 0 && gap <= 2_000) {
        expect(trace.at(-1)?.safeUs).toBe(40_000 + 3 * gap);
      }
    }
  });

  it.each([-2_000, -1, 0])("includes same-stamp contact when the successor opens with gap %i µs", (gap) => {
    const next = { ...b, startUs: join + gap };
    const run = new PlaySession(compilePlayChart(chart(sky(a, next))));
    run.feed([move(next.startUs, 100_000), move(next.startUs, 500_000, 100_000)]);
    const hits = run.finish();
    expect(hits.map((e) => e.grade)).toEqual(["exactPlus", "exactPlus"]);
    const trace = traceFor(run, hits[1].target);
    expect(trace[0]).toMatchObject({ linked: false, x: 0.5 });
    expect(trace.find((p) => p.linked)).toMatchObject({ x: 0.1, timeUs: next.startUs, inside: false });
    expect(trace.at(-1)).toMatchObject({ linked: true, x: 0.5, safeUs: 40_000 });
  });

  it.each([-1, 0, 1])("observes a last touch at join + %i µs without retroactive credit", (delta) => {
    const hits = play([sky(a, b)], [move(join + delta, 100_000)]);
    expect(hits.map((e) => e.grade)).toEqual(Array(2).fill(delta <= 0 ? "exactPlus" : "break"));
  });

  it("never links a terminating segment through a contact on its successor", () => {
    const hits = play([sky(a, b)], [move(join, 900_000)]);
    expect(hits.map((e) => e.grade)).toEqual(["break", "exactPlus"]);
  });

  it.each([149_999, 150_000, 150_001])("applies exhaustion before a departing touch at %i µs", (dt) => {
    const at = T + dt;
    const notes = [sky({ ...a, endUs: at }, { ...b, startUs: at, endUs: at + 20_000 })];
    const hits = play(notes, [move(at, 100_000)]);
    expect(hits.map((e) => e.grade)).toEqual([dt < 150_000 ? "exactPlus" : "break", "break"]);
    expect(hits[1].reason).toBe("penalty");
  });

  it("reconstructs a delayed seam input after a checkpoint and preserves a concurrent Flick", () => {
    const compiled = compilePlayChart(chart(sky(a, b), flick("out", "left", join, 200_000)));
    const late = new PlaySession(compiled);
    const ordered = new PlaySession(compiled);
    const extra = move(join - 10_000, 501_000);
    const last = move(join, 100_000, 501_000);
    ordered.feed([extra, last]);
    late.push(extra);
    late.finish();
    late.push(last);
    const events = late.finish();
    expect(events.map((event) => event.grade)).toEqual(Array(3).fill("exactPlus"));
    expect(events).toEqual(ordered.finish());
    expect(traceFor(late, events.at(-1)!.target)).toEqual(traceFor(ordered, ordered.state.events.at(-1)!.target));
    expect(replay(compiled, late.recording(settings)).finish()).toEqual(events);
  });

  it("carries a resumed contact without treating it as a Flick", () => {
    const input: PlayInput = { kind: "prime", timeUs: join, x: 100_000, keys: [] };
    const hits = play([sky(a, b), flick("out", "left", join)], [input]);
    expect(hits.map((e) => e.grade)).toEqual(["exactPlus", "exactPlus", "break"]);
  });

  it("keeps simultaneous independent chains separate at the same join", () => {
    const other = sky({ ...a, id: "other-a", start: point(800_000, 40_000), end: point(800_000, 40_000) },
      { ...b, id: "other-b" });
    for (const notes of [[sky(a, b), other], [other, sky(a, b)]]) {
      const hits = play(notes, [contact]);
      expect(hits.filter((e) => e.target.noteId === other.id).map((e) => e.grade)).toEqual(["break", "break"]);
      expect(hits.filter((e) => e.target.noteId !== other.id).map((e) => e.grade)).toEqual(["exactPlus", "exactPlus"]);
    }
  });
});
