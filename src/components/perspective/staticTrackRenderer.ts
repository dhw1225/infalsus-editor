import { Application, FillGradient, Graphics } from "pixi.js";
import {
  createPerspectiveLayout,
  formatMilliseconds,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  rationalToNumber,
  skyJudgementPoint,
  skyPoint,
  type DisabledLaneInterval,
  type PerspectivePoint,
  type TimingMap,
} from "../../core";
import {
  addText,
  clearLayer,
  flatten,
  groundRibbon,
  inView,
  line,
  makeGradient,
  type EditorLayers,
} from "./pixiScene";
import { PERSPECTIVE_THEME as THEME, type CanvasPalette } from "./perspectiveTheme";

export function renderStaticTrack(
  app: Application,
  layers: EditorLayers,
  gradients: FillGradient[],
  palette: CanvasPalette = THEME,
): FillGradient[] {
  Object.assign(THEME, palette);
  clearLayer(layers.track);
  gradients.forEach((gradient) => gradient.destroy());
  const layout = createPerspectiveLayout(app.screen.width, app.screen.height);
  const floorGradient = makeGradient(THEME.floorNear, THEME.floorFar);
  const leftGradient = makeGradient(THEME.leftSideNear, THEME.leftSideFar);
  const rightGradient = makeGradient(THEME.rightSideNear, THEME.rightSideFar);
  const skyGradient = makeGradient(THEME.skyNear, THEME.skyFar);
  const nextGradients = [floorGradient, leftGradient, rightGradient, skyGradient];

  for (let lane = 1; lane <= 4; lane += 1) {
    const polygon = groundRibbon(layout, lane, 1, 0, 1);
    const floor = new Graphics().poly(flatten(polygon)).fill(floorGradient);
    floor.stroke({ color: THEME.floorInset, alpha: 0.9, width: 1 });
    layers.track.addChild(floor);
  }
  const leftSide = new Graphics().poly(flatten(groundRibbon(layout, 0, 1, 0, 1)))
    .fill(leftGradient)
    .stroke({ color: THEME.leftEdge, alpha: 0.75, width: 1.4 });
  const rightSide = new Graphics().poly(flatten(groundRibbon(layout, 5, 1, 0, 1)))
    .fill(rightGradient)
    .stroke({ color: THEME.rightEdge, alpha: 0.75, width: 1.4 });
  layers.track.addChild(leftSide, rightSide);

  const longitudinal = new Graphics();
  for (let boundary = 1; boundary <= 5; boundary += 1) {
    line(longitudinal, [
      groundBoundaryPoint(layout, boundary, 0),
      groundBoundaryPoint(layout, boundary, 1),
    ]);
  }
  for (const coordinate of [0.2, 0.4, 0.6, 0.8, 5.2, 5.4, 5.6, 5.8]) {
    line(longitudinal, [
      groundLaneCoordinatePoint(layout, coordinate, 0),
      groundLaneCoordinatePoint(layout, coordinate, 1),
    ]);
  }
  longitudinal.stroke({ color: THEME.laneDim, alpha: 0.74, width: 1 });
  layers.track.addChild(longitudinal);

  const skyPlane = new Graphics().poly(flatten([
    skyPoint(layout, 0, 0),
    skyPoint(layout, 1, 0),
    skyPoint(layout, 1, 1),
    skyPoint(layout, 0, 1),
  ])).fill({ fill: skyGradient, alpha: 0.18 });
  skyPlane.stroke({ color: THEME.skyEdge, alpha: 0.26, width: 1.2 });
  layers.track.addChild(skyPlane);

  const frontGlow = new Graphics();
  const frontCore = new Graphics();
  const leftFront = [groundBoundaryPoint(layout, 0, 0), groundBoundaryPoint(layout, 1, 0)];
  const mainFront = [groundBoundaryPoint(layout, 1, 0), groundBoundaryPoint(layout, 5, 0)];
  const rightFront = [groundBoundaryPoint(layout, 5, 0), groundBoundaryPoint(layout, 6, 0)];
  line(frontGlow, leftFront).stroke({ color: THEME.leftEdge, alpha: 0.3, width: 10 });
  line(frontGlow, mainFront).stroke({ color: THEME.lane, alpha: 0.32, width: 10 });
  line(frontGlow, rightFront).stroke({ color: THEME.rightEdge, alpha: 0.3, width: 10 });
  line(frontCore, leftFront).stroke({ color: THEME.leftEdge, alpha: 1, width: 3 });
  line(frontCore, mainFront).stroke({ color: 0x9ff5ff, alpha: 1, width: 3 });
  line(frontCore, rightFront).stroke({ color: THEME.rightEdge, alpha: 1, width: 3 });
  layers.track.addChild(frontGlow, frontCore);
  return nextGradients;
}

export function renderSurfaceHighlights(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  highlightedGround: boolean,
  highlightedSky: boolean,
): void {
  const addSurfaceHighlight = (
    polygon: PerspectivePoint[],
    fillColor: number,
    fillAlpha: number,
    edgeColor: number,
    edgeAlpha: number,
  ) => {
    const highlight = new Graphics()
      .poly(flatten(polygon))
      .fill({ color: fillColor, alpha: fillAlpha })
      .stroke({ color: edgeColor, alpha: edgeAlpha, width: 1 });
    highlight.eventMode = "none";
    layers.surfaceHighlight.addChild(highlight);
  };
  if (highlightedGround) {
    addSurfaceHighlight(groundRibbon(layout, 0, 1, 0, 1), THEME.surfaceGround, 0.15, THEME.leftEdge, 0.36);
    addSurfaceHighlight(
      groundRibbon(layout, 1, 4, 0, 1),
      THEME.surfaceGround,
      0.195,
      THEME.surfaceGroundEdge,
      0.42,
    );
    addSurfaceHighlight(groundRibbon(layout, 5, 1, 0, 1), THEME.surfaceGround, 0.15, THEME.rightEdge, 0.36);
  }
  if (highlightedSky) {
    addSurfaceHighlight(
      [
        skyPoint(layout, 0, 0),
        skyPoint(layout, 1, 0),
        skyPoint(layout, 1, 1),
        skyPoint(layout, 0, 1),
      ],
      THEME.surfaceSky,
      0.225,
      THEME.surfaceSkyEdge,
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
  const hiddenLanes = new Graphics();
  hiddenLanes.eventMode = "none";
  for (const interval of intervals) {
    const startDepth = depthFor(interval.startUs);
    const endDepth = depthFor(interval.endUs);
    hiddenLanes.poly(flatten(groundRibbon(layout, interval.lane, 1, startDepth, endDepth)))
      .fill({ color: THEME.background, alpha: 0.66 })
      .stroke({ color: THEME.laneDim, alpha: 0.42, width: 1 });
  }
  layers.grid.addChild(hiddenLanes);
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
  const minorGrid = new Graphics();
  const beatGrid = new Graphics();
  const measureGrid = new Graphics();
  for (const gridLine of timing.gridLines(startUs, endUs, snapSubdivision)) {
    const depth = depthFor(gridLine.timeUs);
    if (!inView(depth)) continue;
    const target = gridLine.major
      ? measureGrid
      : Number.isInteger(gridLine.beat) ? beatGrid : minorGrid;
    if (showGroundGrid) {
      line(target, Array.from(
        { length: 7 },
        (_, index) => groundBoundaryPoint(layout, index, depth),
      ));
    }
    if (showSkyGrid) {
      line(target, [skyPoint(layout, 0, depth), skyPoint(layout, 1, depth)]);
    }
    if (showGroundGrid && gridLine.major) {
      const barBeats = rationalToNumber(timing.barBeatsAt(gridLine.timeUs));
      const measure = Math.floor(gridLine.beat / Math.max(0.000_001, barBeats)) + 1;
      const marker = groundBoundaryPoint(layout, 0, depth);
      addText(layers.grid, String(measure), marker.x - 27, marker.y - 7, 9, THEME.measure);
    }
  }
  minorGrid.stroke({ color: THEME.subdivision, alpha: 0.42, width: 1 });
  beatGrid.stroke({ color: THEME.beat, alpha: 0.68, width: 1.2 });
  measureGrid.stroke({ color: THEME.measure, alpha: 0.88, width: 1.8 });
  layers.grid.addChild(minorGrid, beatGrid, measureGrid);
}

export function renderJudgementLines(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  width: number,
  currentTimeUs: number,
): void {
  const skyGlow = new Graphics();
  const skyCore = new Graphics();
  const skyLine = [skyJudgementPoint(layout, 0), skyJudgementPoint(layout, 1)];
  line(skyGlow, skyLine).stroke({ color: THEME.skyEdge, alpha: 0.3, width: 11 });
  line(skyCore, skyLine).stroke({ color: THEME.skyEdge, alpha: 0.98, width: 3 });
  layers.overlay.addChild(skyGlow, skyCore);
  const groundLeft = groundBoundaryPoint(layout, 0, 0);
  const groundRight = groundBoundaryPoint(layout, 6, 0);
  addText(layers.overlay, "GROUND", Math.max(8, groundLeft.x + 6), layout.groundJudgeY + 9, 9, THEME.lane);
  addText(layers.overlay, "SKY", Math.max(8, skyLine[0].x + 12), layout.skyJudgeY - 19, 9, THEME.skyEdge);
  addText(
    layers.overlay,
    formatMilliseconds(currentTimeUs),
    Math.min(width - 90, groundRight.x - 70),
    layout.groundJudgeY + 9,
    9,
    THEME.lane,
  );
}
