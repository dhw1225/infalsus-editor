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
  normalizeTimelineView,
  panTimelineView,
  rationalToNumber,
  selectWaveformLevel,
  timelineContentBounds,
  timelineObjectLabel,
  timelineObjects,
  timelineSecondTicks,
  timelineSkySegmentBoundsAt,
  timelineTimeAtX,
  timelineXAtTime,
  zoomTimelineView,
  TimingMap,
  TIMELINE_MIN_TIME_US,
  type ChartV1,
  type LoopRange,
  type TimelineObject,
  type TimelineView,
} from "../core";
import type { WaveformData } from "../audio/waveform";
import { useEditorStore } from "../store/editorStore";

const TIMELINE_ZOOM_FACTOR = 1.25;
const RULER_HEIGHT = 14;
const WAVEFORM_HEIGHT = 26;
const MARKER_HEIGHT = 69;
const SURFACE_HEIGHT = RULER_HEIGHT + WAVEFORM_HEIGHT + MARKER_HEIGHT;
const MARKER_TOP = RULER_HEIGHT + WAVEFORM_HEIGHT;
const EVENT_STRIP_HEIGHT = 9;
const GROUND_TOP = MARKER_TOP + EVENT_STRIP_HEIGHT;
const GROUND_LANE_HEIGHT = (MARKER_HEIGHT - EVENT_STRIP_HEIGHT) / 6;

const COLORS = {
  background: "#090d16",
  ruler: "#101622",
  waveform: "#265e6c",
  waveformPeak: "#57a9b8",
  minorTick: "rgba(91, 122, 148, .24)",
  majorTick: "rgba(130, 175, 198, .48)",
  beat: "rgba(109, 163, 185, .38)",
  measure: "rgba(196, 234, 255, .72)",
  beatZero: "#b58aff",
  ground: "#56c7ee",
  sky: "#b58aff",
  tempo: "#ff668e",
  scroll: "#ffa55e",
  lane: "#84e0ff",
  selected: "#ffffff",
} as const;

interface TimelineScrubberProps {
  chart: ChartV1;
  waveform: WaveformData;
  currentTimeUs: number;
  durationUs: number;
  playing: boolean;
  onScrubStart: () => void;
  onSeek: (timeUs: number) => void;
}

type PointerGesture =
  | { kind: "scrub" }
  | { kind: "pan"; startX: number; view: TimelineView }
  | { kind: "loop-create"; anchorUs: number }
  | { kind: "loop-move"; startX: number; range: LoopRange }
  | { kind: "loop-start"; range: LoopRange }
  | { kind: "loop-end"; range: LoopRange };

export function clampTimelineTimeUs(currentTimeUs: number, durationUs: number): number {
  if (!Number.isFinite(durationUs) || durationUs <= 0) return 0;
  if (!Number.isFinite(currentTimeUs)) return 0;
  return Math.min(durationUs, Math.max(0, currentTimeUs));
}

function formatTimelineClock(timeUs: number): string {
  const sign = timeUs < 0 ? "−" : "";
  const totalMs = Math.abs(Math.round(timeUs / 1_000));
  const minutes = Math.floor(totalMs / 60_000);
  const seconds = Math.floor(totalMs % 60_000 / 1_000);
  const milliseconds = totalMs % 1_000;
  return minutes > 0
    ? `${sign}${minutes}:${String(seconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`
    : `${sign}${seconds}.${String(milliseconds).padStart(3, "0")}s`;
}

function objectColor(kind: TimelineObject["kind"]): string {
  if (kind === "tempo") return COLORS.tempo;
  if (kind === "scroll-speed") return COLORS.scroll;
  if (kind === "lane-visibility") return COLORS.lane;
  if (kind === "tap" || kind === "hold") return COLORS.ground;
  return COLORS.sky;
}

function isGroundObject(object: TimelineObject): boolean {
  return object.kind === "tap" || object.kind === "hold" || object.kind === "lane-visibility";
}

function isSkyObject(object: TimelineObject): boolean {
  return object.kind === "flick" || object.kind === "sky-area";
}

function skyBandBounds(centerValue: number, widthValue: number): { top: number; bottom: number } {
  const center = Math.max(0, Math.min(1, centerValue));
  const halfWidth = Math.max(0.025, Math.min(0.5, widthValue / 2));
  return {
    top: GROUND_TOP + Math.max(0, center - halfWidth) * GROUND_LANE_HEIGHT * 6 + 0.5,
    bottom: GROUND_TOP + Math.min(1, center + halfWidth) * GROUND_LANE_HEIGHT * 6 - 0.5,
  };
}

function skyCoordinateY(value: number): number {
  return GROUND_TOP + Math.max(0, Math.min(1, value)) * GROUND_LANE_HEIGHT * 6;
}

function objectBandBounds(object: TimelineObject): { top: number; bottom: number } {
  if (object.kind === "tempo" || object.kind === "scroll-speed") {
    return { top: MARKER_TOP + 1, bottom: MARKER_TOP + EVENT_STRIP_HEIGHT - 1 };
  }
  if (isSkyObject(object)) {
    return skyBandBounds(object.skyCenter ?? 0.5, object.skyWidth ?? 0.1);
  }
  const laneStart = Math.max(0, Math.min(5, Math.round(object.laneStart ?? 0)));
  const laneEnd = Math.max(laneStart + 1, Math.min(6, laneStart + Math.round(object.laneSpan ?? 1)));
  return {
    top: GROUND_TOP + laneStart * GROUND_LANE_HEIGHT + 0.5,
    bottom: GROUND_TOP + laneEnd * GROUND_LANE_HEIGHT - 0.5,
  };
}

function drawDiamond(context: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  context.beginPath();
  context.moveTo(x, y - radius);
  context.lineTo(x + radius, y);
  context.lineTo(x, y + radius);
  context.lineTo(x - radius, y);
  context.closePath();
  context.fill();
}

export function TimelineScrubber({
  chart,
  waveform,
  currentTimeUs,
  durationUs,
  playing,
  onScrubStart,
  onSeek,
}: TimelineScrubberProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<PointerGesture | undefined>(undefined);
  const spacePressedRef = useRef(false);
  const autoFollowingRef = useRef(false);
  const waveformIdentityRef = useRef(waveform);
  const [surfaceWidth, setSurfaceWidth] = useState(1);
  const [hovered, setHovered] = useState<TimelineObject>();
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const snapSubdivision = useEditorStore((state) => state.snapSubdivision);
  const timelineView = useEditorStore((state) => state.timelineView);
  const timelineCollapsed = useEditorStore((state) => state.timelineCollapsed);
  const loopRange = useEditorStore((state) => state.loopRange);
  const loopEnabled = useEditorStore((state) => state.loopEnabled);
  const setTimelineView = useEditorStore((state) => state.setTimelineView);
  const setTimelineCollapsed = useEditorStore((state) => state.setTimelineCollapsed);
  const setLoopRange = useEditorStore((state) => state.setLoopRange);
  const setLoopEnabled = useEditorStore((state) => state.setLoopEnabled);
  const alignBeatZeroToCurrentTime = useEditorStore((state) => state.alignBeatZeroToCurrentTime);
  const navigateTimelineObject = useEditorStore((state) => state.navigateTimelineObject);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const objects = useMemo(() => timelineObjects(chart), [chart]);
  const contentBounds = useMemo(
    () => timelineContentBounds(chart, durationUs),
    [chart, durationUs],
  );
  const navigationBounds = useMemo(() => ({
    startUs: TIMELINE_MIN_TIME_US,
    endUs: contentBounds.endUs,
  }), [contentBounds.endUs]);
  const view = useMemo(
    () => normalizeTimelineView(timelineView ?? contentBounds, navigationBounds),
    [contentBounds, navigationBounds, timelineView],
  );
  const visibleObjects = useMemo(
    () => objects.filter((object) => object.endUs >= view.startUs && object.startUs <= view.endUs),
    [objects, view.endUs, view.startUs],
  );
  const detailedMarkers = visibleObjects.length <= Math.max(64, Math.floor(surfaceWidth / 7))
    && (view.endUs - view.startUs) / Math.max(1, surfaceWidth) <= 100_000;

  useEffect(() => {
    if (!timelineView) setTimelineView(contentBounds);
  }, [contentBounds, setTimelineView, timelineView]);

  useEffect(() => {
    if (waveformIdentityRef.current === waveform) return;
    waveformIdentityRef.current = waveform;
    autoFollowingRef.current = false;
    setTimelineView(contentBounds);
  }, [contentBounds, setTimelineView, waveform]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const observer = new ResizeObserver(() => setSurfaceWidth(Math.max(1, surface.clientWidth)));
    observer.observe(surface);
    setSurfaceWidth(Math.max(1, surface.clientWidth));
    return () => observer.disconnect();
  }, [timelineCollapsed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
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

  useEffect(() => {
    if (!playing) {
      autoFollowingRef.current = false;
      return;
    }
    const span = view.endUs - view.startUs;
    const ratio = (currentTimeUs - view.startUs) / Math.max(1, span);
    if (ratio >= 0.8 || ratio < 0) autoFollowingRef.current = true;
    if (!autoFollowingRef.current) return;
    setTimelineView(normalizeTimelineView({
      startUs: currentTimeUs - span * 0.7,
      endUs: currentTimeUs + span * 0.3,
    }, navigationBounds));
  }, [currentTimeUs, navigationBounds, playing, setTimelineView, view.endUs, view.startUs]);

  useEffect(() => {
    if (timelineCollapsed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(surfaceWidth * ratio));
    canvas.height = Math.round(SURFACE_HEIGHT * ratio);
    canvas.style.width = `${surfaceWidth}px`;
    canvas.style.height = `${SURFACE_HEIGHT}px`;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, surfaceWidth, SURFACE_HEIGHT);
    context.fillStyle = COLORS.background;
    context.fillRect(0, 0, surfaceWidth, SURFACE_HEIGHT);
    context.fillStyle = COLORS.ruler;
    context.fillRect(0, 0, surfaceWidth, RULER_HEIGHT);

    context.font = '9px "Segoe UI Variable", "Microsoft YaHei UI", sans-serif';
    context.textBaseline = "top";
    for (const tick of timelineSecondTicks(view, surfaceWidth)) {
      const x = timelineXAtTime(tick.timeUs, view, surfaceWidth);
      context.strokeStyle = tick.major ? COLORS.majorTick : COLORS.minorTick;
      context.lineWidth = tick.major ? 1 : 0.7;
      context.beginPath();
      context.moveTo(Math.round(x) + 0.5, tick.major ? 0 : RULER_HEIGHT - 5);
      context.lineTo(Math.round(x) + 0.5, SURFACE_HEIGHT);
      context.stroke();
      if (tick.major) {
        context.fillStyle = "#8191aa";
        context.fillText(formatTimelineClock(tick.timeUs), x + 3, 2);
      }
    }

    const midpointUs = Math.round((view.startUs + view.endUs) / 2);
    const beatUs = Math.max(1, timing.timeAtBeat(timing.beatAt(midpointUs) + 1) - midpointUs);
    const beatPixels = beatUs / Math.max(1, view.endUs - view.startUs) * surfaceWidth;
    const gridSubdivision = beatPixels / Math.max(1, snapSubdivision) >= 9 ? snapSubdivision : 1;
    for (const gridLine of timing.gridLines(view.startUs, view.endUs, gridSubdivision)) {
      if (!gridLine.major && beatPixels < 12) continue;
      const x = timelineXAtTime(gridLine.timeUs, view, surfaceWidth);
      context.strokeStyle = gridLine.major ? COLORS.measure : COLORS.beat;
      context.lineWidth = gridLine.major ? 1.2 : 0.8;
      context.beginPath();
      context.moveTo(Math.round(x) + 0.5, RULER_HEIGHT);
      context.lineTo(Math.round(x) + 0.5, SURFACE_HEIGHT);
      context.stroke();
      if (gridLine.major && beatPixels >= 18) {
        const barBeats = rationalToNumber(timing.barBeatsAt(gridLine.timeUs));
        const measure = Math.floor(gridLine.beat / Math.max(0.000_001, barBeats)) + 1;
        context.fillStyle = "#c4eaff";
        context.fillText(`M${measure}`, x + 3, RULER_HEIGHT + 1);
      }
    }
    const beatZeroX = timelineXAtTime(chart.baseTiming.offsetUs, view, surfaceWidth);
    if (beatZeroX >= 0 && beatZeroX <= surfaceWidth) {
      context.strokeStyle = COLORS.beatZero;
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(beatZeroX + 0.5, 0);
      context.lineTo(beatZeroX + 0.5, SURFACE_HEIGHT);
      context.stroke();
      context.fillStyle = COLORS.beatZero;
      context.fillText("第 1 拍", beatZeroX + 4, RULER_HEIGHT + 12);
    }

    const waveformTop = RULER_HEIGHT;
    const waveformCenter = waveformTop + WAVEFORM_HEIGHT / 2;
    const level = selectWaveformLevel(waveform.levels, waveform.sampleRate, view, surfaceWidth);
    if (level) {
      const firstIndex = Math.max(0, Math.floor(view.startUs / 1_000_000 * waveform.sampleRate / level.blockFrames));
      const lastIndex = Math.min(
        level.peaks.length - 1,
        Math.ceil(view.endUs / 1_000_000 * waveform.sampleRate / level.blockFrames),
      );
      context.beginPath();
      context.moveTo(timelineXAtTime(view.startUs, view, surfaceWidth), waveformCenter);
      for (let index = firstIndex; index <= lastIndex; index += 1) {
        const timeUs = index * level.blockFrames / waveform.sampleRate * 1_000_000;
        const x = timelineXAtTime(timeUs, view, surfaceWidth);
        const peak = Math.min(1, level.peaks[index] ?? 0);
        context.lineTo(x, waveformCenter - peak * (WAVEFORM_HEIGHT / 2 - 2));
      }
      for (let index = lastIndex; index >= firstIndex; index -= 1) {
        const timeUs = index * level.blockFrames / waveform.sampleRate * 1_000_000;
        const x = timelineXAtTime(timeUs, view, surfaceWidth);
        const peak = Math.min(1, level.peaks[index] ?? 0);
        context.lineTo(x, waveformCenter + peak * (WAVEFORM_HEIGHT / 2 - 2));
      }
      context.closePath();
      const gradient = context.createLinearGradient(0, waveformTop, 0, waveformTop + WAVEFORM_HEIGHT);
      gradient.addColorStop(0, COLORS.waveformPeak);
      gradient.addColorStop(0.5, COLORS.waveform);
      gradient.addColorStop(1, COLORS.waveformPeak);
      context.fillStyle = gradient;
      context.globalAlpha = 0.82;
      context.fill();
      context.globalAlpha = 1;
    }

    context.fillStyle = "rgba(4, 7, 13, .42)";
    context.fillRect(0, MARKER_TOP, surfaceWidth, MARKER_HEIGHT);
    context.strokeStyle = "rgba(121, 143, 171, .22)";
    context.lineWidth = 0.6;
    context.beginPath();
    context.moveTo(0, MARKER_TOP + EVENT_STRIP_HEIGHT + 0.5);
    context.lineTo(surfaceWidth, MARKER_TOP + EVENT_STRIP_HEIGHT + 0.5);
    for (let lane = 0; lane < 6; lane += 1) {
      const laneTop = GROUND_TOP + lane * GROUND_LANE_HEIGHT;
      if (lane % 2 === 0) {
        context.fillStyle = "rgba(86, 199, 238, .035)";
        context.fillRect(0, laneTop, surfaceWidth, GROUND_LANE_HEIGHT);
      }
      context.moveTo(0, laneTop + GROUND_LANE_HEIGHT + 0.5);
      context.lineTo(surfaceWidth, laneTop + GROUND_LANE_HEIGHT + 0.5);
    }
    context.stroke();
    context.font = '6px "Segoe UI Variable", "Microsoft YaHei UI", sans-serif';
    context.textBaseline = "middle";
    context.fillStyle = "rgba(151, 174, 205, .48)";
    context.fillText("E", 2, MARKER_TOP + EVENT_STRIP_HEIGHT / 2);
    context.fillStyle = "rgba(86, 199, 238, .48)";
    for (let lane = 0; lane < 6; lane += 1) {
      context.fillText(String(lane), 2, GROUND_TOP + (lane + 0.5) * GROUND_LANE_HEIGHT);
    }
    context.textBaseline = "top";
    context.font = '9px "Segoe UI Variable", "Microsoft YaHei UI", sans-serif';

    const selected = new Set(selectedIds);
    if (!detailedMarkers) {
      const binCount = Math.max(1, Math.floor(surfaceWidth));
      const eventBins = new Uint16Array(binCount);
      const skyBins = Array.from({ length: 6 }, () => new Uint16Array(binCount));
      const groundBins = Array.from({ length: 6 }, () => new Uint16Array(binCount));
      for (const object of visibleObjects) {
        const x = Math.max(0, Math.min(binCount - 1, Math.floor(timelineXAtTime(object.startUs, view, surfaceWidth))));
        if (object.kind === "tempo" || object.kind === "scroll-speed") eventBins[x] += 1;
        if (isSkyObject(object)) {
          const vertical = objectBandBounds(object);
          const laneStart = Math.max(0, Math.min(5, Math.floor((vertical.top - GROUND_TOP) / GROUND_LANE_HEIGHT)));
          const laneEnd = Math.max(laneStart + 1, Math.min(6, Math.ceil((vertical.bottom - GROUND_TOP) / GROUND_LANE_HEIGHT)));
          for (let lane = laneStart; lane < laneEnd; lane += 1) skyBins[lane][x] += 1;
        }
        if (isGroundObject(object)) {
          const laneStart = Math.max(0, Math.min(5, Math.round(object.laneStart ?? 0)));
          const laneEnd = Math.max(laneStart + 1, Math.min(6, laneStart + Math.round(object.laneSpan ?? 1)));
          for (let lane = laneStart; lane < laneEnd; lane += 1) groundBins[lane][x] += 1;
        }
      }
      let maximum = 1;
      for (let x = 0; x < binCount; x += 1) {
        maximum = Math.max(maximum, eventBins[x]);
        for (let lane = 0; lane < 6; lane += 1) {
          maximum = Math.max(maximum, groundBins[lane][x], skyBins[lane][x]);
        }
      }
      for (let x = 0; x < binCount; x += 1) {
        if (eventBins[x] > 0) {
          context.fillStyle = COLORS.scroll;
          context.globalAlpha = 0.24 + eventBins[x] / maximum * 0.5;
          context.fillRect(x, MARKER_TOP + 1, 1, EVENT_STRIP_HEIGHT - 2);
        }
        for (let lane = 0; lane < 6; lane += 1) {
          if (groundBins[lane][x] === 0) continue;
          context.fillStyle = COLORS.ground;
          context.globalAlpha = 0.24 + groundBins[lane][x] / maximum * 0.58;
          context.fillRect(
            x,
            GROUND_TOP + lane * GROUND_LANE_HEIGHT + 0.5,
            1,
            Math.max(1, GROUND_LANE_HEIGHT - 1),
          );
        }
        for (let lane = 0; lane < 6; lane += 1) {
          if (skyBins[lane][x] === 0) continue;
          context.fillStyle = COLORS.sky;
          context.globalAlpha = 0.1 + skyBins[lane][x] / maximum * 0.28;
          context.fillRect(
            x,
            GROUND_TOP + lane * GROUND_LANE_HEIGHT + 0.5,
            1,
            Math.max(1, GROUND_LANE_HEIGHT - 1),
          );
        }
      }
      context.globalAlpha = 1;
      context.fillStyle = COLORS.selected;
      for (const object of visibleObjects) {
        if (!selected.has(object.id)) continue;
        const x = timelineXAtTime(object.startUs, view, surfaceWidth);
        const vertical = objectBandBounds(object);
        context.fillRect(Math.round(x) - 1, vertical.top, 2, Math.max(2, vertical.bottom - vertical.top));
      }
    } else {
      const drawingOrder = [
        ...visibleObjects.filter((object) => !isSkyObject(object)),
        ...visibleObjects.filter(isSkyObject),
      ];
      for (const object of drawingOrder) {
        const startX = timelineXAtTime(object.startUs, view, surfaceWidth);
        const endX = timelineXAtTime(object.endUs, view, surfaceWidth);
        const vertical = objectBandBounds(object);
        const objectHeight = Math.max(2, vertical.bottom - vertical.top);
        const skyObject = isSkyObject(object);
        context.fillStyle = objectColor(object.kind);
        context.strokeStyle = selected.has(object.id) ? COLORS.selected : objectColor(object.kind);
        context.lineWidth = selected.has(object.id) ? 1.5 : 1;
        context.globalAlpha = skyObject ? 0.3 : 0.82;
        if (object.kind === "hold") {
          context.globalAlpha = selected.has(object.id) ? 0.58 : 0.44;
          context.fillRect(startX, vertical.top, Math.max(2, endX - startX), objectHeight);
          context.globalAlpha = selected.has(object.id) ? 1 : 0.72;
          context.strokeRect(startX, vertical.top, Math.max(2, endX - startX), objectHeight);
        } else if (object.kind === "sky-area") {
          const segments = object.skySegments ?? [];
          if (segments.length === 0) {
            context.fillRect(startX, vertical.top, Math.max(2, endX - startX), objectHeight);
            context.globalAlpha = selected.has(object.id) ? 1 : 0.55;
            context.strokeRect(startX, vertical.top, Math.max(2, endX - startX), objectHeight);
          } else {
            for (const segment of segments) {
              const segmentStartX = timelineXAtTime(segment.startUs, view, surfaceWidth);
              const segmentEndX = timelineXAtTime(segment.endUs, view, surfaceWidth);
              const sampleCount = Math.max(
                4,
                Math.min(32, Math.ceil(Math.abs(segmentEndX - segmentStartX) / 10)),
              );
              const leftPoints: Array<{ x: number; y: number }> = [];
              const rightPoints: Array<{ x: number; y: number }> = [];
              for (let sample = 0; sample <= sampleCount; sample += 1) {
                const progress = sample / sampleCount;
                const timeUs = segment.startUs + (segment.endUs - segment.startUs) * progress;
                const bounds = timelineSkySegmentBoundsAt(segment, progress);
                const x = timelineXAtTime(timeUs, view, surfaceWidth);
                leftPoints.push({ x, y: skyCoordinateY(bounds.left) + 0.5 });
                rightPoints.push({ x, y: skyCoordinateY(bounds.right) - 0.5 });
              }
              context.beginPath();
              context.moveTo(leftPoints[0].x, leftPoints[0].y);
              for (const point of leftPoints.slice(1)) context.lineTo(point.x, point.y);
              for (const point of rightPoints.slice().reverse()) context.lineTo(point.x, point.y);
              context.closePath();
              context.globalAlpha = 0.3;
              context.fill();
              context.globalAlpha = selected.has(object.id) ? 1 : 0.55;
              context.stroke();
            }
          }
        } else if (object.kind === "flick") {
          const radius = Math.max(4, Math.min(7, objectHeight / 2 + (selected.has(object.id) ? 1 : 0)));
          drawDiamond(context, startX, (vertical.top + vertical.bottom) / 2, radius);
          context.globalAlpha = selected.has(object.id) ? 1 : 0.68;
          context.stroke();
        } else if (object.kind === "tap") {
          context.fillRect(startX - 1, vertical.top, 3, objectHeight);
          context.globalAlpha = 1;
          if (selected.has(object.id)) context.strokeRect(startX - 1.5, vertical.top, 4, objectHeight);
        } else {
          context.fillRect(startX - 1, vertical.top, 3, objectHeight);
          context.globalAlpha = 1;
          if (selected.has(object.id)) context.strokeRect(startX - 1.5, vertical.top, 4, objectHeight);
        }
        context.globalAlpha = 1;
      }
    }

    if (loopRange) {
      const startX = timelineXAtTime(loopRange.startUs, view, surfaceWidth);
      const endX = timelineXAtTime(loopRange.endUs, view, surfaceWidth);
      context.fillStyle = loopEnabled ? "rgba(178, 115, 255, .28)" : "rgba(126, 103, 164, .17)";
      context.fillRect(startX, 0, endX - startX, RULER_HEIGHT);
      context.strokeStyle = loopEnabled ? COLORS.beatZero : "#75688c";
      context.lineWidth = 1.4;
      context.strokeRect(startX + 0.5, 0.5, Math.max(1, endX - startX - 1), RULER_HEIGHT - 1);
    }
  }, [
    chart,
    detailedMarkers,
    loopEnabled,
    loopRange,
    selectedIds,
    snapSubdivision,
    surfaceWidth,
    timelineCollapsed,
    timing,
    view,
    visibleObjects,
    waveform,
  ]);

  const centerOn = useCallback((timeUs: number) => {
    const span = view.endUs - view.startUs;
    autoFollowingRef.current = false;
    setTimelineView(normalizeTimelineView({
      startUs: timeUs - span / 2,
      endUs: timeUs + span / 2,
    }, navigationBounds));
  }, [navigationBounds, setTimelineView, view.endUs, view.startUs]);

  const zoomAt = useCallback((factor: number, anchorUs = currentTimeUs) => {
    autoFollowingRef.current = false;
    setTimelineView(zoomTimelineView(view, anchorUs, factor, navigationBounds));
  }, [currentTimeUs, navigationBounds, setTimelineView, view]);

  const markerAt = useCallback((x: number, y: number): TimelineObject | undefined => {
    if (!detailedMarkers) return undefined;
    let best: { object: TimelineObject; distance: number } | undefined;
    for (const object of visibleObjects) {
      const vertical = objectBandBounds(object);
      if (y < vertical.top - 2 || y > vertical.bottom + 2) continue;
      const startX = timelineXAtTime(object.startUs, view, surfaceWidth);
      const endX = timelineXAtTime(object.endUs, view, surfaceWidth);
      const insideSpan = object.endUs > object.startUs && x >= startX - 3 && x <= endX + 3;
      const distance = insideSpan ? 0 : Math.abs(x - startX);
      const replacesEqualGround = best && distance === best.distance
        && isSkyObject(object) && !isSkyObject(best.object);
      if (distance <= 7 && (!best || distance < best.distance || replacesEqualGround)) {
        best = { object, distance };
      }
    }
    return best?.object;
  }, [detailedMarkers, surfaceWidth, view, visibleObjects]);

  const snappedLoopTime = useCallback((timeUs: number, bypassSnap: boolean) => (
    snapEnabled && !bypassSnap
      ? timing.snapTimeUs(timeUs, snapSubdivision)
      : Math.round(timeUs)
  ), [snapEnabled, snapSubdivision, timing]);

  const loopBounds = useMemo(() => durationUs > 0
    ? { startUs: 0, endUs: durationUs }
    : navigationBounds, [durationUs, navigationBounds]);

  const pointerCoordinates = (event: ReactPointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const { x, y } = pointerCoordinates(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.button === 1 || spacePressedRef.current) {
      gestureRef.current = { kind: "pan", startX: x, view };
      autoFollowingRef.current = false;
      return;
    }
    if (event.button !== 0) return;
    const rawTimeUs = timelineTimeAtX(x, view, surfaceWidth);
    if (y < RULER_HEIGHT) {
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
    const object = y >= MARKER_TOP ? markerAt(x, y) : undefined;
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
      setHovered(y >= MARKER_TOP ? markerAt(x, y) : undefined);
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
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    if (event.ctrlKey) {
      const anchorUs = timelineTimeAtX(x, view, surfaceWidth);
      zoomAt(event.deltaY > 0 ? TIMELINE_ZOOM_FACTOR : 1 / TIMELINE_ZOOM_FACTOR, anchorUs);
      return;
    }
    autoFollowingRef.current = false;
    const direction = event.deltaY !== 0 ? event.deltaY : event.deltaX;
    const deltaUs = direction / 500 * (view.endUs - view.startUs);
    setTimelineView(panTimelineView(view, deltaUs, navigationBounds));
  };

  const navigate = (direction: -1 | 1) => {
    onScrubStart();
    const object = navigateTimelineObject(direction);
    if (!object) return;
    onSeek(object.startUs);
    centerOn(object.startUs);
  };

  const toggleLoop = () => {
    if (loopRange) {
      setLoopEnabled(!loopEnabled);
      return;
    }
    const startUs = snappedLoopTime(currentTimeUs, false);
    const duration = timing.durationUsForBeats(startUs, rationalToNumber(timing.barBeatsAt(startUs)));
    const range = normalizeLoopRange({ startUs, endUs: startUs + duration }, loopBounds);
    if (!range) {
      setStatusMessage("当前时间无法创建有效的循环范围");
      return;
    }
    setLoopRange(range);
    setLoopEnabled(true);
  };

  const playheadX = timelineXAtTime(currentTimeUs, view, surfaceWidth);
  const selectedLevel = selectWaveformLevel(waveform.levels, waveform.sampleRate, view, surfaceWidth);

  return (
    <section
      className={`timeline-workspace ${timelineCollapsed ? "collapsed" : "expanded"}`}
      data-testid="timeline-scrubber"
      data-collapsed={timelineCollapsed}
      data-view-start-us={view.startUs}
      data-view-end-us={view.endUs}
      data-beat-zero-us={chart.baseTiming.offsetUs}
      data-waveform-levels={waveform.levels.length}
      data-waveform-points={selectedLevel?.peaks.length ?? 0}
      data-marker-mode={detailedMarkers ? "detail" : "density"}
      data-skyarea-objects={objects.filter((object) => object.kind === "sky-area").length}
      data-skyarea-segments={objects.reduce((count, object) => count + (object.skySegments?.length ?? 0), 0)}
      data-ground-preview-rows="6"
      data-loop-enabled={loopEnabled}
      data-selected-ids={selectedIds.join(",")}
    >
      <div className="timeline-controls">
        <button type="button" className="timeline-collapse" aria-label={timelineCollapsed ? "展开时间轴" : "折叠时间轴"} title={timelineCollapsed ? "展开时间轴" : "折叠时间轴"} onClick={() => setTimelineCollapsed(!timelineCollapsed)}>{timelineCollapsed ? "⌄" : "⌃"}</button>
        <button type="button" aria-label="上一个对象" title="上一个对象" onClick={() => navigate(-1)}>‹</button>
        <button type="button" aria-label="下一个对象" title="下一个对象" onClick={() => navigate(1)}>›</button>
        <span className={`timeline-clock ${playing ? "playing" : ""}`}>{playing ? "▶" : "◆"} {formatTimelineClock(currentTimeUs)}</span>
        <button type="button" aria-label="当前时间居中" title="当前时间居中" onClick={() => centerOn(currentTimeUs)}>◎<span>居中</span></button>
        <button type="button" aria-label="适应完整时间轴" title="适应完整时间轴" onClick={() => { autoFollowingRef.current = false; setTimelineView(contentBounds); }}>↔<span>适应</span></button>
        <button type="button" aria-label="放大时间轴" title="放大时间轴" onClick={() => zoomAt(1 / TIMELINE_ZOOM_FACTOR)}>＋</button>
        <button type="button" aria-label="缩小时间轴" title="缩小时间轴" onClick={() => zoomAt(TIMELINE_ZOOM_FACTOR)}>−</button>
        <span className="timeline-control-separator" />
        <button type="button" className="timeline-beat-zero" aria-label="将当前时间设为第 1 拍" title="将当前时间设为第 1 拍（可撤销）" disabled={playing} onClick={() => {
          if (alignBeatZeroToCurrentTime()) setStatusMessage("已将当前时间设为第 1 拍");
        }}>Ⅰ<span>设为第 1 拍</span></button>
        <button type="button" className={`timeline-loop-toggle ${loopEnabled ? "active" : ""}`} aria-pressed={loopEnabled} aria-label="循环播放" title="循环播放" onClick={toggleLoop}>⟲<span>循环</span></button>
        {loopRange && <button type="button" className="timeline-loop-clear" aria-label="清除循环范围" title="清除循环范围" onClick={() => setLoopRange(undefined)}>×</button>}
      </div>
      {!timelineCollapsed && (
        <div
          ref={surfaceRef}
          className="timeline-surface"
          role="application"
          aria-label="音频波形与谱面时间轴"
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          onWheel={handleWheel}
          onContextMenu={(event) => event.preventDefault()}
        >
          <canvas ref={canvasRef} aria-hidden="true" />
          {waveform.levels.length === 0 && <div className="timeline-no-audio">导入音频后显示波形；谱面时间轴仍可使用</div>}
          {playheadX >= 0 && playheadX <= surfaceWidth && (
            <div className={`timeline-playhead ${playing ? "playing" : "paused"}`} style={{ left: playheadX }} aria-hidden="true"><span /></div>
          )}
          {hovered && (
            <div className="timeline-tooltip" style={{ left: Math.max(6, Math.min(surfaceWidth - 130, timelineXAtTime(hovered.startUs, view, surfaceWidth) + 7)) }}>
              {timelineObjectLabel(hovered.kind)} · {formatTimelineClock(hovered.startUs)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
