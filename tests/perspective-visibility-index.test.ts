import { describe, expect, it } from "vitest";
import {
  createPerspectiveVisibilityIndex,
} from "../src/components/perspective/perspectiveVisibilityIndex";
import type { ControlEvent, NoteV1 } from "../src/core";

const rational = { numerator: 1, denominator: 2 } as const;

function tap(id: string, timeUs: number): NoteV1 {
  return { id, type: "tap", timeUs, laneStart: 0, laneSpan: 1 };
}

function hold(id: string, timeUs: number, durationUs: number): NoteV1 {
  return { id, type: "hold", timeUs, durationUs, laneStart: 0, laneSpan: 1 };
}

function flick(id: string, timeUs: number): NoteV1 {
  return {
    id,
    type: "flick",
    timeUs,
    center: rational,
    width: rational,
    direction: "left",
  };
}

function skyArea(id: string, startUs: number, endUs: number): NoteV1 {
  return {
    id,
    type: "field",
    segments: [{
      id: `${id}:segment`,
      startUs,
      endUs,
      start: { center: rational, width: rational },
      end: { center: rational, width: rational },
      leftEasing: "linear",
      rightEasing: "linear",
    }],
  };
}

function event(id: string, timeUs: number): ControlEvent {
  return {
    id,
    type: "scroll-speed",
    timeUs,
    multiplierMicro: 1_000_000,
  };
}

describe("perspective visibility index", () => {
  it("returns immutable empty results for an empty chart", () => {
    const index = createPerspectiveVisibilityIndex({ notes: [], events: [] });
    const result = index.query(0, 1_000);

    expect(index.noteCount).toBe(0);
    expect(index.eventCount).toBe(0);
    expect(result).toEqual({ notes: [], events: [] });
    expect(Object.isFrozen(index)).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.notes)).toBe(true);
    expect(Object.isFrozen(result.events)).toBe(true);
  });

  it("uses inclusive boundaries for point and duration objects", () => {
    const notes = [
      tap("before", 99),
      tap("at-start", 100),
      flick("at-end", 200),
      hold("ending-at-start", 50, 50),
      hold("starting-at-end", 200, 75),
      tap("after", 201),
    ];
    const events = [event("event-at-start", 100), event("event-after", 201)];
    const result = createPerspectiveVisibilityIndex({ notes, events }).query(100, 200);

    expect(result.notes.map(({ id }) => id)).toEqual([
      "at-start",
      "at-end",
      "ending-at-start",
      "starting-at-end",
    ]);
    expect(result.events.map(({ id }) => id)).toEqual(["event-at-start"]);
  });

  it("finds long Hold and SkyArea spans without duplicating either object", () => {
    const notes = [
      hold("long-hold", -10_000_000, 30_000_000),
      skyArea("long-sky", -20_000_000, 40_000_000),
      tap("outside", 50_000_000),
    ];
    const index = createPerspectiveVisibilityIndex({ notes, events: [] });

    expect(index.query(1_000, 2_000).notes.map(({ id }) => id)).toEqual([
      "long-hold",
      "long-sky",
    ]);
    expect(index.query(1_000, 2_000).notes.map(({ id }) => id)).toEqual([
      "long-hold",
      "long-sky",
    ]);
  });

  it("accepts unordered inputs and reversed windows while preserving source order", () => {
    const notes = [tap("late", 900), tap("early", 200), hold("middle", 400, 200)];
    const events = [event("late-event", 800), event("early-event", 200)];
    const originalNotes = [...notes];
    const originalEvents = [...events];
    const index = createPerspectiveVisibilityIndex({ notes, events });

    const first = index.query(850, 150);
    const second = index.query(850, 150);
    expect(first.notes.map(({ id }) => id)).toEqual(["early", "middle"]);
    expect(first.events.map(({ id }) => id)).toEqual(["late-event", "early-event"]);
    expect(second.notes).toEqual(first.notes);
    expect(second.events).toEqual(first.events);
    expect(notes).toEqual(originalNotes);
    expect(events).toEqual(originalEvents);
  });

  it("queries a 30k-note index without changing the source collection", () => {
    const notes = Array.from({ length: 30_000 }, (_, index) => (
      index % 3 === 0
        ? hold(`note-${index}`, index * 1_000, 1_500)
        : tap(`note-${index}`, index * 1_000)
    ));
    const first = notes[0];
    const last = notes.at(-1);
    const index = createPerspectiveVisibilityIndex({ notes, events: [] });
    const result = index.query(15_000_000, 15_002_000);

    expect(index.noteCount).toBe(30_000);
    expect(result.notes.map(({ id }) => id)).toEqual([
      "note-15000",
      "note-15001",
      "note-15002",
    ]);
    expect(notes).toHaveLength(30_000);
    expect(notes[0]).toBe(first);
    expect(notes.at(-1)).toBe(last);
  });
});
