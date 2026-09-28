import type { SkyAreaEditTarget, TimingMap, VisualTimingMap, PlayfieldViewport } from "../../core";

export interface ObjectPointerEdit {
  kind: "move";
  layer: "ground" | "sky" | "event" | "lane-event";
  startX: number;
  startY: number;
  startDepth: number;
  startHorizontal: number;
  anchorTimeUs: number;
  started: boolean;
}

export interface ResizePointerEdit {
  kind: "resize";
  noteId: string;
  edge: "left" | "right";
  anchorTimeUs: number;
  /** SkyArea endpoint edited by the handle; undefined for a Flick. */
  target?: SkyAreaEditTarget;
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
