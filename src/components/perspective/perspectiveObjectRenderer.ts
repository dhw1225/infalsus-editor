import { FederatedPointerEvent, Graphics, Rectangle } from "pixi.js";
import {
  createFlickVisualShape,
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
  skyPoint,
  type ChartV1,
  type ControlEventFocus,
  type ControlEvent,
  type FlickNote,
  type NoteV1,
  type PerspectivePoint,
  type SkyAreaNote,
  type SkyAreaSegment,
} from "../../core";
import { PerspectiveNodePool } from "./perspectiveNodePool";
import {
  addEventLabel,
  flatten,
  groundRibbon,
  inView,
  line,
  type EditorLayers,
  type VisualNode,
} from "./pixiScene";
import { PERSPECTIVE_THEME, type CanvasPalette } from "./perspectiveTheme";

interface PerspectiveObjectRendererOptions {
  palette?: CanvasPalette;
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
  pulse: number;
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
    pulse,
    registerSelectionShape,
    renderDurationHandle,
    renderWidthHandle,
    selected,
    visibleEndUs,
  } = options;
  const THEME = options.palette ?? PERSPECTIVE_THEME;
  const acquire = nodePool.acquire.bind(nodePool);
  const decorateSelection = (
    node: VisualNode,
    points: PerspectivePoint[],
    closed = true,
  ) => nodePool.decorateSelection(node, points, selected, hoveredId, closed);
  let visibleNoteHeads = 0;
  let visibleSkyAreaSegments = 0;

  const renderGroundHead = (note: Extract<NoteV1, { type: "tap" | "hold" }>) => {
    const depth = depthFor(note.timeUs);
    if (!inView(depth)) return;
    visibleNoteHeads += 1;
    const nearDepth = Math.max(0, depth - 0.0055);
    const farDepth = Math.min(1, depth + 0.0085);
    const polygon = groundRibbon(layout, note.laneStart, note.laneSpan, nearDepth, farDepth);
    registerSelectionShape(note.id, polygon);
    const crossSection = groundSpanPoints(layout, note.laneStart, note.laneSpan, depth);
    const node = acquire(`${note.id}:head`, note.id, note.type, layers.notes, note.type.toUpperCase());
    node.glow.poly(flatten(polygon)).fill({
      color: note.type === "tap" ? THEME.tapCore : THEME.holdCore,
      alpha: 0.2 * pulse,
    });
    node.glow.stroke({ color: THEME.tapCore, alpha: 0.22 * pulse, width: 7 });
    node.body.poly(flatten(polygon)).fill({
      color: note.type === "tap" ? THEME.tapBody : THEME.hold,
      alpha: 0.94,
    });
    line(node.detail, crossSection).stroke({ color: THEME.tapCore, alpha: 0.98, width: 3.2 });
    line(node.detail, groundSpanPoints(layout, note.laneStart, note.laneSpan, farDepth))
      .stroke({ color: 0x3b8ca8, alpha: 0.9, width: 1.2 });
    node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
    line(node.interaction, crossSection).stroke({ color: 0xffffff, alpha: 0.001, width: 18 });
    bindNoteInteraction(node, note, note.type.toUpperCase());
    decorateSelection(node, polygon);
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
    const shape = createFlickVisualShape(left, right, note.direction);
    registerSelectionShape(note.id, shape.base);
    registerSelectionShape(note.id, shape.terminal);
    const node = acquire(`${note.id}:head`, note.id, "flick", layers.notes, "FLICK");
    node.glow.poly(flatten(shape.base)).fill({ color, alpha: 0.18 * pulse });
    node.glow.stroke({ color, alpha: 0.2 * pulse, width: 9 });
    node.body.poly(flatten(shape.base)).fill({ color, alpha: 0.76 });
    node.body.stroke({ color, alpha: 0.94, width: 1.4 });
    node.detail.poly(flatten(shape.core)).fill({ color: 0xf4ffff, alpha: 0.94 });
    node.detail.poly(flatten(shape.terminal)).fill({ color, alpha: 0.99 })
      .stroke({ color: 0xf8ffff, alpha: 0.96, width: 1.6 });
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
        node.glow.poly(flatten(polygon)).fill({ color: THEME.hold, alpha: 0.1 * pulse });
        node.body.poly(flatten(polygon)).fill({ color: THEME.hold, alpha: 0.31 });
        const leftEdge = [
          groundLaneCoordinatePoint(layout, note.laneStart, startDepth),
          groundLaneCoordinatePoint(layout, note.laneStart, endDepth),
        ];
        const rightEdge = [
          groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan, startDepth),
          groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan, endDepth),
        ];
        const centerLine = [
          groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan / 2, startDepth),
          groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan / 2, endDepth),
        ];
        line(node.detail, leftEdge).stroke({ color: THEME.hold, alpha: 0.9, width: 2 });
        line(node.detail, rightEdge).stroke({ color: THEME.hold, alpha: 0.9, width: 2 });
        line(node.detail, centerLine).stroke({ color: THEME.holdCore, alpha: 0.96, width: 2.2 });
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
        const startUs = Math.max(currentTimeUs, segment.startUs);
        const endUs = Math.min(visibleEndUs, segment.endUs);
        if (endUs <= startUs) continue;
        const leftPoints: PerspectivePoint[] = [];
        const rightPoints: PerspectivePoint[] = [];
        for (let index = 0; index <= 28; index += 1) {
          const timeUs = startUs + (endUs - startUs) * index / 28;
          const depth = depthFor(timeUs);
          if (!inView(depth)) continue;
          const bounds = skyAreaBoundsAt(segment, timeUs);
          leftPoints.push(skyPoint(layout, bounds.left, depth));
          rightPoints.push(skyPoint(layout, bounds.right, depth));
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
        line(node.glow, leftPoints).stroke({ color: THEME.skyAreaGlow, alpha: 0.34 * pulse, width: 11 });
        line(node.glow, rightPoints).stroke({ color: THEME.skyAreaGlow, alpha: 0.34 * pulse, width: 11 });
        node.body.poly(flatten(polygon)).fill({ color: THEME.skyArea, alpha: 0.38 });
        line(node.detail, leftPoints).stroke({ color: THEME.skyAreaEdge, alpha: 0.94, width: 2.2 });
        line(node.detail, rightPoints).stroke({ color: THEME.skyAreaEdge, alpha: 0.94, width: 2.2 });
        const previous = note.segments[segmentIndex - 1];
        const next = note.segments[segmentIndex + 1];
        const clippedStart = startUs > segment.startUs;
        const clippedEnd = endUs < segment.endUs;
        const connectedToPrevious = previous?.endUs === segment.startUs;
        const connectedToNext = next?.startUs === segment.endUs;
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
    const marker = new Graphics().poly([x, y - 6, x + 6, y, x, y + 6, x - 6, y])
      .fill({ color, alpha: 0.98 });
    const focused = event.type !== "lane-visibility" && controlEventFocus === event.type;
    if (focused) marker.stroke({ color, width: 2.2, alpha: 0.9 });
    if (selected.has(event.id)) marker.stroke({ color: THEME.selected, width: 2 });
    marker.eventMode = "static";
    marker.cursor = "pointer";
    marker.hitArea = new Rectangle(x - 10, y - 10, 20, 20);
    bindEventInteraction(marker, event, depth);
    layers.events.addChild(marker);
    addEventLabel(layers.events, label, x, y, color);
  }

  nodePool.releaseInvisible();
  return { visibleNoteHeads, visibleSkyAreaSegments };
}
