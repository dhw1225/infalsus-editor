import { editorShortcutsBlocked } from "../../ui/focus";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  normalizeLoopRange,
  panTimelineView,
  timelineObjectLabel,
  timelineTimeAtX,
  timelineXAtTime,
  type LoopRange,
  type TimelineObject,
  type TimelineView,
  type TimingMap,
} from "../../core";
import {
  formatTimelineClock,
  type TimelineMetrics,
  TIMELINE_ZOOM_FACTOR,
  timelineMarkerAt,
} from "./timelineGeometry";

type PointerGesture =
  | { kind: "scrub" }
  | { kind: "pan"; startX: number; view: TimelineView }
  | { kind: "loop-create"; anchorUs: number }
  | { kind: "loop-move"; startX: number; range: LoopRange }
  | { kind: "loop-start"; range: LoopRange }
  | { kind: "loop-end"; range: LoopRange };

interface UseTimelineGesturesOptions {
  view: TimelineView;
  metrics: TimelineMetrics;
  surfaceWidth: number;
  detailedMarkers: boolean;
  visibleObjects: readonly TimelineObject[];
  timing: TimingMap;
  snapEnabled: boolean;
  snapSubdivision: number;
  durationUs: number;
  navigationBounds: TimelineView;
  loopRange?: LoopRange;
  onScrubStart: () => void;
  onSeek: (timeUs: number) => void;
  setTimelineView: (view?: TimelineView) => void;
  setLoopRange: (range?: LoopRange) => void;
  setLoopEnabled: (enabled: boolean) => void;
  setStatusMessage: (message: string) => void;
  centerOn: (timeUs: number) => void;
  stopAutoFollow: () => void;
  zoomAt: (factor: number, anchorUs?: number) => void;
}

export function useTimelineGestures({
  view,
  metrics,
  surfaceWidth,
  detailedMarkers,
  visibleObjects,
  timing,
  snapEnabled,
  snapSubdivision,
  durationUs,
  navigationBounds,
  loopRange,
  onScrubStart,
  onSeek,
  setTimelineView,
  setLoopRange,
  setLoopEnabled,
  setStatusMessage,
  centerOn,
  stopAutoFollow,
  zoomAt,
}: UseTimelineGesturesOptions) {
  const gestureRef = useRef<PointerGesture | undefined>(undefined);
  const spacePressedRef = useRef(false);
  const [hovered, setHovered] = useState<TimelineObject>();
  const clearHover = () => setHovered(undefined);
  const loopBounds = useMemo(() => durationUs > 0
    ? { startUs: 0, endUs: durationUs }
    : navigationBounds, [durationUs, navigationBounds]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (editorShortcutsBlocked(event)) return;
      const target = event.target as HTMLElement | null;
      if (event.code === "Space" && !["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) {
        spacePressedRef.current = true;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") spacePressedRef.current = false;
    };
    const onBlur = () => { spacePressedRef.current = false; };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const markerAt = useCallback((x: number, y: number): TimelineObject | undefined => (
    timelineMarkerAt({ x, y, detailedMarkers, visibleObjects, view, surfaceWidth, metrics })
  ), [detailedMarkers, metrics, surfaceWidth, view, visibleObjects]);

  const snappedLoopTime = useCallback((timeUs: number, bypassSnap: boolean) => (
    snapEnabled && !bypassSnap
      ? timing.snapTimeUs(timeUs, snapSubdivision)
      : Math.round(timeUs)
  ), [snapEnabled, snapSubdivision, timing]);

  const pointerCoordinates = (event: ReactPointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const { x, y } = pointerCoordinates(event);
    clearHover();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.button === 1 || spacePressedRef.current) {
      gestureRef.current = { kind: "pan", startX: x, view };
      stopAutoFollow();
      return;
    }
    if (event.button !== 0) return;
    const rawTimeUs = timelineTimeAtX(x, view, surfaceWidth);
    if (y < metrics.rulerHeight) {
      onScrubStart();
      const startX = loopRange ? timelineXAtTime(loopRange.startUs, view, surfaceWidth) : Number.NEGATIVE_INFINITY;
      const endX = loopRange ? timelineXAtTime(loopRange.endUs, view, surfaceWidth) : Number.POSITIVE_INFINITY;
      if (loopRange && Math.abs(x - startX) <= 7) {
        gestureRef.current = { kind: "loop-start", range: loopRange };
      } else if (loopRange && Math.abs(x - endX) <= 7) {
        gestureRef.current = { kind: "loop-end", range: loopRange };
      } else if (loopRange && x > startX && x < endX) {
        gestureRef.current = { kind: "loop-move", startX: x, range: loopRange };
      } else {
        const anchorUs = snappedLoopTime(rawTimeUs, event.altKey);
        gestureRef.current = { kind: "loop-create", anchorUs };
        const range = normalizeLoopRange({ startUs: anchorUs, endUs: anchorUs + 10_000 }, loopBounds);
        if (range) {
          setLoopRange(range);
          setLoopEnabled(true);
        }
      }
      return;
    }
    const object = y >= metrics.markerTop ? markerAt(x, y) : undefined;
    if (object) {
      onScrubStart();
      onSeek(object.startUs);
      centerOn(object.startUs);
      setStatusMessage(`已定位 ${timelineObjectLabel(object.kind)}：${formatTimelineClock(object.startUs)}`);
      return;
    }
    onScrubStart();
    gestureRef.current = { kind: "scrub" };
    onSeek(rawTimeUs);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const { x, y } = pointerCoordinates(event);
    const gesture = gestureRef.current;
    if (!gesture) {
      setHovered(y >= metrics.markerTop ? markerAt(x, y) : undefined);
      return;
    }
    const rawTimeUs = timelineTimeAtX(x, view, surfaceWidth);
    if (gesture.kind === "scrub") {
      onSeek(rawTimeUs);
      return;
    }
    if (gesture.kind === "pan") {
      const deltaUs = -(x - gesture.startX) / Math.max(1, surfaceWidth)
        * (gesture.view.endUs - gesture.view.startUs);
      setTimelineView(panTimelineView(gesture.view, deltaUs, navigationBounds));
      return;
    }
    const timeUs = snappedLoopTime(rawTimeUs, event.altKey);
    if (gesture.kind === "loop-create") {
      const range = normalizeLoopRange({ startUs: gesture.anchorUs, endUs: timeUs }, loopBounds);
      if (range) setLoopRange(range);
      return;
    }
    if (gesture.kind === "loop-start") {
      const range = normalizeLoopRange({ startUs: timeUs, endUs: gesture.range.endUs }, loopBounds);
      if (range) setLoopRange(range);
      return;
    }
    if (gesture.kind === "loop-end") {
      const range = normalizeLoopRange({ startUs: gesture.range.startUs, endUs: timeUs }, loopBounds);
      if (range) setLoopRange(range);
      return;
    }
    const deltaUs = rawTimeUs - timelineTimeAtX(gesture.startX, view, surfaceWidth);
    const duration = gesture.range.endUs - gesture.range.startUs;
    let startUs = snappedLoopTime(gesture.range.startUs + deltaUs, event.altKey);
    startUs = Math.max(loopBounds.startUs, Math.min(loopBounds.endUs - duration, startUs));
    setLoopRange({ startUs: Math.round(startUs), endUs: Math.round(startUs + duration) });
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    gestureRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    clearHover();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const direction = event.deltaY !== 0 ? event.deltaY : event.deltaX;
    if (direction === 0) return;
    if (!event.shiftKey) {
      const anchorUs = timelineTimeAtX(x, view, surfaceWidth);
      zoomAt(direction > 0 ? TIMELINE_ZOOM_FACTOR : 1 / TIMELINE_ZOOM_FACTOR, anchorUs);
      return;
    }
    stopAutoFollow();
    const deltaUs = direction / 500 * (view.endUs - view.startUs);
    setTimelineView(panTimelineView(view, deltaUs, navigationBounds));
  };

  return {
    finishPointer,
    clearHover,
    handlePointerDown,
    handlePointerMove,
    handleWheel,
    hovered: hovered && visibleObjects.includes(hovered) ? hovered : undefined,
    loopBounds,
    snappedLoopTime,
  };
}
