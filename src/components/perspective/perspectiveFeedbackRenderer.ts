import { FederatedPointerEvent, type Graphics, Rectangle } from "pixi.js";
import {
  formatMilliseconds,
  groundLaneCoordinatePoint,
  rationalToNumber,
  skyPoint,
  type FlickNote,
  type GroundNote,
  type HoldNote,
  type PerspectivePoint,
  type PlayfieldViewport,
  type SkyAreaNote,
  type SkyAreaSegment,
} from "../../core";
import type { MarqueeSelection } from "./perspectiveInteractionTypes";
import { PerspectiveNodePool } from "./perspectiveNodePool";
import { acquireGraphics, addText, inView, line, type EditorLayers } from "./pixiScene";

const marqueeColors = new WeakMap<Graphics, number>();

interface FeedbackRenderContext {
  nodePool: PerspectiveNodePool;
  layers: EditorLayers;
  layout: ReturnType<typeof import("../../core").createPerspectiveLayout>;
  depthFor: (timeUs: number) => number;
}

export interface VerticalHitBounds {
  /** Smallest screen y (towards the horizon) the hit area may reach. */
  top: number;
  /** Largest screen y the hit area may reach. */
  bottom: number;
}

/**
 * Limits the handles on screen row `y` to a third of the way towards each neighbouring SkyArea
 * endpoint row in `rowYs`. Every boundary of a short, distant segment stays reachable, and the
 * middle third between two boundaries remains the segment body for selecting and dragging.
 * Endpoints on the same row (the two sides of a join) are split by `JoinHandleSide` instead.
 */
export function chainHandleVerticalBounds(rowYs: readonly number[], y: number): VerticalHitBounds {
  let top = -Infinity;
  let bottom = Infinity;
  for (const other of rowYs) {
    if (Math.abs(other - y) < 1) continue;
    if (other < y) top = Math.max(top, y - (y - other) / 3);
    else bottom = Math.min(bottom, y + (other - y) / 3);
  }
  return { top, bottom };
}

/**
 * The side of a SkyArea join a handle edits. The next segment's start owns the upper half of the
 * join row and the previous segment's end the lower half, so both sides stay reachable even when
 * they coincide; an unjoined endpoint uses the full row.
 */
export type JoinHandleSide = "upper" | "lower";

function rowHitRange(
  y: number,
  reach: number,
  vertical?: VerticalHitBounds,
  side?: JoinHandleSide,
): { top: number; bottom: number } {
  const top = Math.max(side === "lower" ? y : y - reach, vertical?.top ?? -Infinity);
  const bottom = Math.min(side === "upper" ? y : y + reach, vertical?.bottom ?? Infinity);
  return { top, bottom: Math.max(top, bottom) };
}

/** Leave the middle of even a narrow note available for whole-object dragging. */
export function widthHandleHitArea(
  point: PerspectivePoint,
  centerX: number,
  edge: "left" | "right",
  vertical?: VerticalHitBounds,
  side?: JoinHandleSide,
): Rectangle {
  const midpoint = (point.x + centerX) / 2;
  const left = edge === "right" ? Math.max(point.x - 8, midpoint) : point.x - 8;
  const right = edge === "left" ? Math.min(point.x + 8, midpoint) : point.x + 8;
  const { top, bottom } = rowHitRange(point.y, 13, vertical, side);
  return new Rectangle(left, top, Math.max(0, right - left), bottom - top);
}

/** A SkyArea endpoint centre handle stays between the hit regions of its two width handles. */
export function centerHandleHitArea(
  point: PerspectivePoint,
  leftX: number,
  rightX: number,
  vertical?: VerticalHitBounds,
  side?: JoinHandleSide,
): Rectangle {
  const left = Math.max(point.x - 7, (leftX + point.x) / 2);
  const right = Math.min(point.x + 7, (rightX + point.x) / 2);
  const { top, bottom } = rowHitRange(point.y, 9, vertical, side);
  return new Rectangle(left, top, Math.max(0, right - left), bottom - top);
}

export function renderWidthHandle(
  context: FeedbackRenderContext,
  options: {
    key: string;
    note: FlickNote | SkyAreaNote;
    ratio: number;
    centerRatio: number;
    edge: "left" | "right";
    timeUs: number;
    verticalBounds?: VerticalHitBounds;
    side?: JoinHandleSide;
    onPointerDown: (event: FederatedPointerEvent) => void;
  },
): boolean {
  const depth = context.depthFor(options.timeUs);
  if (!inView(depth)) return false;
  const theme = context.layers.palette;
  const point = skyPoint(context.layout, options.ratio, depth);
  const node = context.nodePool.acquire(
    options.key,
    options.note.id,
    "width-handle",
    context.layers.edit,
    "对称宽度手柄",
  );
  const barTop = options.side === "upper" ? point.y - 9 : options.side === "lower" ? point.y + 1 : point.y - 8;
  node.body.roundRect(point.x - 2.5, barTop, 5, options.side ? 8 : 16, 2.5)
    .fill({ color: theme.selected, alpha: 0.96 })
    .stroke({ color: theme.hovered, alpha: 0.95, width: 1.2 });
  const hitArea = widthHandleHitArea(
    point,
    skyPoint(context.layout, options.centerRatio, depth).x,
    options.edge,
    options.verticalBounds,
    options.side,
  );
  node.interaction.rect(hitArea.x, hitArea.y, hitArea.width, hitArea.height)
    .fill({ color: 0xffffff, alpha: 0.001 });
  node.interaction.hitArea = hitArea;
  node.interaction.cursor = "ew-resize";
  node.interaction.on("pointerdown", options.onPointerDown);
  return true;
}

/** Renders the handle that slides one SkyArea endpoint centre while keeping its width. */
export function renderCenterHandle(
  context: FeedbackRenderContext,
  options: {
    key: string;
    note: SkyAreaNote;
    ratio: number;
    leftRatio: number;
    rightRatio: number;
    timeUs: number;
    verticalBounds?: VerticalHitBounds;
    side?: JoinHandleSide;
    onPointerDown: (event: FederatedPointerEvent) => void;
  },
): boolean {
  const depth = context.depthFor(options.timeUs);
  if (!inView(depth)) return false;
  const theme = context.layers.palette;
  const point = skyPoint(context.layout, options.ratio, depth);
  const node = context.nodePool.acquire(
    options.key,
    options.note.id,
    "center-handle",
    context.layers.edit,
    "端点中心手柄",
  );
  // A join side is a triangle inside its own segment; an unjoined endpoint is a full diamond.
  const size = 5.5;
  const shape = options.side === "upper"
    ? [point.x - size, point.y - 1, point.x + size, point.y - 1, point.x, point.y - 1 - size * 1.3]
    : options.side === "lower"
      ? [point.x - size, point.y + 1, point.x + size, point.y + 1, point.x, point.y + 1 + size * 1.3]
      : [point.x, point.y - size, point.x + size, point.y, point.x, point.y + size, point.x - size, point.y];
  node.body.poly(shape)
    .fill({ color: theme.selected, alpha: 0.96 })
    .stroke({ color: theme.hovered, alpha: 0.95, width: 1.2 });
  const hitArea = centerHandleHitArea(
    point,
    skyPoint(context.layout, options.leftRatio, depth).x,
    skyPoint(context.layout, options.rightRatio, depth).x,
    options.verticalBounds,
    options.side,
  );
  node.interaction.rect(hitArea.x, hitArea.y, hitArea.width, hitArea.height)
    .fill({ color: 0xffffff, alpha: 0.001 });
  node.interaction.hitArea = hitArea;
  node.interaction.cursor = "ew-resize";
  node.interaction.on("pointerdown", options.onPointerDown);
  return true;
}

export function renderGroundWidthHandle(
  context: FeedbackRenderContext,
  options: {
    key: string;
    note: GroundNote;
    boundary: number;
    edge: "left" | "right";
    timeUs: number;
    onPointerDown: (event: FederatedPointerEvent) => void;
  },
): boolean {
  const depth = context.depthFor(options.timeUs);
  if (!inView(depth)) return false;
  const theme = context.layers.palette;
  const point = groundLaneCoordinatePoint(context.layout, options.boundary, depth);
  const center = groundLaneCoordinatePoint(
    context.layout,
    options.note.laneStart + options.note.laneSpan / 2,
    depth,
  );
  const node = context.nodePool.acquire(
    options.key,
    options.note.id,
    "ground-width-handle",
    context.layers.edit,
    "地面宽度手柄",
  );
  node.body.roundRect(point.x - 2.5, point.y - 8, 5, 16, 2.5)
    .fill({ color: theme.selected, alpha: 0.96 })
    .stroke({ color: theme.hovered, alpha: 0.95, width: 1.2 });
  node.interaction.roundRect(point.x - 8, point.y - 13, 16, 26, 5)
    .fill({ color: 0xffffff, alpha: 0.001 });
  node.interaction.hitArea = widthHandleHitArea(point, center.x, options.edge);
  node.interaction.cursor = "ew-resize";
  node.interaction.on("pointerdown", options.onPointerDown);
  return true;
}

/** Renders the time handle beyond a Hold tail or one SkyArea segment tail. */
export function renderDurationHandle(
  context: FeedbackRenderContext,
  options: {
    note: HoldNote | SkyAreaNote;
    segment?: SkyAreaSegment;
    onPointerDown: (
      event: FederatedPointerEvent,
      endpoint: PerspectivePoint,
      point: PerspectivePoint,
    ) => void;
  },
): PerspectivePoint | undefined {
  const { note, segment } = options;
  let endUs: number;
  let anchorAt: (depth: number) => PerspectivePoint;
  if (note.type === "hold") {
    endUs = note.timeUs + note.durationUs;
    anchorAt = (depth) => groundLaneCoordinatePoint(
      context.layout,
      note.laneStart + note.laneSpan / 2,
      depth,
    );
  } else {
    if (!segment) return undefined;
    endUs = segment.endUs;
    anchorAt = (depth) => skyPoint(context.layout, rationalToNumber(segment.end.center), depth);
  }
  const depth = context.depthFor(endUs);
  if (!inView(depth)) return undefined;
  const theme = context.layers.palette;
  const endpoint = anchorAt(depth);
  const point = { x: endpoint.x, y: endpoint.y - 18 };
  const node = context.nodePool.acquire(
    `${note.id}:duration:${segment?.id ?? "hold"}`,
    note.id,
    "duration-handle",
    context.layers.edit,
    "时长手柄",
  );
  // On distant, narrow notes the time handle stays below every width handle.
  context.layers.edit.setChildIndex(node.container, 0);
  line(node.detail, [endpoint, point])
    .stroke({ color: theme.selected, alpha: 0.9, width: 1.5 });
  node.body.poly([
    point.x, point.y - 7,
    point.x + 7, point.y,
    point.x, point.y + 7,
    point.x - 7, point.y,
  ])
    .fill({ color: theme.selected, alpha: 0.98 })
    .stroke({ color: note.type === "hold" ? theme.holdCore : theme.skyAreaEdge, alpha: 0.98, width: 1.4 });
  // The hit circle stays close to the drawn diamond so the next segment's body remains clickable.
  node.interaction.circle(point.x, point.y, 9)
    .fill({ color: 0xffffff, alpha: 0.001 });
  node.interaction.cursor = "ns-resize";
  node.interaction.on("pointerdown", (event: FederatedPointerEvent) => {
    options.onPointerDown(event, endpoint, point);
  });
  return point;
}

export function renderTimeRangeMarker(
  layers: EditorLayers,
  viewport: PlayfieldViewport,
  depthFor: (timeUs: number) => number,
  groundTimePointAtDepth: (depth: number) => PerspectivePoint,
  timeUs: number | undefined,
  label: string,
  color: number,
): void {
  if (timeUs === undefined) return;
  const depth = depthFor(timeUs);
  if (!inView(depth)) return;
  const point = groundTimePointAtDepth(depth);
  const marker = acquireGraphics(layers.overlay);
  line(marker, [{ x: viewport.x, y: point.y }, { x: viewport.x + viewport.width, y: point.y }])
    .stroke({ color, alpha: 0.72, width: 1.2 });
  marker.eventMode = "none";
  layers.overlay.addChild(marker);
  addText(layers.overlay, `${label} ${formatMilliseconds(timeUs)}`, viewport.x + 8, point.y - 3, 11, color).anchor.y = 1;
}

export function addJudgementScrubHandles(
  layers: EditorLayers,
  layout: FeedbackRenderContext["layout"],
  onPointerDown: (event: FederatedPointerEvent, layer: "ground" | "sky") => void,
): void {
  const theme = layers.palette;
  for (const layer of ["ground", "sky"] as const) {
    const judgeY = layer === "ground" ? layout.groundJudgeY : layout.skyJudgeY;
    const handleX = Math.max(6, layout.leftBottom - 30);
    const hit = acquireGraphics(layers.overlay).roundRect(handleX, judgeY - 8, 24, 16, 4)
      .fill({ color: theme.laneDim, alpha: 0.24 })
      .stroke({ color: theme.measure, alpha: 0.54, width: 1 });
    hit.eventMode = "static";
    hit.cursor = "ns-resize";
    hit.hitArea = new Rectangle(handleX - 4, judgeY - 11, 32, 22);
    hit.on("pointerdown", (event) => onPointerDown(event, layer));
    layers.overlay.addChild(hit);
  }
}

export function createMarqueeGraphic(layers: EditorLayers): Graphics {
  const graphic = acquireGraphics(layers.overlay);
  graphic.eventMode = "none";
  marqueeColors.set(graphic, layers.palette.selected);
  return graphic;
}

export function updateMarqueeGraphic(graphic: Graphics, marquee: MarqueeSelection): void {
  graphic.clear();
  if (!marquee.started) return;
  const left = Math.min(marquee.startX, marquee.currentX);
  const top = Math.min(marquee.startY, marquee.currentY);
  const width = Math.abs(marquee.currentX - marquee.startX);
  const height = Math.abs(marquee.currentY - marquee.startY);
  const color = marqueeColors.get(graphic) ?? 0xffffff;
  graphic.rect(left, top, width, height)
    .fill({ color, alpha: 0.08 })
    .stroke({ color, alpha: 0.9, width: 1.2 });
}
