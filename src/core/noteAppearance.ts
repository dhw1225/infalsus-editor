import { groundSpanPoints, type PerspectiveLayout, type PerspectivePoint } from "./perspective";

/** Original material dimensions in lane/depth units, independent of screen pixels. */
export const GROUND_NOTE_PROFILE = Object.freeze({
  nearDepth: 0.0065,
  farDepth: 0.0115,
  lip: 0.025,
  cap: 0.09,
  bevelDepth: 0.002,
});

export function groundMaterialBand(
  layout: PerspectiveLayout, laneStart: number, laneSpan: number,
  nearDepth: number, farDepth: number,
): PerspectivePoint[] {
  const near = Math.max(0, nearDepth);
  const far = Math.min(1, farDepth);
  if (far <= near || laneSpan <= 0) return [];
  return [
    ...groundSpanPoints(layout, laneStart, laneSpan, near),
    ...groundSpanPoints(layout, laneStart, laneSpan, far).reverse(),
  ];
}

/** Caps belong to the object, never to the intermediate lanes of a wide note. */
export function createGroundHeadShape(
  layout: PerspectiveLayout, laneStart: number, laneSpan: number, depth: number,
) {
  const p = GROUND_NOTE_PROFILE;
  const near = depth - p.nearDepth;
  const far = depth + p.farDepth;
  const band = (start: number, width: number, a = near, b = far) =>
    groundMaterialBand(layout, start, width, a, b);
  return {
    outer: band(laneStart, laneSpan),
    face: band(laneStart + p.lip, laneSpan - p.lip * 2),
    inset: band(laneStart + p.cap, laneSpan - p.cap * 2, near + p.bevelDepth, far - p.bevelDepth),
    leftCap: band(laneStart + p.lip, p.cap - p.lip),
    rightCap: band(laneStart + laneSpan - p.cap, p.cap - p.lip),
    frontRim: band(laneStart + p.lip, laneSpan - p.lip * 2, near, near + p.bevelDepth),
    backRim: band(laneStart + p.lip, laneSpan - p.lip * 2, far - p.bevelDepth, far),
    shading: Array.from({ length: 5 }, (_, index) => {
      const a = near + p.bevelDepth;
      const length = far - p.bevelDepth - a;
      return band(laneStart + p.cap, laneSpan - p.cap * 2,
        a + length * index / 5, a + length * (index + 1) / 5);
    }),
  };
}
