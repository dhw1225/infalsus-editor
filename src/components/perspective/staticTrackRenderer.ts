import { Application, FillGradient } from "pixi.js";
import {
  createPerspectiveLayout,
  formatMilliseconds,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  rationalToNumber,
  skyJudgementPoint,
  skyHorizontalGuides,
  skyPoint,
  type DisabledLaneInterval,
  type PerspectivePoint,
  type TimingMap,
} from "../../core";
import {
  acquireGraphics,
  addText,
  clearLayer,
  flatten,
  groundRibbon,
  inView,
  line,
  makeGradient,
  type EditorLayers,
} from "./pixiScene";
import {
  addPerspectiveSurfaceMesh,
  addPerspectiveSurfaceMeshes,
  destroyPerspectiveSurfaceMaterials,
} from "./perspectiveSurfaceMaterial";
import {
  judgementPulseAt,
  type CanvasPalette,
} from "./perspectiveTheme";
import {
  createPerspectivePatternModel,
  type FloorPatternMotif,
  type PatternSide,
  type PerspectivePatternModel,
  type SkyPatternDiamond,
} from "./perspectivePatternModel";

type PerspectiveLayout = ReturnType<typeof createPerspectiveLayout>;

function groundCoordinateRibbon(
  layout: PerspectiveLayout,
  coordinateStart: number,
  coordinateSpan: number,
  nearDepth: number,
  farDepth: number,
): PerspectivePoint[] {
  return [
    groundLaneCoordinatePoint(layout, coordinateStart, nearDepth),
    groundLaneCoordinatePoint(layout, coordinateStart + coordinateSpan, nearDepth),
    groundLaneCoordinatePoint(layout, coordinateStart + coordinateSpan, farDepth),
    groundLaneCoordinatePoint(layout, coordinateStart, farDepth),
  ];
}

function floorMotifPoints(
  layout: PerspectiveLayout,
  motif: FloorPatternMotif,
): PerspectivePoint[] {
  const nearDepth = motif.depth - motif.halfDepth;
  const farDepth = motif.depth + motif.halfDepth;
  const left = motif.laneCoordinate - motif.halfWidth;
  const right = motif.laneCoordinate + motif.halfWidth;
  if (motif.shape === "diamond") {
    return [
      groundLaneCoordinatePoint(layout, motif.laneCoordinate, nearDepth),
      groundLaneCoordinatePoint(layout, right, motif.depth),
      groundLaneCoordinatePoint(layout, motif.laneCoordinate, farDepth),
      groundLaneCoordinatePoint(layout, left, motif.depth),
    ];
  }
  return motif.inverted
    ? [
      groundLaneCoordinatePoint(layout, left, farDepth),
      groundLaneCoordinatePoint(layout, right, farDepth),
      groundLaneCoordinatePoint(layout, motif.laneCoordinate, nearDepth),
    ]
    : [
      groundLaneCoordinatePoint(layout, left, nearDepth),
      groundLaneCoordinatePoint(layout, right, nearDepth),
      groundLaneCoordinatePoint(layout, motif.laneCoordinate, farDepth),
    ];
}

function skyDiamondPoints(
  layout: PerspectiveLayout,
  diamond: SkyPatternDiamond,
): PerspectivePoint[] {
  return [
    skyPoint(layout, diamond.ratio, diamond.depth - diamond.halfDepth),
    skyPoint(layout, diamond.ratio + diamond.halfRatio, diamond.depth),
    skyPoint(layout, diamond.ratio, diamond.depth + diamond.halfDepth),
    skyPoint(layout, diamond.ratio - diamond.halfRatio, diamond.depth),
  ];
}

function atmospherePoint(
  layout: PerspectiveLayout,
  side: PatternSide,
  depth: number,
  outset: number,
  lift = 0,
): PerspectivePoint {
  const boundary = groundBoundaryPoint(layout, side === "left" ? 0 : 6, depth);
  const outsideWidth = side === "left" ? boundary.x : layout.width - boundary.x;
  const x = side === "left"
    ? boundary.x - outsideWidth * outset
    : boundary.x + outsideWidth * outset;
  return {
    x,
    y: Math.max(4, Math.min(layout.height - 4, boundary.y - layout.height * lift)),
  };
}

function rotatedTriangle(
  center: PerspectivePoint,
  radius: number,
  rotation: number,
): PerspectivePoint[] {
  return Array.from({ length: 3 }, (_, index) => {
    const angle = rotation - Math.PI / 2 + index * Math.PI * 2 / 3;
    return {
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    };
  });
}

function addGroovedEdge(
  glowLayer: EditorLayers["trackGlow"],
  coreLayer: EditorLayers["track"],
  points: PerspectivePoint[],
  color: number,
): void {
  const glow = acquireGraphics(glowLayer);
  const groove = acquireGraphics(coreLayer);
  const band = acquireGraphics(coreLayer);
  const core = acquireGraphics(coreLayer);
  const hairline = acquireGraphics(coreLayer);
  line(glow, points).stroke({ color, alpha: 0.17, width: 10 });
  line(groove, points).stroke({ color: 0x05080d, alpha: 0.92, width: 5.6 });
  line(band, points).stroke({ color, alpha: 0.62, width: 3.4 });
  line(core, points).stroke({ color: 0xf5ffff, alpha: 0.88, width: 1.15 });
  line(hairline, points).stroke({ color, alpha: 0.94, width: 0.45 });
  glowLayer.addChild(glow);
  coreLayer.addChild(groove, band, core, hairline);
}

function renderAtmosphere(
  app: Application,
  layers: EditorLayers,
  layout: PerspectiveLayout,
  theme: CanvasPalette,
  pattern: PerspectivePatternModel,
): FillGradient {
  const width = app.screen.width;
  const height = app.screen.height;
  const gradient = makeGradient(theme.background, theme.skyFar);
  const background = acquireGraphics(layers.atmosphere).rect(0, 0, width, height).fill(gradient);
  background.eventMode = "none";
  layers.atmosphere.addChild(background);

  const beams = acquireGraphics(layers.atmosphere);
  for (const beam of pattern.atmosphereBeams) {
    const near = atmospherePoint(
      layout,
      beam.side,
      beam.nearDepth,
      beam.nearOutset,
    );
    const far = atmospherePoint(
      layout,
      beam.side,
      beam.farDepth,
      beam.farOutset,
    );
    line(beams, [near, far]).stroke({
      color: theme.laneDim,
      alpha: beam.alpha,
      width: 1.2,
    });

    const jointDepth = beam.nearDepth + (beam.farDepth - beam.nearDepth) * 0.57;
    const joint = atmospherePoint(
      layout,
      beam.side,
      jointDepth,
      beam.nearOutset + (beam.farOutset - beam.nearOutset) * 0.57,
    );
    const cross = atmospherePoint(
      layout,
      beam.side,
      jointDepth,
      Math.min(0.98, beam.nearOutset + 0.18),
      0.018,
    );
    line(beams, [joint, cross]).stroke({
      color: theme.laneDim,
      alpha: beam.alpha * 0.72,
      width: 0.8,
    });
  }
  beams.eventMode = "none";
  layers.atmosphere.addChild(beams);

  const particles = acquireGraphics(layers.atmosphere);
  for (const triangle of pattern.atmosphereTriangles) {
    const center = atmospherePoint(
      layout,
      triangle.side,
      triangle.depth,
      triangle.outset,
      triangle.lift,
    );
    const perspectiveSize = 0.35 + (1 - triangle.depth) * 0.65;
    const radius = Math.max(
      2.5,
      Math.min(width, height) * 0.0115 * triangle.scale * perspectiveSize,
    );
    particles.poly(flatten(rotatedTriangle(center, radius, triangle.rotation)))
      .stroke({
        color: triangle.side === "left" ? theme.leftEdge : theme.rightEdge,
        alpha: triangle.alpha,
        width: 0.8,
      });
  }
  particles.eventMode = "none";
  layers.atmosphere.addChild(particles);

  const haze = acquireGraphics(layers.atmosphere);
  for (const [offset, alpha, widthPx] of [
    [-6, 0.05, 26],
    [0, 0.12, 10],
    [3, 0.3, 1],
  ] as const) {
    line(haze, [
      { x: 0, y: layout.farGroundY + offset },
      { x: width, y: layout.farGroundY + offset },
    ]).stroke({ color: theme.skyEdge, alpha, width: widthPx });
  }
  haze.eventMode = "none";
  layers.atmosphere.addChild(haze);
  return gradient;
}

export function renderStaticTrack(
  app: Application,
  layers: EditorLayers,
  gradients: FillGradient[],
): FillGradient[] {
  const theme = layers.palette;
  const pattern = createPerspectivePatternModel(layers.capabilities.visualSeed);
  destroyPerspectiveSurfaceMaterials(layers);
  clearLayer(layers.atmosphere);
  clearLayer(layers.trackGlow);
  clearLayer(layers.track);
  gradients.forEach((gradient) => gradient.destroy());
  const layout = createPerspectiveLayout(app.screen.width, app.screen.height);
  const atmosphereGradient = renderAtmosphere(app, layers, layout, theme, pattern);
  const floorGradient = makeGradient(theme.floorNear, theme.floorFar);
  const leftGradient = makeGradient(theme.leftSideNear, theme.leftSideFar);
  const rightGradient = makeGradient(theme.rightSideNear, theme.rightSideFar);
  const skyGradient = makeGradient(theme.skyNear, theme.skyFar);
  const nextGradients = [
    atmosphereGradient,
    floorGradient,
    leftGradient,
    rightGradient,
    skyGradient,
  ];

  const floorUnderlay = acquireGraphics(layers.track)
    .poly(flatten(groundRibbon(layout, 1, 4, 0, 1)))
    .fill({ color: theme.floorFar, alpha: 0.98 });
  floorUnderlay.stroke({ color: theme.lane, alpha: 0.18, width: 5 });
  layers.track.addChild(floorUnderlay);

  addPerspectiveSurfaceMeshes(
    layers,
    layers.track,
    Array.from({ length: 4 }, (_, index) => groundRibbon(layout, index + 1, 1, 0, 1)),
    "floor",
  );
  for (let lane = 1; lane <= 4; lane += 1) {
    const polygon = groundRibbon(layout, lane, 1, 0, 1);
    const floor = acquireGraphics(layers.track).poly(flatten(polygon));
    if (!layers.capabilities.highQualityFilters) floor.fill(floorGradient);
    floor.stroke({ color: theme.floorInset, alpha: 0.92, width: 1 });
    const inset = acquireGraphics(layers.track)
      .poly(flatten(groundCoordinateRibbon(layout, lane + 0.055, 0.89, 0.012, 0.985)))
      .fill({ color: theme.background, alpha: lane % 2 === 0 ? 0.23 : 0.18 });
    layers.track.addChild(floor, inset);
  }

  const floorPanels = acquireGraphics(layers.track);
  for (const [nearDepth, farDepth] of [
    [0.055, 0.15],
    [0.255, 0.37],
    [0.515, 0.65],
    [0.79, 0.91],
  ] as const) {
    floorPanels
      .poly(flatten(groundCoordinateRibbon(layout, 1.045, 3.91, nearDepth, farDepth)))
      .fill({ color: theme.background, alpha: 0.085 });
  }
  floorPanels.eventMode = "none";
  layers.track.addChild(floorPanels);

  const floorPinstripes = acquireGraphics(layers.track);
  for (let lane = 1; lane <= 4; lane += 1) {
    for (const offset of [0.105, 0.865]) {
      floorPinstripes
        .poly(flatten(groundCoordinateRibbon(layout, lane + offset, 0.012, 0.02, 0.985)))
        .fill({ color: theme.laneDim, alpha: 0.18 });
    }
  }
  floorPinstripes.eventMode = "none";
  layers.track.addChild(floorPinstripes);

  const floorMotifs = acquireGraphics(layers.track);
  for (const motif of pattern.floorMotifs) {
    floorMotifs.poly(flatten(floorMotifPoints(layout, motif)))
      .fill({
        color: motif.shape === "diamond" ? theme.floorInset : theme.background,
        alpha: motif.alpha,
      })
      .stroke({ color: theme.laneDim, alpha: motif.alpha * 1.35, width: 0.65 });
  }
  floorMotifs.eventMode = "none";
  layers.track.addChild(floorMotifs);

  const minorRuler = acquireGraphics(layers.track);
  const majorRuler = acquireGraphics(layers.track);
  pattern.rulerDepths.forEach((depth, index) => {
    const major = index % 4 === 0;
    const halfWidth = major ? 0.115 : 0.052;
    line(major ? majorRuler : minorRuler, [
      groundLaneCoordinatePoint(layout, 3 - halfWidth, depth),
      groundLaneCoordinatePoint(layout, 3 + halfWidth, depth),
    ]);
  });
  minorRuler.stroke({ color: theme.laneDim, alpha: 0.22, width: 0.65 });
  majorRuler.stroke({ color: theme.lane, alpha: 0.26, width: 0.9 });
  layers.track.addChild(minorRuler, majorRuler);

  const leftSidePolygon = groundRibbon(layout, 0, 1, 0, 1);
  const rightSidePolygon = groundRibbon(layout, 5, 1, 0, 1);
  addPerspectiveSurfaceMesh(layers, layers.track, leftSidePolygon, "left-side");
  addPerspectiveSurfaceMesh(layers, layers.track, rightSidePolygon, "right-side");
  const leftSide = acquireGraphics(layers.track).poly(flatten(leftSidePolygon));
  const rightSide = acquireGraphics(layers.track).poly(flatten(rightSidePolygon));
  if (!layers.capabilities.highQualityFilters) {
    leftSide.fill(leftGradient);
    rightSide.fill(rightGradient);
  }
  leftSide.stroke({ color: theme.leftEdge, alpha: 0.62, width: 1.4 });
  rightSide.stroke({ color: theme.rightEdge, alpha: 0.62, width: 1.4 });
  layers.track.addChild(leftSide, rightSide);

  const leftGutter = acquireGraphics(layers.track)
    .poly(flatten(groundCoordinateRibbon(layout, 0.82, 0.18, 0, 1)))
    .fill({ color: theme.background, alpha: 0.72 })
    .stroke({ color: theme.leftEdge, alpha: 0.2, width: 0.8 });
  const rightGutter = acquireGraphics(layers.track)
    .poly(flatten(groundCoordinateRibbon(layout, 5, 0.18, 0, 1)))
    .fill({ color: theme.background, alpha: 0.72 })
    .stroke({ color: theme.rightEdge, alpha: 0.2, width: 0.8 });
  layers.track.addChild(leftGutter, rightGutter);

  const scanBands = acquireGraphics(layers.track);
  for (const depth of [0.08, 0.17, 0.29, 0.44, 0.62, 0.82]) {
    const thickness = 0.0025 + depth * 0.002;
    scanBands.poly(flatten(groundRibbon(layout, 1, 4, depth, Math.min(1, depth + thickness))))
      .fill({ color: theme.lane, alpha: 0.055 + depth * 0.025 });
  }
  scanBands.eventMode = "none";
  layers.track.addChild(scanBands);

  const sideRibs = acquireGraphics(layers.track);
  const sideBraces = acquireGraphics(layers.track);
  pattern.sideBraceDepths.forEach((depth, index) => {
    const target = index % 3 === 0 ? sideBraces : sideRibs;
    line(target, [
      groundBoundaryPoint(layout, 0, depth),
      groundBoundaryPoint(layout, 1, depth),
    ]);
    line(target, [
      groundBoundaryPoint(layout, 5, depth),
      groundBoundaryPoint(layout, 6, depth),
    ]);
  });
  sideRibs.stroke({ color: theme.laneDim, alpha: 0.25, width: 0.75 });
  sideBraces.stroke({ color: theme.skyEdge, alpha: 0.24, width: 1.25 });
  layers.track.addChild(sideRibs, sideBraces);

  const sideChevrons = acquireGraphics(layers.track);
  pattern.sideBraceDepths.filter((_, index) => index % 3 === 1).forEach((depth) => {
    const nearDepth = Math.max(0, depth - 0.016);
    const farDepth = Math.min(1, depth + 0.018);
    line(sideChevrons, [
      groundLaneCoordinatePoint(layout, 0.08, nearDepth),
      groundLaneCoordinatePoint(layout, 0.52, farDepth),
      groundLaneCoordinatePoint(layout, 0.82, nearDepth),
    ]);
    line(sideChevrons, [
      groundLaneCoordinatePoint(layout, 5.92, nearDepth),
      groundLaneCoordinatePoint(layout, 5.48, farDepth),
      groundLaneCoordinatePoint(layout, 5.18, nearDepth),
    ]);
  });
  sideChevrons.stroke({ color: theme.skyEdge, alpha: 0.15, width: 0.8 });
  layers.track.addChild(sideChevrons);

  const longitudinalGlow = acquireGraphics(layers.trackGlow);
  const longitudinalCore = acquireGraphics(layers.track);
  for (let boundary = 1; boundary <= 5; boundary += 1) {
    const points = [
      groundBoundaryPoint(layout, boundary, 0),
      groundBoundaryPoint(layout, boundary, 1),
    ];
    line(longitudinalGlow, points);
    line(longitudinalCore, points);
  }
  longitudinalGlow.stroke({ color: theme.lane, alpha: 0.12, width: 5 });
  longitudinalCore.stroke({ color: theme.laneDim, alpha: 0.82, width: 1 });
  layers.trackGlow.addChild(longitudinalGlow);
  layers.track.addChild(longitudinalCore);

  const leftGrooves = acquireGraphics(layers.track);
  const rightGrooves = acquireGraphics(layers.track);
  for (const coordinate of pattern.sideGrooveCoordinates) {
    const target = coordinate < 1 ? leftGrooves : rightGrooves;
    line(target, [
      groundLaneCoordinatePoint(layout, coordinate, 0),
      groundLaneCoordinatePoint(layout, coordinate, 1),
    ]);
  }
  leftGrooves.stroke({ color: theme.leftEdge, alpha: 0.27, width: 0.65 });
  rightGrooves.stroke({ color: theme.rightEdge, alpha: 0.27, width: 0.65 });
  layers.track.addChild(leftGrooves, rightGrooves);

  addGroovedEdge(
    layers.trackGlow,
    layers.track,
    [groundBoundaryPoint(layout, 0, 0), groundBoundaryPoint(layout, 0, 1)],
    theme.leftEdge,
  );
  addGroovedEdge(
    layers.trackGlow,
    layers.track,
    [groundBoundaryPoint(layout, 6, 0), groundBoundaryPoint(layout, 6, 1)],
    theme.rightEdge,
  );

  const leftEdgeInlays = acquireGraphics(layers.track);
  const rightEdgeInlays = acquireGraphics(layers.track);
  for (const coordinate of [0.035, 0.075]) {
    line(leftEdgeInlays, [
      groundLaneCoordinatePoint(layout, coordinate, 0),
      groundLaneCoordinatePoint(layout, coordinate, 1),
    ]);
    line(rightEdgeInlays, [
      groundLaneCoordinatePoint(layout, 6 - coordinate, 0),
      groundLaneCoordinatePoint(layout, 6 - coordinate, 1),
    ]);
  }
  leftEdgeInlays.stroke({ color: theme.leftEdge, alpha: 0.52, width: 0.65 });
  rightEdgeInlays.stroke({ color: theme.rightEdge, alpha: 0.52, width: 0.65 });
  layers.track.addChild(leftEdgeInlays, rightEdgeInlays);

  const skyPolygon = [
    skyPoint(layout, 0, 0),
    skyPoint(layout, 1, 0),
    skyPoint(layout, 1, 1),
    skyPoint(layout, 0, 1),
  ];
  addPerspectiveSurfaceMesh(layers, layers.track, skyPolygon, "sky");
  const skyPlane = acquireGraphics(layers.track).poly(flatten(skyPolygon));
  if (!layers.capabilities.highQualityFilters) skyPlane.fill({ fill: skyGradient, alpha: 0.2 });
  skyPlane.stroke({ color: theme.skyEdge, alpha: 0.34, width: 1.2 });
  const skyInset = acquireGraphics(layers.track).poly(flatten([
    skyPoint(layout, 0.035, 0.015),
    skyPoint(layout, 0.965, 0.015),
    skyPoint(layout, 0.965, 0.985),
    skyPoint(layout, 0.035, 0.985),
  ])).fill({ color: theme.skyNear, alpha: 0.045 });
  layers.track.addChild(skyPlane, skyInset);

  const skyMotifs = acquireGraphics(layers.track);
  for (const diamond of pattern.skyDiamonds) {
    skyMotifs.poly(flatten(skyDiamondPoints(layout, diamond)))
      .fill({ color: theme.background, alpha: diamond.alpha })
      .stroke({ color: theme.skyEdge, alpha: diamond.alpha * 1.35, width: 0.7 });
  }
  skyMotifs.eventMode = "none";
  layers.track.addChild(skyMotifs);

  const skyLattice = acquireGraphics(layers.track);
  for (const depth of [0.18, 0.38, 0.62, 0.82]) {
    line(skyLattice, [skyPoint(layout, 0, depth), skyPoint(layout, 1, depth)]);
  }
  skyLattice.stroke({ color: theme.skyEdge, alpha: 0.065, width: 0.8 });
  layers.track.addChild(skyLattice);

  const frontGlow = acquireGraphics(layers.trackGlow);
  const frontGroove = acquireGraphics(layers.track);
  const frontBand = acquireGraphics(layers.track);
  const frontCore = acquireGraphics(layers.track);
  const frontHighlight = acquireGraphics(layers.track);
  const leftFront = [groundBoundaryPoint(layout, 0, 0), groundBoundaryPoint(layout, 1, 0)];
  const mainFront = [groundBoundaryPoint(layout, 1, 0), groundBoundaryPoint(layout, 5, 0)];
  const rightFront = [groundBoundaryPoint(layout, 5, 0), groundBoundaryPoint(layout, 6, 0)];
  line(frontGlow, leftFront).stroke({ color: theme.leftEdge, alpha: 0.2, width: 16 });
  line(frontGlow, mainFront).stroke({ color: theme.lane, alpha: 0.22, width: 16 });
  line(frontGlow, rightFront).stroke({ color: theme.rightEdge, alpha: 0.2, width: 16 });
  line(frontGroove, leftFront).stroke({ color: theme.background, alpha: 0.94, width: 7 });
  line(frontGroove, mainFront).stroke({ color: theme.background, alpha: 0.94, width: 7 });
  line(frontGroove, rightFront).stroke({ color: theme.background, alpha: 0.94, width: 7 });
  line(frontBand, leftFront).stroke({ color: theme.leftEdge, alpha: 0.56, width: 4.6 });
  line(frontBand, mainFront).stroke({ color: theme.lane, alpha: 0.58, width: 4.6 });
  line(frontBand, rightFront).stroke({ color: theme.rightEdge, alpha: 0.56, width: 4.6 });
  line(frontCore, leftFront).stroke({ color: theme.leftEdge, alpha: 0.94, width: 3.2 });
  line(frontCore, mainFront).stroke({ color: theme.surfaceGroundEdge, alpha: 0.98, width: 3.2 });
  line(frontCore, rightFront).stroke({ color: theme.rightEdge, alpha: 0.94, width: 3.2 });
  line(frontHighlight, mainFront).stroke({ color: theme.selected, alpha: 0.72, width: 1 });
  layers.trackGlow.addChild(frontGlow);
  layers.track.addChild(frontGroove, frontBand, frontCore, frontHighlight);
  return nextGradients;
}

export function renderSurfaceHighlights(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  highlightedGround: boolean,
  highlightedSky: boolean,
): void {
  const theme = layers.palette;
  const addSurfaceHighlight = (
    polygon: PerspectivePoint[],
    fillColor: number,
    fillAlpha: number,
    edgeColor: number,
    edgeAlpha: number,
  ) => {
    const glow = acquireGraphics(layers.surfaceHighlight)
      .poly(flatten(polygon))
      .stroke({ color: edgeColor, alpha: edgeAlpha * 0.28, width: 7 });
    const highlight = acquireGraphics(layers.surfaceHighlight)
      .poly(flatten(polygon))
      .fill({ color: fillColor, alpha: fillAlpha })
      .stroke({ color: edgeColor, alpha: edgeAlpha, width: 1 });
    glow.eventMode = "none";
    highlight.eventMode = "none";
    layers.surfaceHighlight.addChild(glow, highlight);
  };
  if (highlightedGround) {
    addSurfaceHighlight(groundRibbon(layout, 0, 1, 0, 1), theme.surfaceGround, 0.15, theme.leftEdge, 0.36);
    addSurfaceHighlight(
      groundRibbon(layout, 1, 4, 0, 1),
      theme.surfaceGround,
      0.195,
      theme.surfaceGroundEdge,
      0.42,
    );
    addSurfaceHighlight(groundRibbon(layout, 5, 1, 0, 1), theme.surfaceGround, 0.15, theme.rightEdge, 0.36);
  }
  if (highlightedSky) {
    addSurfaceHighlight(
      [
        skyPoint(layout, 0, 0),
        skyPoint(layout, 1, 0),
        skyPoint(layout, 1, 1),
        skyPoint(layout, 0, 1),
      ],
      theme.surfaceSky,
      0.225,
      theme.surfaceSkyEdge,
      0.48,
    );
  }
}

export function renderLaneOffShadows(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  intervals: readonly DisabledLaneInterval[],
  depthFor: (timeUs: number) => number,
): void {
  const theme = layers.palette;
  const hiddenLanes = acquireGraphics(layers.grid);
  hiddenLanes.eventMode = "none";
  for (const interval of intervals) {
    const startDepth = depthFor(interval.startUs);
    const endDepth = depthFor(interval.endUs);
    hiddenLanes.poly(flatten(groundRibbon(layout, interval.lane, 1, startDepth, endDepth)))
      .fill({ color: theme.background, alpha: 0.72 })
      .stroke({ color: theme.laneDim, alpha: 0.42, width: 1 });
  }
  layers.grid.addChild(hiddenLanes);
}

export function renderSkyHorizontalGrid(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  horizontalDenominator: number | undefined,
  active: boolean,
): number {
  if (horizontalDenominator === undefined) return 0;
  const theme = layers.palette;
  const guides = skyHorizontalGuides(horizontalDenominator);
  const minorGrid = acquireGraphics(layers.skyHorizontalGrid);
  const majorGrid = acquireGraphics(layers.skyHorizontalGrid);
  const centerGrid = acquireGraphics(layers.skyHorizontalGrid);
  for (const guide of guides) {
    const target = guide.emphasis === "minor"
      ? minorGrid
      : guide.emphasis === "major" ? majorGrid : centerGrid;
    line(target, [
      skyPoint(layout, guide.ratio, 0),
      skyPoint(layout, guide.ratio, 1),
    ]);
  }
  minorGrid
    .stroke({
      color: theme.skyEdge,
      alpha: active ? 0.09 : 0.035,
      width: active ? 0.8 : 0.6,
    });
  majorGrid.stroke({ color: theme.skyEdge, alpha: 0.14, width: 1 });
  centerGrid.stroke({ color: theme.skyEdge, alpha: 0.18, width: 1.15 });
  minorGrid.eventMode = "none";
  majorGrid.eventMode = "none";
  centerGrid.eventMode = "none";
  return guides.length;
}

export function renderTimingGrid(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  timing: TimingMap,
  startUs: number,
  endUs: number,
  snapSubdivision: number,
  showGroundGrid: boolean,
  showSkyGrid: boolean,
  depthFor: (timeUs: number) => number,
): void {
  if (!showGroundGrid && !showSkyGrid) return;
  const theme = layers.palette;
  const minorGrid = acquireGraphics(layers.grid);
  const beatGrid = acquireGraphics(layers.grid);
  const measureGlow = acquireGraphics(layers.grid);
  const measureGrid = acquireGraphics(layers.grid);
  for (const gridLine of timing.gridLines(startUs, endUs, snapSubdivision)) {
    const depth = depthFor(gridLine.timeUs);
    if (!inView(depth)) continue;
    const targets = gridLine.major
      ? [measureGlow, measureGrid]
      : [Number.isInteger(gridLine.beat) ? beatGrid : minorGrid];
    for (const target of targets) {
      if (showGroundGrid) {
        line(target, Array.from(
          { length: 7 },
          (_, index) => groundBoundaryPoint(layout, index, depth),
        ));
      }
      if (showSkyGrid) {
        line(target, [skyPoint(layout, 0, depth), skyPoint(layout, 1, depth)]);
      }
    }
    if (showGroundGrid && gridLine.major) {
      const barBeats = rationalToNumber(timing.barBeatsAt(gridLine.timeUs));
      const measure = Math.floor(gridLine.beat / Math.max(0.000_001, barBeats)) + 1;
      const marker = groundBoundaryPoint(layout, 0, depth);
      addText(layers.grid, String(measure), marker.x - 27, marker.y - 7, 9, theme.measure);
    }
  }
  minorGrid.stroke({ color: theme.subdivision, alpha: 0.38, width: 1 });
  beatGrid.stroke({ color: theme.beat, alpha: 0.64, width: 1.2 });
  measureGlow.stroke({ color: theme.measure, alpha: 0.1, width: 5 });
  measureGrid.stroke({ color: theme.measure, alpha: 0.88, width: 1.8 });
  layers.grid.addChild(minorGrid, beatGrid, measureGlow, measureGrid);
}

export function renderJudgementLines(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  width: number,
  currentTimeUs: number,
): void {
  const theme = layers.palette;
  const pulse = judgementPulseAt(currentTimeUs);
  const skyHalo = acquireGraphics(layers.overlay);
  const skyGlow = acquireGraphics(layers.overlay);
  const skyCore = acquireGraphics(layers.overlay);
  const skyLine = [skyJudgementPoint(layout, 0), skyJudgementPoint(layout, 1)];
  line(skyHalo, skyLine).stroke({ color: theme.skyAreaGlow, alpha: 0.08 * pulse, width: 22 });
  line(skyGlow, skyLine).stroke({ color: theme.skyEdge, alpha: 0.28 * pulse, width: 10 });
  line(skyCore, skyLine).stroke({ color: theme.skyAreaEdge, alpha: 0.94, width: 2.6 });

  const groundHalo = acquireGraphics(layers.overlay);
  const groundCore = acquireGraphics(layers.overlay);
  const groundLine = [groundBoundaryPoint(layout, 0, 0), groundBoundaryPoint(layout, 6, 0)];
  line(groundHalo, groundLine).stroke({ color: theme.lane, alpha: 0.08 * pulse, width: 22 });
  line(groundCore, groundLine).stroke({ color: theme.surfaceGroundEdge, alpha: 0.58, width: 1.2 });
  layers.overlay.addChild(groundHalo, groundCore, skyHalo, skyGlow, skyCore);

  const groundLeft = groundBoundaryPoint(layout, 0, 0);
  const groundRight = groundBoundaryPoint(layout, 6, 0);
  addText(layers.overlay, "GROUND", Math.max(8, groundLeft.x + 6), layout.groundJudgeY + 9, 9, theme.lane);
  addText(layers.overlay, "SKY", Math.max(8, skyLine[0].x + 12), layout.skyJudgeY - 19, 9, theme.skyEdge);
  addText(
    layers.overlay,
    formatMilliseconds(currentTimeUs),
    Math.min(width - 90, groundRight.x - 70),
    layout.groundJudgeY + 9,
    9,
    theme.lane,
  );
}
