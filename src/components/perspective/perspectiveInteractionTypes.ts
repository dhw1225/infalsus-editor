import type { SkyAreaEndpointRef, TimingMap, VisualTimingMap, PlayfieldViewport } from "../../core";

/** A pointer press on a SkyArea body, used for segment clicks and double-click detection. */
export interface SkyAreaBodyPress {
  noteId: string;
  segmentId: string;
  pressedAtMs: number;
  /** Released without dragging, the press selects this segment instead of the current selection. */
  selectsSegmentOnClick: boolean;
  /** The press completed a double-click and selected the whole SkyArea. */
  doubleClick: boolean;
}

export interface ObjectPointerEdit {
  kind: "move";
  layer: "ground" | "sky" | "event" | "lane-event";
  startX: number;
  startY: number;
  startDepth: number;
  startHorizontal: number;
  anchorTimeUs: number;
  started: boolean;
  skyAreaPress?: SkyAreaBodyPress;
}

/** The last SkyArea body click that did not start a drag. */
export interface SkyAreaClick {
  noteId: string;
  atMs: number;
  x: number;
  y: number;
}

export interface ResizePointerEdit {
  kind: "resize";
  noteId: string;
  edge: "left" | "right";
  anchorTimeUs: number;
  /** SkyArea endpoint edited by the handle; undefined for a Flick. */
  target?: SkyAreaEndpointRef;
}

export interface SkyCenterPointerEdit {
  kind: "sky-center";
  noteId: string;
  target: SkyAreaEndpointRef;
  anchorTimeUs: number;
  /** SKY ratio of the press at the endpoint's depth; the drag applies the pointer offset. */
  startRatio: number;
}

export interface DurationResizePointerEdit {
  kind: "duration-resize";
  noteId: string;
  /** SkyArea segment whose tail moves; undefined for a Hold. */
  segmentId?: string;
  layer: "ground" | "sky";
  pointerOffsetY: number;
}

export interface GroundResizePointerEdit {
  kind: "ground-resize";
  noteId: string;
  edge: "left" | "right";
  anchorTimeUs: number;
}

export type PointerEdit = ObjectPointerEdit
  | ResizePointerEdit
  | SkyCenterPointerEdit
  | DurationResizePointerEdit
  | GroundResizePointerEdit;

export interface MarqueeSelection {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  additive: boolean;
  started: boolean;
}

export interface KeyboardEdit {
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
  horizontalMode: "ground" | "sky" | "none";
  anchorTimeUs: number;
  snapEnabled: boolean;
  subdivision: number;
  /** Horizontal SKY grid for Left/Right; undefined keeps continuous movement. */
  skySnapDenominator: number | undefined;
  startedAt: number;
  stepCount: number;
  animationFrame: number;
  viewTimeUs: number;
  trackSpeed: number;
  anchorDepth: number;
  viewport: PlayfieldViewport;
  anchorScreenY: number;
  anchorHeight: number;
  skyPixelWidth: number;
  timing: TimingMap;
  visualTiming: VisualTimingMap;
}

export interface MutableRef<T> {
  current: T;
}
