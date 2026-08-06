import { describe, expect, it } from "vitest";
import { TimeBucketIndex, type TapNote } from "../src/core";

describe("visible timeline index", () => {
  it("queries a 10,000-note synthetic chart without returning the full document", () => {
    const notes: TapNote[] = Array.from({ length: 10_000 }, (_, index) => ({
      id: `note-${index}`,
      type: "tap",
      timeUs: index * 100_000,
      laneStart: index % 6,
      laneSpan: 1,
    }));
    const index = new TimeBucketIndex(notes, (note) => note.timeUs, (note) => note.timeUs);
    const visible = index.query(500_000_000, 501_000_000);

    expect(visible).toHaveLength(11);
    expect(visible[0]?.id).toBe("note-5000");
    expect(visible.at(-1)?.id).toBe("note-5010");
  });

  it("deduplicates multi-bucket ranges and supports negative time", () => {
    const ranges = [
      { id: "lead-in", start: -2_000_000, end: 8_000_000 },
      { id: "later", start: 20_000_000, end: 21_000_000 },
    ];
    const index = new TimeBucketIndex(ranges, (item) => item.start, (item) => item.end);
    expect(index.query(-1_000_000, 7_000_000).map((item) => item.id)).toEqual(["lead-in"]);
  });
});
