import { describe, expect, it } from "vitest";
import {
  createPerspectiveLayout,
  GROUND_NOTE_PROFILE,
  groundLanePoint,
  groundPositionAtScreen,
  skyPositionAtScreen,
} from "../src/core";
import { heads, hold, skyArea, track } from "../src/ui/studioScore";

const stage = createPerspectiveLayout(960, 540);

// The illustration writes projected vertices to two decimal places.
function vertices(path: string) {
  return [...path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
}

describe("welcome illustration", () => {
  it("places every head inside one lane on a drawn beat, including the sloping side", () => {
    const beats = vertices(track.beats);
    const { lip, nearDepth } = GROUND_NOTE_PROFILE;
    expect(heads.some(({ lane }) => lane === 0)).toBe(true);
    for (const { lane, face } of heads) {
      const points = vertices(face);
      expect(points).toHaveLength(4);
      const corners = points.map(({ x, y }) => groundPositionAtScreen(stage, x, y)!);
      for (const [i, corner] of corners.entries()) {
        expect(corner.lane).toBe(lane);
        expect(corner.laneCoordinate - lane).toBeCloseTo(i === 0 || i === 3 ? lip : 1 - lip, 3);
      }
      const { y } = groundLanePoint(stage, 1, 0, corners[0].depth + nearDepth);
      expect(beats.some((point) => Math.abs(point.y - y) < 0.02)).toBe(true);
    }
  });

  it("aligns the near Tap with the Hold and keeps the Hold tail on its lane and beat", () => {
    const [front, , tailRight, tailLeft] = vertices(hold.body);
    const [head] = vertices(hold.head.face);
    expect(head.y).toBeGreaterThan(front.y);
    expect(front.y).toBeGreaterThan(vertices(hold.head.face)[3].y);
    expect(heads.some(({ lane, face }) => lane === 1 && vertices(face)[0].y === head.y)).toBe(true);
    for (const { x, y } of [tailLeft, tailRight]) {
      expect(groundPositionAtScreen(stage, x, y)?.lane).toBe(hold.head.lane);
      expect(vertices(track.beats).some((point) => point.y === y)).toBe(true);
    }
  });

  it("starts at the SKY judgement bar and narrows within the projected SKY plane", () => {
    const [left, right] = vertices(skyArea.start);
    const [bar] = vertices(track.skyJudge);
    expect([left.y, right.y]).toEqual([bar.y, bar.y]);
    expect(skyArea.anchor.y).toBeCloseTo(stage.skyJudgeY, 6);
    expect(skyArea.anchor.x).toBeCloseTo((left.x + right.x) / 2, 2);
    const contour = vertices(skyArea.surface);
    const side = contour.length / 2;
    expect(contour[0]).toEqual(left);
    expect(contour.at(-1)).toEqual(right);
    let previousWidth = Infinity;
    for (let i = 0; i < side; i++) {
      const a = contour[i];
      const b = contour[contour.length - 1 - i];
      expect(a.y).toBe(b.y);
      expect(a.x).toBeLessThan(b.x);
      // The rounded start can fall a fraction of a pixel in front of SKY.
      const y = i === 0 ? stage.skyJudgeY : a.y;
      const low = skyPositionAtScreen(stage, a.x, y)!;
      const high = skyPositionAtScreen(stage, b.x, y)!;
      expect(high.ratio - low.ratio).toBeCloseTo(14 / 64, 3);
      expect(b.x - a.x).toBeLessThan(previousWidth);
      previousWidth = b.x - a.x;
    }
  });
});
