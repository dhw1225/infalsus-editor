import {
  applyEasing,
  createGroundHeadShape,
  createPerspectiveLayout,
  GROUND_NOTE_PROFILE,
  groundLaneEdges,
  groundLanePoint,
  groundMaterialBand,
  skyJudgementPoint,
  skyPoint,
  type Easing,
  type PerspectivePoint,
} from "../core";

// Project the illustration once using the editor's 16:9 stage. All notes
// use lane coordinates and normalized depth, never hand-placed SVG pixels.
const stage = createPerspectiveLayout(960, 540);
const near = -0.037; // Extend the track under the judgement bars.
const beat = (index: number) => 0.016 + index * 0.052;

function line(points: PerspectivePoint[]) {
  return "M" + points.map(({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L");
}

function polygon(points: PerspectivePoint[]) {
  return line(points) + "Z";
}

function laneSurface(lane: number) {
  const bottom = groundLaneEdges(stage, lane, near);
  const top = groundLaneEdges(stage, lane, 1);
  return polygon([...bottom, ...top.reverse()]);
}

function rail(lane: number, fraction: number) {
  return line([groundLanePoint(stage, lane, fraction, near), groundLanePoint(stage, lane, fraction, 1)]);
}

function side(lane: 0 | 5) {
  const outer = lane === 0 ? 0 : 1;
  return {
    surface: laneSurface(lane),
    edge: rail(lane, outer),
    accent: rail(lane, outer === 0 ? 0.09 : 0.91),
    judge: line(groundLaneEdges(stage, lane, 0)),
  };
}

const floorRow = (depth: number) =>
  line([groundLanePoint(stage, 1, 0, depth), groundLanePoint(stage, 4, 1, depth)]);

export const track = {
  floor: [1, 2, 3, 4].map(laneSurface).join(""),
  frame: rail(1, 0) + rail(4, 1),
  dividers: [2, 3, 4].map((lane) => rail(lane, 0)).join(""),
  beats: Array.from({ length: 15 }, (_, i) => floorRow(beat(i))).join(""),
  halves: Array.from({ length: 11 }, (_, i) => floorRow(beat(i - 0.5))).join(""),
  judge: floorRow(0),
  left: side(0),
  right: side(5),
  skyJudge: line([skyJudgementPoint(stage, 0), skyJudgementPoint(stage, 1)]),
};

function groundHead(lane: number, row: number) {
  const head = createGroundHeadShape(stage, lane, 1, beat(row));
  return {
    lane,
    face: polygon(head.face),
    inset: polygon(head.inset),
    facet: polygon([head.inset[0], head.inset[2], head.inset[3]]),
    rim: polygon(head.frontRim),
  };
}

function sustainedNote(lane: number, from: number, to: number) {
  const { lip, cap } = GROUND_NOTE_PROFILE;
  const band = (start: number, width: number, depth = beat(from)) =>
    polygon(groundMaterialBand(stage, lane + start, width, depth, beat(to)));
  const core = (width: number) => band((1 - width) / 2, width);
  return {
    head: groundHead(lane, from),
    body: band(lip, 1 - 2 * lip),
    inset: band(cap, 1 - 2 * cap),
    rails: band(lip, lip) + band(1 - 2 * lip, lip),
    light: core(0.12),
    core: core(0.024),
    tail: band(lip, 1 - 2 * lip, beat(to) - 0.0015),
  };
}

export const hold = sustainedNote(4, 0, 2);
const taps = [[1], [1], [0], [3], [4], [1], [1, 4]];
export const heads = [
  hold.head,
  ...taps.flatMap((lanes, row) => lanes.map((lane) => groundHead(lane, row))),
];

// Each eased section touches the next at a shared lateral coordinate.
// Sampling both edges on SKY also narrows the band as it recedes.
const startCenter = 17 / 32;
const turns: [endDepth: number, endCenter: number, easing: Easing][] = [
  [0.036, 7 / 16, "ease-in"], [0.072, 11 / 32, "ease-out"],
  [0.17, 1 / 2, "ease-in"], [0.268, 21 / 32, "ease-out"],
  [0.54, 1 / 2, "ease-in"], [0.812, 11 / 32, "ease-out"],
];

function projectSkyArea() {
  const halfWidth = 7 / 64;
  const left: PerspectivePoint[] = [];
  const right: PerspectivePoint[] = [];
  const middle: PerspectivePoint[] = [];
  function addRow(ratio: number, depth: number) {
    left.push(skyPoint(stage, ratio - halfWidth, depth));
    middle.push(skyPoint(stage, ratio, depth));
    right.push(skyPoint(stage, ratio + halfWidth, depth));
  }

  let depth = 0;
  let center = startCenter;
  addRow(center, depth);
  for (const [endDepth, endCenter, easing] of turns) {
    for (let sample = 1; sample <= 16; sample++) {
      const t = sample / 16;
      const ratio = center + (endCenter - center) * applyEasing(easing, t);
      addRow(ratio, depth + (endDepth - depth) * t);
    }
    depth = endDepth;
    center = endCenter;
  }
  return {
    surface: polygon([...left, ...right.slice().reverse()]),
    edges: line(left) + line(right),
    center: line(middle),
    start: line([left[0], right[0]]),
    anchor: middle[0],
  };
}

export const skyArea = projectSkyArea();
