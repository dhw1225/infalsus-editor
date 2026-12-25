import { Graphics, Rectangle } from "pixi.js";
import {
  createPerspectiveFlickShape,
  createGroundHeadShape,
  groundMaterialBand,
  GROUND_NOTE_PROFILE,
  noteVisualScale,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  groundLaneTimePoint,
  groundSpanPoints,
  groundTimePoint,
  isSkyAreaNote,
  noteSamples,
  rationalToNumber,
  skyAreaBoundsAt,
  skyAreaEditPoints,
  skyAreaJoinSpans,
  skyAreaRenderEndUs,
  skyAreaTimesConnected,
  skyPoint,
  type ChartV1,
  type ControlEventFocus,
  type ControlEvent,
  type FlickNote,
  type GroundNote,
  type HoldNote,
  type NoteV1,
  type PerspectivePoint,
  type SkyAreaEditPoint,
  type SkyAreaNote,
  type SkyAreaSegment,
  type TimingMap,
} from "../../core";
import { visibleBand } from "../../playtest/fieldBand";
import { PerspectiveNodePool } from "./perspectiveNodePool";
import { playAreaMaterial } from "./playtestMaterial";
import { fillShape, paintLine, type PaintTarget, type PlaytestBatch } from "./playtestBatch";
import {
  chainHandleVerticalBounds,
  type JoinHandleSide,
  type VerticalHitBounds,
} from "./perspectiveFeedbackRenderer";
import { NOTE_MATERIAL } from "./noteMaterials";
import {
  acquireGraphics,
  addEventLabel,
  flatten,
  groundRibbon,
  inView,
  line,
  type EditorLayers,
  type VisualNode,
} from "./pixiScene";
import {
  materialPulseAt,
} from "./perspectiveTheme";

interface PerspectiveObjectRendererOptions {
  chart: ChartV1;
  playtest?: {
    startUs: number;
    hiddenHeads?: ReadonlySet<string>;
    reduced: boolean;
    areas: ReadonlyMap<SkyAreaSegment, number>;
    lockedUntil: ReadonlyMap<SkyAreaSegment, number>;
    previous: ReadonlyMap<SkyAreaSegment, SkyAreaSegment>;
    next: ReadonlyMap<SkyAreaSegment, SkyAreaSegment>;
    holds: ReadonlyMap<string, boolean>;
    batch?: PlaytestBatch;
  };
  controlEventFocus: ControlEventFocus;
  layers: EditorLayers;
  nodePool: PerspectiveNodePool;
  layout: ReturnType<typeof import("../../core").createPerspectiveLayout>;
  selected: ReadonlySet<string>;
  hoveredId?: string;
  activeSkyAreaSegmentId?: string;
  /** Segment of the single selected SkyArea that a move is scoped to; unset for a whole selection. */
  skyAreaMoveSegmentId?: string;
  currentTimeUs: number;
  visibleEndUs: number;
  timing: TimingMap;
  depthFor: (timeUs: number) => number;
  registerSelectionShape: (id: string, polygon: PerspectivePoint[]) => void;
  bindNoteInteraction: (
    node: VisualNode,
    note: NoteV1,
    label: string,
    skyAreaSegmentId?: string,
  ) => void;
  bindEventInteraction: (
    marker: Graphics,
    event: ControlEvent,
    depth: number,
  ) => void;
  renderWidthHandle: (
    key: string,
    note: FlickNote,
    ratio: number,
    timeUs: number,
    edge: "left" | "right",
  ) => void;
  /** Width and centre handles of one SkyArea endpoint. */
  renderSkyAreaEndpointHandles: (
    note: SkyAreaNote,
    editPoint: SkyAreaEditPoint,
    verticalBounds: VerticalHitBounds,
    side?: JoinHandleSide,
  ) => void;
  renderGroundWidthHandle: (
    key: string,
    note: GroundNote,
    boundary: number,
    timeUs: number,
    edge: "left" | "right",
  ) => void;
  /** A SkyArea handle moves one segment tail; a Hold handle moves the Hold tail. */
  renderDurationHandle: (note: HoldNote | SkyAreaNote, segment?: SkyAreaSegment) => void;
}

export interface PerspectiveObjectRenderStats {
  visibleNoteHeads: number;
  visibleSkyAreaSegments: number;
}

export function renderPerspectiveObjects(
  options: PerspectiveObjectRendererOptions,
): PerspectiveObjectRenderStats {
  const {
    activeSkyAreaSegmentId,
    bindEventInteraction,
    bindNoteInteraction,
    chart,
    controlEventFocus,
    currentTimeUs,
    depthFor,
    hoveredId,
    layers,
    layout,
    nodePool,
    playtest,
    registerSelectionShape,
    renderDurationHandle,
    renderGroundWidthHandle,
    renderSkyAreaEndpointHandles,
    renderWidthHandle,
    selected,
    skyAreaMoveSegmentId,
    timing,
    visibleEndUs,
  } = options;
  const THEME = layers.palette;
  const materialPulse = playtest?.reduced ? 1 : materialPulseAt(currentTimeUs);
  const clipStart = Math.max(currentTimeUs, playtest?.startUs ?? currentTimeUs);
  const acquire = nodePool.acquire.bind(nodePool);
  const decorateSelection = (
    node: VisualNode,
    points: PerspectivePoint[],
    closed = true,
    /** Selected, but outside the segment a move is scoped to. */
    secondary = false,
  ) => {
    if (hoveredId !== node.objectId && !selected.has(node.objectId)) return;
    if (closed) node.edit.poly(flatten(points));
    else line(node.edit, points);
    const isSelected = selected.has(node.objectId);
    node.edit.stroke({
      color: isSelected ? THEME.selected : THEME.hovered,
      alpha: isSelected ? (secondary ? 0.5 : 0.98) : 0.78,
      width: isSelected ? (secondary ? 1.2 : 2.2) : 1.4,
    });
  };
  let visibleNoteHeads = 0;
  let visibleSkyAreaSegments = 0;

  const renderGroundHead = (note: Extract<NoteV1, { type: "tap" | "hold" }>) => {
    if (playtest && (note.timeUs < playtest.startUs || playtest.hiddenHeads?.has(note.id))) return;
    const depth = depthFor(note.timeUs);
    if (!inView(depth)) return;
    visibleNoteHeads += 1;
    const batch = playtest?.batch?.heads;
    const shape = createGroundHeadShape(layout, note.laneStart, note.laneSpan, depth, !!batch);
    const polygon = shape.outer;
    registerSelectionShape(note.id, polygon);
    const node = batch ? undefined : acquire(`${note.id}:head`, note.id, note.type, layers.notes, note.type.toUpperCase());
    const bodyColor = note.type === "tap" ? THEME.tapBody : THEME.hold;
    const coreColor = note.type === "tap" ? THEME.tapCore : THEME.holdCore;
    const fill = (graphic: Graphics | undefined, points: PerspectivePoint[], color: number, alpha: number) => {
      if (batch) batch.append(points, color, alpha);
      else if (graphic && points.length >= 3) graphic.poly(flatten(points)).fill({ color, alpha });
    };
    // A narrow material lip and independent caps separate adjacent heads. The
    // logical polygon, hit region and lane width are intentionally unchanged.
    if (playtest) {
      const side = note.laneStart === 0 || note.laneStart === 5;
      const glass = side ? note.laneStart === 0 ? 0x915aff : 0xff729c : 0x4297ca;
      const edge = side ? 0xffedf9 : 0xe2ffff;
      fill(node?.body, shape.outer, edge, .95);
      fill(node?.body, shape.face, glass, .98);
      if (batch) {
        batch.append(shape.inset, 0x123261, .06, .52);
        batch.append(shape.inset, 0xbcfeff, .66, .02);
      } else {
        fill(node?.body, shape.inset, 0x123261, .3);
        shape.shading.forEach((band, i) => fill(node?.body, band, 0xbcfeff, [.65, .49, .32, .17, .06][i]));
      }
      fill(node?.detail, shape.backRim, edge, .58);
      fill(node?.detail, shape.frontRim, edge, .96);
      const mid = note.laneStart + note.laneSpan / 2;
      for (const half of [.11, .035]) {
        const core = groundMaterialBand(layout, mid - half, 2 * half,
          depth - GROUND_NOTE_PROFILE.nearDepth, depth + GROUND_NOTE_PROFILE.farDepth);
        if (batch) batch.append(core, 0xf0ffff, half > .05 ? .21 : .75, .02);
        else fill(node?.detail, core, 0xf0ffff, half > .05 ? .14 : .42);
      }
      return;
    }
    fill(node?.glow, shape.face, coreColor, NOTE_MATERIAL.glowOpacity * materialPulse);
    fill(node?.body, shape.outer, NOTE_MATERIAL.shell, 0.98);
    fill(node?.body, shape.face, bodyColor, NOTE_MATERIAL.headOpacity);
    fill(node?.body, shape.inset, NOTE_MATERIAL.inset, 0.84);
    shape.shading.forEach((band, index) => {
      fill(node?.body, band, coreColor, NOTE_MATERIAL.headSheen[index]);
    });
    const crossSection = groundSpanPoints(layout, note.laneStart, note.laneSpan, depth);
    const headWidth = Math.abs(crossSection.at(-1)!.x - crossSection[0].x);
    if (headWidth >= NOTE_MATERIAL.textureMinWidth && shape.inset.length >= 4) {
      const nearLeft = shape.inset[0];
      const nearRight = shape.inset[shape.inset.length / 2 - 1];
      const farRight = shape.inset[shape.inset.length / 2];
      const farLeft = shape.inset.at(-1)!;
      const mix = (a: PerspectivePoint, b: PerspectivePoint, t: number) => ({
        x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
      });
      // Broad, quiet diagonal facets; a spanning note still has one continuous face.
      fill(node?.detail, [nearLeft, mix(nearLeft, nearRight, 0.42), mix(farLeft, farRight, 0.65)],
        coreColor, NOTE_MATERIAL.textureOpacity);
      fill(node?.detail, [mix(nearLeft, nearRight, 0.68), farRight, mix(farLeft, farRight, 0.85)],
        coreColor, NOTE_MATERIAL.textureOpacity * 0.7);
    }
    fill(node?.detail, shape.leftCap, coreColor, NOTE_MATERIAL.capOpacity);
    fill(node?.detail, shape.rightCap, coreColor, NOTE_MATERIAL.capOpacity);
    fill(node?.detail, shape.backRim, coreColor, 0.65);
    fill(node?.detail, shape.frontRim, coreColor, 1);
    if (playtest || !node) return;
    node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
    line(node.interaction, crossSection).stroke({ color: 0xffffff, alpha: 0.001, width: 18 });
    bindNoteInteraction(node, note, note.type.toUpperCase());
    decorateSelection(node, polygon);
    if (selected.size === 1 && selected.has(note.id)
      && note.laneStart >= 1 && note.laneStart + note.laneSpan <= 5) {
      renderGroundWidthHandle(
        `${note.id}:ground-resize:left`,
        note,
        note.laneStart,
        note.timeUs,
        "left",
      );
      renderGroundWidthHandle(
        `${note.id}:ground-resize:right`,
        note,
        note.laneStart + note.laneSpan,
        note.timeUs,
        "right",
      );
    }
  };

  const renderFlick = (note: Extract<NoteV1, { type: "flick" }>) => {
    if (playtest?.hiddenHeads?.has(note.id)) return;
    const depth = depthFor(note.timeUs);
    if (!inView(depth)) return;
    visibleNoteHeads += 1;
    const center = rationalToNumber(note.center);
    const half = rationalToNumber(note.width) / 2;
    const color = note.direction === "left" ? THEME.flickLeft : THEME.flickRight;
    const shape = createPerspectiveFlickShape(layout, center - half, center + half, depth, note.direction);
    registerSelectionShape(note.id, shape.base);
    registerSelectionShape(note.id, shape.terminal);
    const batch = playtest?.batch?.flicks;
    const node = batch ? undefined : acquire(`${note.id}:head`, note.id, "flick", layers.notes, "FLICK");
    const body = batch ?? node!.body;
    const detail = batch ?? node!.detail;
    const scale = noteVisualScale(layout, depth, "sky");
    // The lower shoulder (vertex 9) sees the entire concave backing.
    // Preserve the glow, body and detail order when sharing one WebGL mesh.
    fillShape(batch ?? node!.glow, flatten(shape.terminal), color, NOTE_MATERIAL.glowOpacity * materialPulse);
    fillShape(body, flatten(shape.base), color, NOTE_MATERIAL.flickBodyOpacity, 9);
    fillShape(body, flatten(shape.core), color, 1);
    const baselineY = (x: number) => {
      const t = (x - shape.tail.x) / (shape.terminalCenter.x - shape.tail.x || 1);
      return shape.tail.y + (shape.terminalCenter.y - shape.tail.y) * t;
    };
    // Layered bands follow the same curved profile instead of adding crossbars.
    for (const [ratio, alpha] of [[0.72, 0.1], [0.38, 0.14]] as const) {
      const band = shape.base.map(point => ({
        x: point.x, y: baselineY(point.x) + (point.y - baselineY(point.x)) * ratio,
      }));
      fillShape(detail, flatten(band), 0xffffee, alpha, 9);
    }
    // A subtle edge follows the curved side only; no arrow outline or echo.
    paintLine(detail, flatten(shape.base.slice(0, 9)), color, .95, 1.7 * scale);
    fillShape(detail, flatten(shape.terminal), color, 1);
    // Inset strip gives the terminal a luminous face without changing its silhouette.
    const face = shape.terminal.map((point) => ({
      x: point.x * 0.55 + (shape.terminal[0].x + shape.terminal[2].x) * 0.225,
      y: point.y,
    }));
    fillShape(detail, flatten(face), 0xffffe8, .3);
    // Broad, fixed-size caps reveal shallow bevels and a soft vertical sheen.
    // Each strip stays inside the cap face; no texture or filter is allocated.
    const lerpPoint = (a: PerspectivePoint, b: PerspectivePoint, t: number): PerspectivePoint => ({
      x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
    });
    for (let band = 0; band < 5; band += 1) {
      const from = band / 5;
      const to = (band + 1) / 5;
      const strip = [
        lerpPoint(face[0], face[5], from), lerpPoint(face[1], face[4], from),
        lerpPoint(face[1], face[4], to), lerpPoint(face[0], face[5], to),
      ];
      fillShape(detail, flatten(strip), band < 2 ? 0x344239 : 0xffffef, NOTE_MATERIAL.flickCapSheen[band]);
    }
    paintLine(detail, flatten([shape.tail, shape.terminalCenter]), 0xffffef, .85, 1.15 * scale);
    if (playtest || !node) return;
    node.interaction.poly(flatten(shape.base)).fill({ color: 0xffffff, alpha: 0.001 });
    node.interaction.poly(flatten(shape.terminal)).fill({ color: 0xffffff, alpha: 0.001 });
    line(node.interaction, [shape.tail, shape.terminalCenter])
      .stroke({ color: 0xffffff, alpha: 0.001, width: 24 });
    bindNoteInteraction(node, note, "FLICK");
    decorateSelection(node, shape.base);
    if (selected.size === 1 && selected.has(note.id)) {
      renderWidthHandle(`${note.id}:resize:left`, note, center - half, note.timeUs, "left");
      renderWidthHandle(`${note.id}:resize:right`, note, center + half, note.timeUs, "right");
    }
  };

  const fieldPath = (segment: SkyAreaSegment, startUs: number, endUs: number) => {
    const leftPoints: PerspectivePoint[] = [];
    const rightPoints: PerspectivePoint[] = [];
    const centerPoints: PerspectivePoint[] = [];
    for (let index = 0; index <= 28; index += 1) {
      const timeUs = startUs + (endUs - startUs) * index / 28;
      const depth = depthFor(timeUs);
      if (!inView(depth)) continue;
      const raw = skyAreaBoundsAt(segment, timeUs);
      const bounds = playtest ? visibleBand(raw) : raw;
      leftPoints.push(skyPoint(layout, bounds.left, depth));
      rightPoints.push(skyPoint(layout, bounds.right, depth));
      centerPoints.push(skyPoint(layout, (bounds.left + bounds.right) / 2, depth));
    }
    return { leftPoints, rightPoints, centerPoints };
  };

  const drawSkyAreaEndpoint = (
    graphic: PaintTarget,
    left: PerspectivePoint,
    right: PerspectivePoint,
    color = THEME.skyAreaEdge,
  ) => {
    paintLine(graphic, [left.x, left.y, right.x, right.y], color, .7, 1.5);
  };

  const drawSkyAreaJoin = (
    graphic: PaintTarget,
    previous: SkyAreaSegment,
    next: SkyAreaSegment,
    timeUs: number,
    color = THEME.skyAreaEdge,
  ) => {
    const depth = depthFor(timeUs);
    if (!inView(depth)) return;
    const previousBounds = skyAreaBoundsAt(previous, timeUs);
    const nextBounds = skyAreaBoundsAt(next, timeUs);
    for (const span of skyAreaJoinSpans(previousBounds, nextBounds)) {
      const left = Math.max(0, Math.min(1, span.left));
      const right = Math.max(0, Math.min(1, span.right));
      if (right - left <= 1e-6) continue;
      drawSkyAreaEndpoint(graphic, skyPoint(layout, left, depth), skyPoint(layout, right, depth), color);
    }
  };

  for (const note of chart.notes) {
    if (note.type === "hold") {
      const bodyStartUs = Math.max(clipStart, note.timeUs);
      const bodyEndUs = Math.min(visibleEndUs, note.timeUs + note.durationUs);
      if (bodyEndUs > bodyStartUs) {
        const startDepth = depthFor(bodyStartUs);
        const endDepth = depthFor(bodyEndUs);
        const polygon = groundRibbon(layout, note.laneStart, note.laneSpan, startDepth, endDepth);
        registerSelectionShape(note.id, polygon);
        const batch = playtest?.batch?.bodies;
        const node = batch ? undefined : acquire(`${note.id}:body`, note.id, "hold-body", layers.bodies, "HOLD");
        const strength = playtest?.holds.get(note.id) === false ? 0.54 : 1;
        const p = GROUND_NOTE_PROFILE;
        const band = (start: number, width: number) =>
          groundMaterialBand(layout, start, width, startDepth, endDepth);
        const paint = (points: PerspectivePoint[], color: number, alpha: number) => {
          if (batch) batch.append(points, color, alpha * strength);
          else if (node && points.length >= 3) node.body.poly(flatten(points)).fill({ color, alpha: alpha * strength });
        };
        const centerCoordinate = note.laneStart + note.laneSpan / 2;
        if (playtest) {
          const side = note.laneStart === 0 || note.laneStart === 5;
          const body = side ? note.laneStart === 0 ? 0x9555e9 : 0xf8518f : 0x217ab0;
          paint(polygon, 0xd5fcff, .99);
          paint(band(note.laneStart + .013, note.laneSpan - .026), body, .98);
          for (const w of [.44, .37, .28]) {
            const half = w * note.laneSpan;
            const strip = band(centerCoordinate - half, 2 * half);
            const strengthAtLine = side ? .09 : .21;
            if (batch) batch.append(strip, 0x97faff, strengthAtLine * strength, strengthAtLine * strength * .44);
            else paint(strip, 0x97faff, strengthAtLine);
          }
          paint(band(centerCoordinate - .064, .128), 0x0e434f, .21);
          paint(band(centerCoordinate - .024, .048), 0x09203d, .55);
        } else {
          paint(polygon, NOTE_MATERIAL.shell, 0.66);
          paint(band(note.laneStart + p.lip, note.laneSpan - p.lip * 2), THEME.hold, NOTE_MATERIAL.bodyOpacity);
          paint(band(note.laneStart + p.cap, note.laneSpan - p.cap * 2), NOTE_MATERIAL.inset, 0.55);
          // Longitudinal rails have material width, not fixed-pixel outlines.
          paint(band(note.laneStart + p.lip, 0.025), THEME.holdCore, NOTE_MATERIAL.edgeOpacity);
          paint(band(note.laneStart + note.laneSpan - p.lip - 0.025, 0.025), THEME.holdCore, NOTE_MATERIAL.edgeOpacity);
          paint(band(centerCoordinate - 0.035, 0.07), THEME.holdCore, 0.27);
          paint(band(centerCoordinate - 0.012, 0.024), THEME.holdCore, 0.94);
          const spanAtStart = groundSpanPoints(layout, note.laneStart, note.laneSpan, startDepth);
          const bodyWidth = Math.abs(spanAtStart.at(-1)!.x - spanAtStart[0].x);
          if (bodyWidth >= NOTE_MATERIAL.textureMinWidth) {
            const origin = depthFor(note.timeUs);
            const spacing = NOTE_MATERIAL.holdRibSpacing;
            const first = Math.max(1, Math.ceil((startDepth - origin) / spacing));
            // Phase follows the original note head, so seeking/clipping never
            // redistributes the pattern across the remaining visible duration.
            for (let index = first; index < first + NOTE_MATERIAL.holdRibLimit; index++) {
              const rib = origin + index * spacing;
              if (rib >= endDepth) break;
              paint(groundMaterialBand(
                layout, note.laneStart + p.cap, note.laneSpan - p.cap * 2,
                rib, Math.min(endDepth, rib + NOTE_MATERIAL.holdRibDepth),
              ), THEME.holdCore, NOTE_MATERIAL.textureOpacity);
            }
          }
        }
        // Only the real tail receives a cap. Clipping must not create a new head.
        const actualTailDepth = depthFor(note.timeUs + note.durationUs);
        if (inView(actualTailDepth) && (!playtest || note.timeUs + note.durationUs <= visibleEndUs)) {
          paint(groundMaterialBand(
            layout, note.laneStart + p.lip, note.laneSpan - p.lip * 2,
            actualTailDepth - 0.0015, actualTailDepth,
          ), THEME.holdCore, 0.7);
        }
        if (playtest?.holds.has(note.id)) {
          if (playtest.holds.get(note.id)) {
            if (batch) batch.append(groundMaterialBand(layout, note.laneStart + .02, note.laneSpan - .04,
              startDepth, Math.min(endDepth, startDepth + .095)), 0x9dfff9, .5, 0);
            paint(band(note.laneStart + p.cap, note.laneSpan - p.cap * 2), 0x7bf9e7, 0.19 * materialPulse);
            paint(band(centerCoordinate - .045, .09), 0x97ffff, .46);
            paint(band(centerCoordinate - .008, .016), 0xfffcef, .86);
          } else {
            paint(band(centerCoordinate - 0.025, 0.05), 0xff8e92, 0.94);
          }
        }
        if (!playtest && node) {
          node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
          const centerLine = [
            groundLaneCoordinatePoint(layout, centerCoordinate, startDepth),
            groundLaneCoordinatePoint(layout, centerCoordinate, endDepth),
          ];
          line(node.interaction, centerLine).stroke({ color: 0xffffff, alpha: 0.001, width: 20 });
          bindNoteInteraction(node, note, "HOLD");
          decorateSelection(node, polygon);
        }
      }
      if (selected.size === 1 && selected.has(note.id)) renderDurationHandle(note);
      renderGroundHead(note);
    } else if (note.type === "tap") {
      renderGroundHead(note);
    } else if (note.type === "flick") {
      renderFlick(note);
    } else {
      for (const [segmentIndex, segment] of note.segments.entries()) {
        const previous = playtest ? playtest.previous.get(segment) : note.segments[segmentIndex - 1];
        const next = playtest ? playtest.next.get(segment) : note.segments[segmentIndex + 1];
        const visualEndUs = playtest ? Math.max(segment.endUs, next?.startUs ?? segment.endUs)
          : skyAreaRenderEndUs(segment.endUs, next?.startUs, timing);
        const startUs = Math.max(clipStart, segment.startUs);
        const endUs = Math.min(visibleEndUs, visualEndUs);
        if (endUs <= startUs) continue;
        // A penalty may end partway through a very short horizontal turn.
        // Sample that exact cross-section once on each side of the colour
        // boundary. It is neither a new head nor a scorable sample.
        const unlock = playtest?.lockedUntil.get(segment);
        const split = unlock !== undefined && unlock > startUs && unlock < endUs ? unlock : endUs;
        const { leftPoints, rightPoints, centerPoints } = fieldPath(segment, startUs, split);
        if (leftPoints.length < 2) continue;
        visibleSkyAreaSegments += 1;
        const fieldNode = () => acquire(
          `${note.id}:segment:${segment.id}`,
          note.id,
          "sky-area",
          layers.skyArea,
          "SKYAREA",
        );
        const clippedStart = startUs > segment.startUs;
        const clippedEnd = endUs < visualEndUs;
        const connectedToPrevious = previous !== undefined
          && (!!playtest || skyAreaTimesConnected(previous.endUs, segment.startUs, timing));
        const connectedToNext = next !== undefined
          && (!!playtest || skyAreaTimesConnected(segment.endUs, next.startUs, timing));
        if (playtest) {
          const node = playtest.batch?.fields ?? fieldNode();
          const exit = !connectedToNext && !clippedEnd;
          const danger = unlock === undefined ? playtest.areas.get(segment) : startUs < unlock ? 1 : undefined;
          const edge = playAreaMaterial(node, leftPoints, rightPoints, centerPoints, danger,
            layout.gameplayScale, materialPulse, !connectedToPrevious && !clippedStart, exit && split === endUs,
            startUs, split);
          if (split < endUs) {
            const ready = fieldPath(segment, split, endUs);
            if (ready.leftPoints.length >= 2) {
              playAreaMaterial(node, ready.leftPoints, ready.rightPoints, ready.centerPoints, undefined,
                layout.gameplayScale, materialPulse, false, exit, split, endUs);
            }
          }
          if (!clippedStart && connectedToPrevious) {
            drawSkyAreaJoin("detail" in node ? node.detail : node, previous, segment, segment.startUs, edge);
          }
          continue;
        }
        const polygon = [...leftPoints, ...rightPoints.slice().reverse()];
        registerSelectionShape(note.id, polygon);
        const node = fieldNode();
        node.glow.poly(flatten(polygon)).fill({ color: THEME.skyAreaGlow, alpha: 0.07 * materialPulse });
        line(node.glow, leftPoints)
          .stroke({ color: THEME.skyAreaGlow, alpha: 0.3 * materialPulse, width: 13 });
        line(node.glow, rightPoints)
          .stroke({ color: THEME.skyAreaGlow, alpha: 0.3 * materialPulse, width: 13 });
        node.body.poly(flatten(polygon))
          .fill({ color: THEME.skyArea, alpha: 0.3 })
          .stroke({ color: THEME.skyAreaGlow, alpha: 0.26, width: 1 });
        node.body.poly(flatten(polygon)).fill({ color: THEME.skyNear, alpha: 0.08 });
        line(node.detail, leftPoints).stroke({ color: THEME.skyAreaEdge, alpha: 0.94, width: 2.2 });
        line(node.detail, rightPoints).stroke({ color: THEME.skyAreaEdge, alpha: 0.94, width: 2.2 });
        line(node.detail, centerPoints)
          .stroke({ color: THEME.skyAreaEdge, alpha: 0.34, width: 1 });
        for (let sampleIndex = 4; sampleIndex < leftPoints.length; sampleIndex += 5) {
          line(node.detail, [leftPoints[sampleIndex], rightPoints[sampleIndex]])
            .stroke({ color: THEME.skyAreaEdge, alpha: 0.18, width: 1 });
        }
        if (clippedStart || !connectedToPrevious) {
          drawSkyAreaEndpoint(node.detail, leftPoints[0], rightPoints[0]);
        } else if (previous) {
          drawSkyAreaJoin(node.detail, previous, segment, segment.startUs);
        }
        if (clippedEnd || !connectedToNext) {
          drawSkyAreaEndpoint(node.detail, leftPoints.at(-1)!, rightPoints.at(-1)!);
        }
        node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
        bindNoteInteraction(node, note, "SKYAREA", segment.id);
        decorateSelection(
          node,
          polygon,
          true,
          skyAreaMoveSegmentId !== undefined && segment.id !== skyAreaMoveSegmentId,
        );
      }
      if (selected.size === 1 && selected.has(note.id)) {
        // Every segment endpoint is editable. At a join the next segment's start owns the
        // upper half of the row and the previous segment's end the lower half.
        const visiblePoints = skyAreaEditPoints(note, timing).flatMap((editPoint) => {
          const depth = depthFor(editPoint.timeUs);
          return inView(depth) ? [{ editPoint, rowY: skyPoint(layout, 0.5, depth).y }] : [];
        });
        const visibleRows = visiblePoints.map(({ rowY }) => rowY);
        for (const { editPoint, rowY } of visiblePoints) {
          renderSkyAreaEndpointHandles(
            note,
            editPoint,
            chainHandleVerticalBounds(visibleRows, rowY),
            editPoint.joined ? (editPoint.endpoint === "start" ? "upper" : "lower") : undefined,
          );
        }
        const activeSegment = note.segments.find((segment) => segment.id === activeSkyAreaSegmentId)
          ?? note.segments[0];
        if (activeSegment) renderDurationHandle(note, activeSegment);
      }
    }

    if ((note.type === "hold" || isSkyAreaNote(note))
      && (hoveredId === note.id || selected.has(note.id))) {
      const node = acquire(`${note.id}:handles`, note.id, "handles", layers.edit, note.type.toUpperCase());
      for (const sample of noteSamples(note, chart, timing)) {
        const depth = depthFor(sample.timeUs);
        if (!inView(depth)) continue;
        let point: PerspectivePoint;
        if (note.type === "hold") {
          point = groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan / 2, depth);
        } else {
          const segment = note.segments.find((item) => item.id === sample.segmentId);
          if (!segment) continue;
          const bounds = skyAreaBoundsAt(segment, sample.timeUs);
          point = skyPoint(layout, (bounds.left + bounds.right) / 2, depth);
        }
        node.detail.circle(point.x, point.y, 3.2)
          .fill({ color: THEME.selected, alpha: 0.94 })
          .stroke({ color: THEME.hovered, alpha: 0.9, width: 1 });
      }
    }
  }

  for (const event of chart.events) {
    const depth = depthFor(event.timeUs);
    if (!inView(depth)) continue;
    const timePoint = groundTimePoint(layout, depth);
    let x = groundBoundaryPoint(layout, 0, depth).x - 20;
    const y = timePoint.y;
    let color: number = THEME.tempo;
    let label = "BPM";
    if (event.type === "scroll-speed") {
      x -= 34;
      color = THEME.scroll;
      label = `${(event.multiplierMicro / 1_000_000).toFixed(2)}×`;
    } else if (event.type === "lane-visibility") {
      const point = groundLaneTimePoint(layout, event.lane, depth);
      x = point.x;
      color = event.enabled ? THEME.laneEvent : THEME.rightEdge;
      label = event.enabled ? "ON" : "OFF";
    }
    registerSelectionShape(event.id, [
      { x: x - 10, y: y - 10 },
      { x: x + 10, y: y - 10 },
      { x: x + 10, y: y + 10 },
      { x: x - 10, y: y + 10 },
    ]);
    const marker = acquireGraphics(layers.events)
      .circle(x, y, 10)
      .fill({ color, alpha: 0.08 * materialPulse })
      .poly([x, y - 6, x + 6, y, x, y + 6, x - 6, y])
      .fill({ color, alpha: 0.98 });
    const focused = event.type !== "lane-visibility" && controlEventFocus === event.type;
    if (focused) marker.stroke({ color, width: 2.2, alpha: 0.9 });
    if (selected.has(event.id)) marker.stroke({ color: THEME.selected, width: 2 });
    marker.eventMode = "static";
    marker.cursor = "pointer";
    marker.hitArea = new Rectangle(x - 10, y - 10, 20, 20);
    bindEventInteraction(marker, event, depth);
    layers.events.addChild(marker);
    addEventLabel(layers.events, label, x, y, color, THEME.background);
  }

  nodePool.releaseInvisible();
  return { visibleNoteHeads, visibleSkyAreaSegments };
}
