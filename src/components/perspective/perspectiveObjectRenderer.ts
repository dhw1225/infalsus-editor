import { Graphics, Rectangle } from "pixi.js";
import {
  createFlickVisualShape,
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
  skyAreaJoinSpans,
  skyAreaRenderEndUs,
  skyAreaTimesConnected,
  skyPoint,
  type ChartV1,
  type ControlEventFocus,
  type ControlEvent,
  type FlickNote,
  type GroundNote,
  type NoteV1,
  type PerspectivePoint,
  type SkyAreaNote,
  type SkyAreaSegment,
  type TimingMap,
} from "../../core";
import { PerspectiveNodePool } from "./perspectiveNodePool";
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
  controlEventFocus: ControlEventFocus;
  layers: EditorLayers;
  nodePool: PerspectiveNodePool;
  layout: ReturnType<typeof import("../../core").createPerspectiveLayout>;
  selected: ReadonlySet<string>;
  hoveredId?: string;
  activeSkyAreaSegmentId?: string;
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
    note: FlickNote | SkyAreaNote,
    ratio: number,
    timeUs: number,
    edge: "left" | "right",
    segmentId?: string,
    endpoint?: "start" | "end",
  ) => void;
  renderGroundWidthHandle: (
    key: string,
    note: GroundNote,
    boundary: number,
    timeUs: number,
    edge: "left" | "right",
  ) => void;
  renderDurationHandle: (note: SkyAreaNote, segment: SkyAreaSegment) => void;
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
    registerSelectionShape,
    renderDurationHandle,
    renderGroundWidthHandle,
    renderWidthHandle,
    selected,
    timing,
    visibleEndUs,
  } = options;
  const THEME = layers.palette;
  const materialPulse = materialPulseAt(currentTimeUs);
  const acquire = nodePool.acquire.bind(nodePool);
  const decorateSelection = (
    node: VisualNode,
    points: PerspectivePoint[],
    closed = true,
  ) => {
    if (hoveredId !== node.objectId && !selected.has(node.objectId)) return;
    if (closed) node.edit.poly(flatten(points));
    else line(node.edit, points);
    node.edit.stroke({
      color: selected.has(node.objectId) ? THEME.selected : THEME.hovered,
      alpha: selected.has(node.objectId) ? 0.98 : 0.78,
      width: selected.has(node.objectId) ? 2.2 : 1.4,
    });
  };
  let visibleNoteHeads = 0;
  let visibleSkyAreaSegments = 0;

  const renderGroundHead = (note: Extract<NoteV1, { type: "tap" | "hold" }>) => {
    const depth = depthFor(note.timeUs);
    if (!inView(depth)) return;
    visibleNoteHeads += 1;
    const nearDepth = Math.max(0, depth - 0.0065);
    const farDepth = Math.min(1, depth + 0.0115);
    const polygon = groundRibbon(layout, note.laneStart, note.laneSpan, nearDepth, farDepth);
    const bevelInset = Math.min(0.055, note.laneSpan * 0.065);
    const bevelPolygon = groundRibbon(
      layout,
      note.laneStart + bevelInset,
      Math.max(0.02, note.laneSpan - bevelInset * 2),
      Math.min(farDepth, nearDepth + 0.0012),
      Math.max(nearDepth, farDepth - 0.0012),
    );
    const insetAmount = Math.min(0.14, note.laneSpan * 0.15);
    const innerPolygon = groundRibbon(
      layout,
      note.laneStart + insetAmount,
      Math.max(0.02, note.laneSpan - insetAmount * 2),
      Math.min(farDepth, nearDepth + 0.0032),
      Math.max(nearDepth, farDepth - 0.0032),
    );
    registerSelectionShape(note.id, polygon);
    const crossSection = groundSpanPoints(layout, note.laneStart, note.laneSpan, depth);
    const detailedMaterial = Math.abs(crossSection.at(-1)!.x - crossSection[0].x) >= 30;
    const node = acquire(`${note.id}:head`, note.id, note.type, layers.notes, note.type.toUpperCase());
    const bodyColor = note.type === "tap" ? THEME.tapBody : THEME.hold;
    const coreColor = note.type === "tap" ? THEME.tapCore : THEME.holdCore;
    node.glow.poly(flatten(polygon)).fill({
      color: coreColor,
      alpha: 0.14 * materialPulse,
    });
    node.glow.stroke({ color: coreColor, alpha: 0.24 * materialPulse, width: 9 });
    node.body.poly(flatten(polygon))
      .fill({ color: bodyColor, alpha: 0.48 })
      .stroke({ color: coreColor, alpha: 0.98, width: 2 });
    if (detailedMaterial) {
      node.body.poly(flatten(bevelPolygon))
        .fill({ color: coreColor, alpha: 0.18 })
        .stroke({ color: bodyColor, alpha: 0.72, width: 0.9 });
    }
    node.body.poly(flatten(innerPolygon))
      .fill({ color: THEME.background, alpha: 0.7 })
      .stroke({ color: bodyColor, alpha: detailedMaterial ? 0.52 : 0.34, width: 0.8 });
    if (detailedMaterial) {
      node.detail.poly(flatten(innerPolygon)).fill({ color: bodyColor, alpha: 0.2 });
    }
    line(node.detail, crossSection).stroke({ color: coreColor, alpha: 0.98, width: 2.8 });
    if (detailedMaterial) {
      line(node.detail, groundSpanPoints(layout, note.laneStart, note.laneSpan, farDepth))
        .stroke({ color: coreColor, alpha: 0.8, width: 1.4 });
    }
    const centerCoordinate = note.laneStart + note.laneSpan / 2;
    const nearCenter = groundLaneCoordinatePoint(layout, centerCoordinate, nearDepth);
    const farCenter = groundLaneCoordinatePoint(layout, centerCoordinate, farDepth);
    line(node.detail, [nearCenter, farCenter])
      .stroke({ color: THEME.background, alpha: 0.72, width: 3.8 });
    line(node.detail, [nearCenter, farCenter])
      .stroke({ color: coreColor, alpha: note.type === "tap" ? 0.92 : 0.72, width: 1.15 });
    if (detailedMaterial) {
      for (const ratio of [0.1, 0.9]) {
        const coordinate = note.laneStart + note.laneSpan * ratio;
        line(node.detail, [
          groundLaneCoordinatePoint(layout, coordinate, nearDepth),
          groundLaneCoordinatePoint(layout, coordinate, farDepth),
        ]);
      }
      node.detail.stroke({ color: coreColor, alpha: 0.42, width: 0.75 });
    }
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
    const depth = depthFor(note.timeUs);
    if (!inView(depth)) return;
    visibleNoteHeads += 1;
    const center = rationalToNumber(note.center);
    const half = rationalToNumber(note.width) / 2;
    const left = skyPoint(layout, center - half, depth);
    const right = skyPoint(layout, center + half, depth);
    const color = note.direction === "left" ? THEME.flickLeft : THEME.flickRight;
    const shape = createFlickVisualShape(left, right, note.direction, noteVisualScale(layout, depth, "sky"));
    registerSelectionShape(note.id, shape.base);
    registerSelectionShape(note.id, shape.terminal);
    const node = acquire(`${note.id}:head`, note.id, "flick", layers.notes, "FLICK");
    const echoOffset = (note.direction === "left" ? 1 : -1) * (5 + materialPulse * 3);
    const echo = shape.base.map((point) => ({ x: point.x + echoOffset, y: point.y + 2 }));
    node.glow.poly(flatten(echo)).fill({ color, alpha: 0.07 * materialPulse });
    node.glow.poly(flatten(shape.base)).fill({ color, alpha: 0.16 * materialPulse });
    node.glow.stroke({ color, alpha: 0.22 * materialPulse, width: 11 });
    node.body.poly(flatten(shape.base))
      .fill({ color, alpha: 0.54 })
      .stroke({ color: 0xf8ffff, alpha: 0.9, width: 1.35 });
    node.body.poly(flatten(shape.core))
      .fill({ color: THEME.background, alpha: 0.44 })
      .stroke({ color, alpha: 0.76, width: 2.8 });
    node.detail.poly(flatten(shape.core)).fill({ color: 0xf4ffff, alpha: 0.96 });
    line(node.detail, shape.base.slice(0, 3))
      .stroke({ color: 0xf8ffff, alpha: 0.68, width: 1 });
    line(node.detail, shape.base.slice(3).reverse())
      .stroke({ color, alpha: 0.72, width: 1 });
    line(node.detail, [shape.base[1], shape.base[4]])
      .stroke({ color: 0xf8ffff, alpha: 0.34, width: 0.9 });
    node.detail.poly(flatten(shape.terminal)).fill({ color, alpha: 0.96 })
      .stroke({ color: 0xf8ffff, alpha: 0.98, width: 1.8 });
    line(node.detail, [shape.terminal[1], shape.terminal[5]])
      .stroke({ color: THEME.background, alpha: 0.46, width: 2.4 });
    line(node.detail, [shape.tail, shape.terminalCenter])
      .stroke({ color: 0xf8ffff, alpha: 0.74, width: 0.85 });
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

  const drawSkyAreaEndpoint = (
    graphic: Graphics,
    left: PerspectivePoint,
    right: PerspectivePoint,
  ) => {
    line(graphic, [left, right])
      .stroke({ color: THEME.skyAreaEdge, alpha: 0.7, width: 1.5 });
  };

  const drawSkyAreaJoin = (
    graphic: Graphics,
    previous: SkyAreaSegment,
    next: SkyAreaSegment,
    timeUs: number,
  ) => {
    const depth = depthFor(timeUs);
    if (!inView(depth)) return;
    const previousBounds = skyAreaBoundsAt(previous, timeUs);
    const nextBounds = skyAreaBoundsAt(next, timeUs);
    for (const span of skyAreaJoinSpans(previousBounds, nextBounds)) {
      const left = Math.max(0, Math.min(1, span.left));
      const right = Math.max(0, Math.min(1, span.right));
      if (right - left <= 1e-6) continue;
      drawSkyAreaEndpoint(graphic, skyPoint(layout, left, depth), skyPoint(layout, right, depth));
    }
  };

  for (const note of chart.notes) {
    if (note.type === "hold") {
      const bodyStartUs = Math.max(currentTimeUs, note.timeUs);
      const bodyEndUs = Math.min(visibleEndUs, note.timeUs + note.durationUs);
      if (bodyEndUs > bodyStartUs) {
        const startDepth = depthFor(bodyStartUs);
        const endDepth = depthFor(bodyEndUs);
        const polygon = groundRibbon(layout, note.laneStart, note.laneSpan, startDepth, endDepth);
        registerSelectionShape(note.id, polygon);
        const node = acquire(`${note.id}:body`, note.id, "hold-body", layers.bodies, "HOLD");
        node.glow.poly(flatten(polygon)).fill({ color: THEME.hold, alpha: 0.08 * materialPulse });
        node.glow.stroke({ color: THEME.hold, alpha: 0.15 * materialPulse, width: 8 });
        node.body.poly(flatten(polygon))
          .fill({ color: THEME.hold, alpha: 0.23 })
          .stroke({ color: THEME.holdCore, alpha: 0.76, width: 1.25 });
        const bodyInset = Math.min(0.12, note.laneSpan * 0.12);
        const insetPolygon = groundRibbon(
          layout,
          note.laneStart + bodyInset,
          Math.max(0.02, note.laneSpan - bodyInset * 2),
          startDepth,
          endDepth,
        );
        node.body.poly(flatten(insetPolygon))
          .fill({ color: THEME.background, alpha: 0.3 })
          .stroke({ color: THEME.hold, alpha: 0.28, width: 0.8 });
        const startSpan = groundSpanPoints(layout, note.laneStart, note.laneSpan, startDepth);
        const endSpan = groundSpanPoints(layout, note.laneStart, note.laneSpan, endDepth);
        const leftEdge = [startSpan[0], endSpan[0]];
        const rightEdge = [startSpan.at(-1)!, endSpan.at(-1)!];
        const centerCoordinate = note.laneStart + note.laneSpan / 2;
        const centerLine = [
          groundLaneCoordinatePoint(layout, centerCoordinate, startDepth),
          groundLaneCoordinatePoint(layout, centerCoordinate, endDepth),
        ];
        line(node.detail, leftEdge).stroke({ color: THEME.background, alpha: 0.68, width: 4.4 });
        line(node.detail, rightEdge).stroke({ color: THEME.background, alpha: 0.68, width: 4.4 });
        line(node.detail, leftEdge).stroke({ color: THEME.holdCore, alpha: 0.94, width: 1.6 });
        line(node.detail, rightEdge).stroke({ color: THEME.holdCore, alpha: 0.94, width: 1.6 });
        line(node.detail, centerLine).stroke({ color: THEME.background, alpha: 0.72, width: 5 });
        for (const offset of [-0.035, 0.035]) {
          line(node.detail, [
            groundLaneCoordinatePoint(layout, centerCoordinate + offset, startDepth),
            groundLaneCoordinatePoint(layout, centerCoordinate + offset, endDepth),
          ]).stroke({ color: THEME.holdCore, alpha: 0.9, width: 1.25 });
        }
        for (let rib = 1; rib <= 11; rib += 1) {
          const ribDepth = startDepth + (endDepth - startDepth) * rib / 12;
          line(node.detail, groundSpanPoints(layout, note.laneStart, note.laneSpan, ribDepth))
            .stroke({
              color: THEME.holdCore,
              alpha: rib % 3 === 0 ? 0.24 : 0.105,
              width: rib % 3 === 0 ? 1 : 0.65,
            });
        }
        node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
        line(node.interaction, centerLine).stroke({ color: 0xffffff, alpha: 0.001, width: 20 });
        bindNoteInteraction(node, note, "HOLD");
        decorateSelection(node, polygon);
      }
      renderGroundHead(note);
    } else if (note.type === "tap") {
      renderGroundHead(note);
    } else if (note.type === "flick") {
      renderFlick(note);
    } else {
      for (const [segmentIndex, segment] of note.segments.entries()) {
        const previous = note.segments[segmentIndex - 1];
        const next = note.segments[segmentIndex + 1];
        const visualEndUs = skyAreaRenderEndUs(segment.endUs, next?.startUs, timing);
        const startUs = Math.max(currentTimeUs, segment.startUs);
        const endUs = Math.min(visibleEndUs, visualEndUs);
        if (endUs <= startUs) continue;
        const leftPoints: PerspectivePoint[] = [];
        const rightPoints: PerspectivePoint[] = [];
        const centerPoints: PerspectivePoint[] = [];
        for (let index = 0; index <= 28; index += 1) {
          const timeUs = startUs + (endUs - startUs) * index / 28;
          const depth = depthFor(timeUs);
          if (!inView(depth)) continue;
          const bounds = skyAreaBoundsAt(segment, timeUs);
          leftPoints.push(skyPoint(layout, bounds.left, depth));
          rightPoints.push(skyPoint(layout, bounds.right, depth));
          centerPoints.push(skyPoint(layout, (bounds.left + bounds.right) / 2, depth));
        }
        if (leftPoints.length < 2) continue;
        visibleSkyAreaSegments += 1;
        const polygon = [...leftPoints, ...rightPoints.slice().reverse()];
        registerSelectionShape(note.id, polygon);
        const node = acquire(
          `${note.id}:segment:${segment.id}`,
          note.id,
          "sky-area",
          layers.skyArea,
          "SKYAREA",
        );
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
        const clippedStart = startUs > segment.startUs;
        const clippedEnd = endUs < visualEndUs;
        const connectedToPrevious = previous !== undefined
          && skyAreaTimesConnected(previous.endUs, segment.startUs, timing);
        const connectedToNext = next !== undefined
          && skyAreaTimesConnected(segment.endUs, next.startUs, timing);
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
        decorateSelection(node, polygon);
      }
      if (selected.size === 1 && selected.has(note.id)) {
        const activeSegment = note.segments.find((segment) => segment.id === activeSkyAreaSegmentId)
          ?? note.segments[0];
        if (activeSegment) {
          for (const endpoint of ["start", "end"] as const) {
            const point = activeSegment[endpoint];
            const timeUs = endpoint === "start" ? activeSegment.startUs : activeSegment.endUs;
            const center = rationalToNumber(point.center);
            const half = rationalToNumber(point.width) / 2;
            renderWidthHandle(
              `${note.id}:resize:${activeSegment.id}:${endpoint}:left`,
              note,
              center - half,
              timeUs,
              "left",
              activeSegment.id,
              endpoint,
            );
            renderWidthHandle(
              `${note.id}:resize:${activeSegment.id}:${endpoint}:right`,
              note,
              center + half,
              timeUs,
              "right",
              activeSegment.id,
              endpoint,
            );
          }
          renderDurationHandle(note, activeSegment);
        }
      }
    }

    if ((note.type === "hold" || isSkyAreaNote(note))
      && (hoveredId === note.id || selected.has(note.id))) {
      const node = acquire(`${note.id}:handles`, note.id, "handles", layers.edit, note.type.toUpperCase());
      for (const sample of noteSamples(note, chart)) {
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
