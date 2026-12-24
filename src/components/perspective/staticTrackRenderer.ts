import { Rectangle, type FillGradient } from "pixi.js";
import {
  createPerspectiveLayout, depthToWorldZ, formatMilliseconds, groundBoundaryPoint,
  groundLaneEdges, horizontalQuad, PLAYFIELD, projectSurface, rationalToNumber,
  sideQuad, skyHorizontalGuides, skyJudgementPoint, skyPoint, staticPlayfieldSurfaces, surfaceQuad,
  type DisabledLaneInterval, type PerspectivePoint, type ProjectedVertex, type SurfaceVertex, type TimingMap,
} from "../../core";
import { acquireGraphics, addText, clearLayer, flatten, groundRibbon, inView, line, type EditorLayers } from "./pixiScene";
import { addPerspectiveSurfaceMeshes, destroyPerspectiveSurfaceMaterials, type PerspectiveSurfaceKind } from "./perspectiveSurfaceMaterial";
import { judgementPulseAt } from "./perspectiveTheme";

const STATIC_SURFACES = staticPlayfieldSurfaces();

export function renderStaticTrack(
  layout: ReturnType<typeof createPerspectiveLayout>,
  layers: EditorLayers,
  gradients: FillGradient[],
  skyBackdrop = true,
): FillGradient[] {
  destroyPerspectiveSurfaceMaterials(layers);
  for (const layer of [layers.atmosphere, layers.trackGlow, layers.track]) clearLayer(layer);
  gradients.forEach((gradient) => gradient.destroy());
  const viewport = layout.viewport;
  const theme = layers.palette;
  for (const layer of [layers.atmosphere, layers.trackGlow, layers.surfaceHighlight]) {
    layer.filterArea = new Rectangle(viewport.x, viewport.y, viewport.width, viewport.height);
  }
  // CSS already covers both letterbox margins. Use the same rectangle
  // for Pixi picking without a second full-screen stencil pass.
  layers.playfieldRoot.hitArea = new Rectangle(viewport.x, viewport.y, viewport.width, viewport.height);
  const background = acquireGraphics(layers.atmosphere)
    .rect(viewport.x, viewport.y, viewport.width, viewport.height).fill(theme.background);
  background.eventMode = "none";

  const groups = new Map<PerspectiveSurfaceKind, ProjectedVertex[][]>();
  for (const surface of STATIC_SURFACES) {
    const polygon = projectSurface(viewport, surface.vertices);
    if (polygon.length < 3) continue;
    const kind: PerspectiveSurfaceKind = surface.kind === "wall-left" ? "left-side"
      : surface.kind === "wall-right" ? "right-side"
        : surface.kind === "floor" || surface.kind === "left-side" || surface.kind === "right-side" ? surface.kind : "floor";
    const color = kind === "left-side" ? theme.leftSideNear : kind === "right-side" ? theme.rightSideNear : theme.floorNear;
    if (surface.kind === "frame") {
      continue;
    }
    if (surface.kind === "rail-left" || surface.kind === "rail-right") continue;
    const polygons = groups.get(kind) ?? [];
    polygons.push(polygon);
    groups.set(kind, polygons);
    acquireGraphics(layers.track).poly(flatten(polygon)).fill({ color, alpha: 0.92 });
    // Canvas fallback uses the same world-space pattern stations as the WebGL mesh.
    if (!layers.capabilities.highQualityFilters) {
      for (let band = 1; band < 24; band += 1) {
        const z = PLAYFIELD.staticStartZ + band;
        const stripe = surface.kind === "floor"
          ? horizontalQuad(surface.vertices[0].x, surface.vertices[1].x, PLAYFIELD.floorHeight + 0.0001, z, z + 0.015)
          : surface.kind === "left-side" || surface.kind === "right-side"
            ? sideQuad(surface.kind === "left-side" ? 0 : 5, z, z + 0.015) : undefined;
        if (stripe) acquireGraphics(layers.track).poly(flatten(projectSurface(viewport, stripe)))
          .fill({ color: theme.laneDim, alpha: 0.15 });
      }
    }
  }
  // Materials are batched by palette so the static mesh count remains bounded.
  for (const [kind, polygons] of groups) addPerspectiveSurfaceMeshes(layers, layers.track, polygons, kind);
  // Frame separators sit above the floor material, at their independent world offsets.
  for (const surface of STATIC_SURFACES.filter((surface) => surface.kind === "frame")) {
    acquireGraphics(layers.track).poly(flatten(projectSurface(viewport, surface.vertices)))
      .fill({ color: theme.background, alpha: 0.94 });
  }
  for (const surface of STATIC_SURFACES.filter((surface) => surface.kind === "rail-left" || surface.kind === "rail-right")) {
    const polygon = projectSurface(viewport, surface.vertices);
    const color = surface.kind === "rail-left" ? theme.leftEdge : theme.rightEdge;
    acquireGraphics(layers.trackGlow).poly(flatten(polygon)).fill({ color, alpha: 0.14 });
    acquireGraphics(layers.track).poly(flatten(polygon)).fill({ color, alpha: 0.19 })
      .stroke({ color, alpha: 0.8, width: Math.max(0.5, 1.4 * layout.gameplayScale) });
  }
  // Six original low-alpha judgement highlight strips, each six world units long.
  for (let lane = 0; lane < 6; lane += 1) {
    const vertices = lane === 0 || lane === 5 ? sideQuad(lane, -1.5, 4.5).map((point) => ({
      ...point,
      x: point.x + (lane === 0 ? -0.974882945 - PLAYFIELD.leftSide.x : 0.979252174 - PLAYFIELD.rightSide.x),
      y: point.y + (lane === 0 ? 0.168518975 - PLAYFIELD.leftSide.y : 0.168604717 - PLAYFIELD.rightSide.y),
    }))
      : horizontalQuad(-0.6 + (lane - 1) * 0.4 - 0.195, -0.6 + (lane - 1) * 0.4 + 0.195, 0.00055, -1.5, 4.5);
    acquireGraphics(layers.track).poly(flatten(projectSurface(viewport, vertices)))
      .fill({ color: lane === 0 ? theme.leftEdge : lane === 5 ? theme.rightEdge : theme.lane, alpha: 0.08 });
  }
  if (skyBackdrop) {
    const sky = projectSurface(viewport, horizontalQuad(PLAYFIELD.skyLeft, PLAYFIELD.skyRight, PLAYFIELD.skyHeight, PLAYFIELD.judgeZ, depthToWorldZ(1)));
    addPerspectiveSurfaceMeshes(layers, layers.track, [sky], "sky");
    const skyPlane = acquireGraphics(layers.track).poly(flatten(sky));
    if (!layers.capabilities.highQualityFilters) skyPlane.fill({ color: theme.skyNear, alpha: 0.22 });
    skyPlane.stroke({ color: theme.skyEdge, alpha: 0.32, width: 0.8 });
  }
  // Explicit finite runtime endpoint, independent from the longer static mesh.
  const endpoint = acquireGraphics(layers.track);
  for (let lane = 0; lane < 6; lane += 1) line(endpoint, groundLaneEdges(layout, lane, 1));
  endpoint.stroke({ color: theme.laneDim, alpha: 0.36, width: 0.7 });
  return [];
}

// These guide shapes depend on the projection and editing state, never on
// the playhead. Keep their existing Pixi graphics between playback frames.
type GuideLayout = ReturnType<typeof createPerspectiveLayout>;
const highlights = new WeakMap<EditorLayers, { layout: GuideLayout; ground: boolean; sky: boolean }>();
const alignments = new WeakMap<EditorLayers, {
  layout: GuideLayout; denominator?: number; active: boolean; count: number;
}>();

export function renderSurfaceHighlights(
  layers: EditorLayers,
  layout: ReturnType<typeof createPerspectiveLayout>,
  highlightedGround: boolean,
  highlightedSky: boolean,
): void {
  const previous = highlights.get(layers);
  if (previous?.layout === layout && previous.ground === highlightedGround && previous.sky === highlightedSky) return;
  clearLayer(layers.surfaceHighlight);
  highlights.set(layers, { layout, ground: highlightedGround, sky: highlightedSky });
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
    const startDepth = Math.max(0, depthFor(interval.startUs));
    const endDepth = Math.min(1, depthFor(interval.endUs));
    if (endDepth < startDepth) continue;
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
  const previous = alignments.get(layers);
  if (previous?.layout === layout && previous.denominator === horizontalDenominator && previous.active === active) {
    return previous.count;
  }
  clearLayer(layers.skyHorizontalGrid);
  const guides = horizontalDenominator === undefined ? [] : skyHorizontalGuides(horizontalDenominator);
  alignments.set(layers, { layout, denominator: horizontalDenominator, active, count: guides.length });
  if (!guides.length) return 0;
  const theme = layers.palette;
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
        for (let lane = 0; lane < 6; lane += 1) line(target, groundLaneEdges(layout, lane, depth));
      }
      if (showSkyGrid) {
        line(target, [skyPoint(layout, 0, depth), skyPoint(layout, 1, depth)]);
      }
    }
    if (showGroundGrid && gridLine.major) {
      const barBeats = rationalToNumber(timing.barBeatsAt(gridLine.timeUs));
      const measure = Math.floor(gridLine.beat / Math.max(0.000_001, barBeats)) + 1;
      const marker = groundBoundaryPoint(layout, 0, depth);
      addText(layers.grid, String(measure), marker.x - 27, marker.y - 7, 10, theme.measure);
    }
  }
  minorGrid.stroke({ color: theme.subdivision, alpha: 0.38, width: 1 });
  beatGrid.stroke({ color: theme.beat, alpha: 0.64, width: 1.2 });
  measureGlow.stroke({ color: theme.measure, alpha: 0.1, width: 5 });
  measureGrid.stroke({ color: theme.measure, alpha: 0.88, width: 1.8 });
  layers.grid.addChild(minorGrid, beatGrid, measureGlow, measureGrid);
}

export function renderJudgementLines(
  layers: EditorLayers, layout: ReturnType<typeof createPerspectiveLayout>, _width: number, currentTimeUs: number,
  labels = true,
): void {
  const theme = layers.palette;
  const pulse = judgementPulseAt(currentTimeUs);
  const glowWidth = 6 * layout.gameplayScale;
  const draw = (vertices: SurfaceVertex[], color: number) => {
    const polygon = projectSurface(layout.viewport, vertices);
    if (!labels && polygon.length === 4) {
      // A fine illuminated insert centred inside each physical ground/side block.
      const edge = color === theme.leftEdge ? 0x9c73ff : color === theme.rightEdge ? 0xff7a9a : 0x54faff;
      const [a, b, c, d] = polygon;
      const g = acquireGraphics(layers.overlay);
      const band = (start: number, end: number, tint: number, alpha: number) => {
        const u = (1 - start) / 2, v = (1 - end) / 2;
        g.poly([a.x * u + d.x * (1 - u), a.y * u + d.y * (1 - u),
          b.x * u + c.x * (1 - u), b.y * u + c.y * (1 - u),
          b.x * v + c.x * (1 - v), b.y * v + c.y * (1 - v),
          a.x * v + d.x * (1 - v), a.y * v + d.y * (1 - v)]).fill({ color: tint, alpha });
      };
      band(-1, 1, 0x030c1f, .82);
      band(-.79, .76, edge, .38 * pulse);
      band(-.51, .51, edge, .98);
      band(-.34, -.13, 0xc0feff, .75);
      band(-.02, .08, 0x6e5bb3, .54);
      band(.25, .49, 0xfffaff, .69);
      return polygon;
    }
    acquireGraphics(layers.overlay).poly(flatten(polygon)).fill({ color, alpha: 0.92 });
    acquireGraphics(layers.overlay).poly(flatten(polygon)).stroke({ color, alpha: 0.14 * pulse, width: glowWidth });
    return polygon;
  };
  const ground = draw(horizontalQuad(
    PLAYFIELD.judgeX - 0.804004431, PLAYFIELD.judgeX + 0.804004431,
    PLAYFIELD.noteHeight, PLAYFIELD.judgeZ - 0.026669769, PLAYFIELD.judgeZ + 0.026669769,
  ), theme.surfaceGroundEdge);
  for (const [x, y, halfX, halfY, sign, color] of [
    [-0.975308683, 0.169654727, 0.317484587 / 2, 0.317485794 / 2, -1, theme.leftEdge],
    [0.979521486, 0.169670269, 0.317257822 / 2, 0.317257762 / 2, 1, theme.rightEdge],
  ]) {
    draw(surfaceQuad(
      { x: x - halfX, y: y - sign * halfY, z: PLAYFIELD.judgeZ - 0.026668549 },
      { x: x + halfX, y: y + sign * halfY, z: PLAYFIELD.judgeZ - 0.026668549 },
      { x: x + halfX, y: y + sign * halfY, z: PLAYFIELD.judgeZ + 0.026668549 },
      { x: x - halfX, y: y - sign * halfY, z: PLAYFIELD.judgeZ + 0.026668549 },
    ), color);
  }
  if (!labels) {
    const g = acquireGraphics(layers.overlay);
    const a = skyPoint(layout, 0, 0);
    const b = skyPoint(layout, 1, 0);
    const s = layout.gameplayScale;
    // The bright insert overhangs both ends of the cursor range. Taper its
    // translucent shoulders before they cross the outer side rails.
    const half = (b.x - a.x) / 2;
    const x = (b.x + a.x) / 2, y = a.y;
    const cap = 1.23 * half, edge = 1.04 * half;
    g.moveTo(x - cap, y).lineTo(x + cap, y).stroke({ color: 0x9253ff, width: s * 17, alpha: .12 * pulse });
    g.poly([x - cap, y - s * 4, x + cap, y - s * 4, x + cap - s * 9, y + s * 5, x - cap + s * 9, y + s * 5])
      .fill({ color: 0x9963ef, alpha: .35 });
    g.poly([x - edge, y - s * 4, x + edge, y - s * 4, x + edge - s * 5, y + s * 5, x - edge + s * 5, y + s * 5])
      .fill({ color: 0xb17bfa, alpha: .88 });
    g.moveTo(x - edge, y - 4 * s).lineTo(x + edge, y - 4 * s)
      .stroke({ color: 0xeee1ff, alpha: .75, width: s * 1.3 });
    g.moveTo(x - edge + 5 * s, y + 3 * s).lineTo(x + edge - 5 * s, y + 3 * s)
      .stroke({ color: 0xf9daff, alpha: .87, width: s * 2 });
    for (let i = 1; i <= 7; i++) {
      const span = half * (1 - i / 8);
      g.moveTo(x - span, y).lineTo(x + span, y).stroke({ color: 0xffbce2, alpha: .13, width: s * 8 });
    }
    return;
  }
  const skyLine = [skyJudgementPoint(layout, 0), skyJudgementPoint(layout, 1)];
  line(acquireGraphics(layers.overlay), skyLine).stroke({ color: theme.skyEdge, alpha: 0.15 * pulse, width: 12 * layout.gameplayScale });
  draw(horizontalQuad(PLAYFIELD.judgeX - 1.5, PLAYFIELD.judgeX + 1.5, PLAYFIELD.skyHeight + 0.006, PLAYFIELD.judgeZ - 0.006, PLAYFIELD.judgeZ + 0.006), theme.skyAreaEdge);
  // The projected strip gets thicker as the fitted viewport grows. Position
  // the readouts outside its lower edge and glow, in CSS pixels.
  const labelY = Math.max(...ground.map((point) => point.y)) + glowWidth + 3;
  const size = layout.viewport.height >= 800 ? 12 : 11;
  addText(layers.overlay, "GROUND", layout.leftBottom + 6, labelY, size, theme.lane);
  addText(layers.overlay, "SKY", Math.max(layout.viewport.x + 8, skyLine[0].x + 12),
    layout.skyJudgeY - glowWidth - 3, size, theme.skyEdge).anchor.y = 1;
  addText(layers.overlay, formatMilliseconds(currentTimeUs), layout.rightBottom - 6, labelY, size, theme.lane).anchor.x = 1;
}
