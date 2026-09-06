import { projectGamePoint, type PlayfieldViewport, type Vec3 } from "../../src/core/playfieldGeometry";

/** Fixed native anchors; screenshot observations live separately in the JSON fixture. */
export function evaluatePlayfieldReference(viewport: PlayfieldViewport) {
  const z = -1.499999046;
  const project = (point: Vec3) => projectGamePoint(viewport, point);
  const ground = project({ x: 0.002000305, y: 0, z });
  const sky = project({ x: 0.002000305, y: 0.469809979, z });
  const far = project({ x: 0.002000305, y: 0, z: 18.681812286 });
  const lines = {
    ground: [project({ x: 0.002000305 - 0.804004431, y: 0.001100241, z }), project({ x: 0.002000305 + 0.804004431, y: 0.001100241, z })],
    sky: [project({ x: -1.497999695, y: 0.469809979, z }), project({ x: 1.502000305, y: 0.469809979, z })],
    far: [project({ x: -0.8, y: 0, z: 18.681812286 }), project({ x: 0.8, y: 0, z: 18.681812286 })],
    leftFrame: [project({ x: -0.807999697, y: 0, z }), project({ x: -0.807999697, y: 0, z: 18.681812286 })],
    rightFrame: [project({ x: 0.812000307, y: 0, z }), project({ x: 0.812000307, y: 0, z: 18.681812286 })],
    leftJudge: [-1, 1].map((sign) => project({ x: -0.975308683 + sign * 0.317484587 / 2, y: 0.169654727 - sign * 0.317485794 / 2, z })),
    rightJudge: [-1, 1].map((sign) => project({ x: 0.979521486 + sign * 0.317257822 / 2, y: 0.169670269 + sign * 0.317257762 / 2, z })),
  };
  const xAtY = (line: { x: number; y: number }[], y: number) => line[0].x + (line[1].x - line[0].x) * (y - line[0].y) / (line[1].y - line[0].y);
  const values: Record<string, number> = {
    ground: ground.y, sky: sky.y, far: far.y,
    groundWidth: lines.ground[1].x - lines.ground[0].x,
    leftFrame: xAtY(lines.leftFrame, 950), rightFrame: xAtY(lines.rightFrame, 950),
    leftJudge: xAtY(lines.leftJudge, 1010), rightJudge: xAtY(lines.rightJudge, 1010),
  };
  return { values, lines, anchors: { ground, sky, far } };
}
