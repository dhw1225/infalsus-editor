import {
  rationalToNumber,
  skyAreaRenderEndUs,
  selectWaveformLevel,
  timelineSecondTicks,
  timelineSkySegmentBoundsAt,
  timelineXAtTime,
  type ChartV1,
  type ControlEventFocus,
  type LoopRange,
  type TimelineObject,
  type TimelineView,
  type TimingMap,
} from "../../core";
import type { WaveformData } from "../../audio/waveform";
import {
  drawTimelineMarkerPath,
  EVENT_STRIP_HEIGHT,
  formatTimelineClock,
  GROUND_LANE_HEIGHT,
  GROUND_TOP,
  isGroundTimelineObject,
  isSkyTimelineObject,
  MARKER_HEIGHT,
  MARKER_TOP,
  RULER_HEIGHT,
  skyCoordinateY,
  SURFACE_HEIGHT,
  TIMELINE_COLORS,
  timelineFlickColor,
  timelineFlickMarkerShape,
  timelineObjectBandBounds,
  timelineObjectColor,
  WAVEFORM_HEIGHT,
} from "./timelineGeometry";

export interface TimelineCanvasModel {
  chart: ChartV1;
  waveform: WaveformData;
  timing: TimingMap;
  view: TimelineView;
  surfaceWidth: number;
  devicePixelRatio: number;
  visibleObjects: readonly TimelineObject[];
  selectedIds: readonly string[];
  snapSubdivision: number;
  detailedMarkers: boolean;
  loopRange?: LoopRange;
  loopEnabled: boolean;
  waveformGain: number;
  transientTimesUs: ArrayLike<number>;
  activeTransientUs?: number;
  controlEventFocus: ControlEventFocus;
}

export function renderTimelineCanvas(canvas: HTMLCanvasElement, model: TimelineCanvasModel): void {
  const {
    chart,
    activeTransientUs,
    controlEventFocus,
    detailedMarkers,
    devicePixelRatio,
    loopEnabled,
    loopRange,
    selectedIds,
    snapSubdivision,
    surfaceWidth,
    timing,
    view,
    visibleObjects,
    waveform,
    waveformGain,
    transientTimesUs,
  } = model;
  const ratio = Math.max(1, devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(surfaceWidth * ratio));
  canvas.height = Math.round(SURFACE_HEIGHT * ratio);
  canvas.style.width = `${surfaceWidth}px`;
  canvas.style.height = `${SURFACE_HEIGHT}px`;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, surfaceWidth, SURFACE_HEIGHT);
  context.fillStyle = TIMELINE_COLORS.background;
  context.fillRect(0, 0, surfaceWidth, SURFACE_HEIGHT);
  context.fillStyle = TIMELINE_COLORS.ruler;
  context.fillRect(0, 0, surfaceWidth, RULER_HEIGHT);

  context.font = '9px "Segoe UI Variable", "Microsoft YaHei UI", sans-serif';
  context.textBaseline = "top";
  for (const tick of timelineSecondTicks(view, surfaceWidth)) {
    const x = timelineXAtTime(tick.timeUs, view, surfaceWidth);
    context.strokeStyle = tick.major ? TIMELINE_COLORS.majorTick : TIMELINE_COLORS.minorTick;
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
    context.strokeStyle = gridLine.major ? TIMELINE_COLORS.measure : TIMELINE_COLORS.beat;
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
    context.strokeStyle = TIMELINE_COLORS.beatZero;
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(beatZeroX + 0.5, 0);
    context.lineTo(beatZeroX + 0.5, SURFACE_HEIGHT);
    context.stroke();
    context.fillStyle = TIMELINE_COLORS.beatZero;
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
      const peak = Math.min(1, (level.peaks[index] ?? 0) * waveformGain);
      context.lineTo(x, waveformCenter - peak * (WAVEFORM_HEIGHT / 2 - 2));
    }
    for (let index = lastIndex; index >= firstIndex; index -= 1) {
      const timeUs = index * level.blockFrames / waveform.sampleRate * 1_000_000;
      const x = timelineXAtTime(timeUs, view, surfaceWidth);
      const peak = Math.min(1, (level.peaks[index] ?? 0) * waveformGain);
      context.lineTo(x, waveformCenter + peak * (WAVEFORM_HEIGHT / 2 - 2));
    }
    context.closePath();
    const gradient = context.createLinearGradient(0, waveformTop, 0, waveformTop + WAVEFORM_HEIGHT);
    gradient.addColorStop(0, TIMELINE_COLORS.waveformPeak);
    gradient.addColorStop(0.5, TIMELINE_COLORS.waveform);
    gradient.addColorStop(1, TIMELINE_COLORS.waveformPeak);
    context.fillStyle = gradient;
    context.globalAlpha = 0.82;
    context.fill();
    context.globalAlpha = 1;
  }

  context.beginPath();
  context.strokeStyle = "rgba(255, 199, 107, .48)";
  context.lineWidth = 0.7;
  for (let index = 0; index < transientTimesUs.length; index += 1) {
    const timeUs = transientTimesUs[index] ?? 0;
    if (timeUs < view.startUs || timeUs > view.endUs || timeUs === activeTransientUs) continue;
    const x = Math.round(timelineXAtTime(timeUs, view, surfaceWidth)) + 0.5;
    context.moveTo(x, waveformTop + 1);
    context.lineTo(x, waveformTop + WAVEFORM_HEIGHT - 1);
  }
  context.stroke();
  if (activeTransientUs !== undefined && activeTransientUs >= view.startUs && activeTransientUs <= view.endUs) {
    const x = Math.round(timelineXAtTime(activeTransientUs, view, surfaceWidth)) + 0.5;
    context.strokeStyle = "#ffd17a";
    context.lineWidth = 1.6;
    context.beginPath();
    context.moveTo(x, waveformTop);
    context.lineTo(x, waveformTop + WAVEFORM_HEIGHT);
    context.stroke();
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
    drawDensityMarkers(context, visibleObjects, selected, view, surfaceWidth, controlEventFocus);
  } else {
    drawDetailedMarkers(context, visibleObjects, selected, view, surfaceWidth, controlEventFocus, timing);
  }

  if (loopRange) {
    const startX = timelineXAtTime(loopRange.startUs, view, surfaceWidth);
    const endX = timelineXAtTime(loopRange.endUs, view, surfaceWidth);
    context.fillStyle = loopEnabled ? "rgba(178, 115, 255, .28)" : "rgba(126, 103, 164, .17)";
    context.fillRect(startX, 0, endX - startX, RULER_HEIGHT);
    context.strokeStyle = loopEnabled ? TIMELINE_COLORS.beatZero : "#75688c";
    context.lineWidth = 1.4;
    context.strokeRect(startX + 0.5, 0.5, Math.max(1, endX - startX - 1), RULER_HEIGHT - 1);
  }
}

function drawDensityMarkers(
  context: CanvasRenderingContext2D,
  visibleObjects: readonly TimelineObject[],
  selected: ReadonlySet<string>,
  view: TimelineView,
  surfaceWidth: number,
  controlEventFocus: ControlEventFocus,
): void {
  const binCount = Math.max(1, Math.floor(surfaceWidth));
  const tempoBins = new Uint32Array(binCount);
  const scrollBins = new Uint32Array(binCount);
  const skyAreaBins = Array.from({ length: 6 }, () => new Uint32Array(binCount));
  const flickLeftBins = Array.from({ length: 6 }, () => new Uint32Array(binCount));
  const flickRightBins = Array.from({ length: 6 }, () => new Uint32Array(binCount));
  const groundBins = Array.from({ length: 6 }, () => new Uint32Array(binCount));
  for (const object of visibleObjects) {
    const x = Math.max(0, Math.min(binCount - 1, Math.floor(timelineXAtTime(object.startUs, view, surfaceWidth))));
    if (object.kind === "tempo") tempoBins[x] += 1;
    if (object.kind === "scroll-speed") scrollBins[x] += 1;
    if (isSkyTimelineObject(object)) {
      const targetBins = object.kind === "sky-area"
        ? skyAreaBins
        : object.direction === "left"
          ? flickLeftBins
          : flickRightBins;
      const vertical = timelineObjectBandBounds(object);
      const laneStart = Math.max(0, Math.min(5, Math.floor((vertical.top - GROUND_TOP) / GROUND_LANE_HEIGHT)));
      const laneEnd = Math.max(laneStart + 1, Math.min(6, Math.ceil((vertical.bottom - GROUND_TOP) / GROUND_LANE_HEIGHT)));
      for (let lane = laneStart; lane < laneEnd; lane += 1) targetBins[lane][x] += 1;
    }
    if (isGroundTimelineObject(object)) {
      const laneStart = Math.max(0, Math.min(5, Math.round(object.laneStart ?? 0)));
      const laneEnd = Math.max(laneStart + 1, Math.min(6, laneStart + Math.round(object.laneSpan ?? 1)));
      for (let lane = laneStart; lane < laneEnd; lane += 1) groundBins[lane][x] += 1;
    }
  }
  let maximum = 1;
  for (let x = 0; x < binCount; x += 1) {
    maximum = Math.max(maximum, tempoBins[x], scrollBins[x]);
    for (let lane = 0; lane < 6; lane += 1) {
      maximum = Math.max(
        maximum,
        groundBins[lane][x],
        skyAreaBins[lane][x],
        flickLeftBins[lane][x],
        flickRightBins[lane][x],
      );
    }
  }
  for (let x = 0; x < binCount; x += 1) {
    for (const [bins, kind] of [
      [tempoBins, "tempo"],
      [scrollBins, "scroll-speed"],
    ] as const) {
      if (bins[x] === 0) continue;
      context.fillStyle = timelineObjectColor(kind);
      context.globalAlpha = (controlEventFocus === kind ? 0.42 : 0.24) + bins[x] / maximum * 0.5;
      context.fillRect(x, MARKER_TOP + 1, 1, EVENT_STRIP_HEIGHT - 2);
    }
    for (let lane = 0; lane < 6; lane += 1) {
      if (groundBins[lane][x] === 0) continue;
      context.fillStyle = TIMELINE_COLORS.ground;
      context.globalAlpha = 0.24 + groundBins[lane][x] / maximum * 0.58;
      context.fillRect(x, GROUND_TOP + lane * GROUND_LANE_HEIGHT + 0.5, 1, Math.max(1, GROUND_LANE_HEIGHT - 1));
    }
    for (let lane = 0; lane < 6; lane += 1) {
      if (skyAreaBins[lane][x] === 0) continue;
      context.fillStyle = TIMELINE_COLORS.sky;
      context.globalAlpha = 0.1 + skyAreaBins[lane][x] / maximum * 0.28;
      context.fillRect(x, GROUND_TOP + lane * GROUND_LANE_HEIGHT + 0.5, 1, Math.max(1, GROUND_LANE_HEIGHT - 1));
    }
    for (const [bins, color] of [
      [flickLeftBins, TIMELINE_COLORS.flickLeft],
      [flickRightBins, TIMELINE_COLORS.flickRight],
    ] as const) {
      for (let lane = 0; lane < 6; lane += 1) {
        if (bins[lane][x] === 0) continue;
        context.fillStyle = color;
        context.globalAlpha = 0.24 + bins[lane][x] / maximum * 0.52;
        context.fillRect(x, GROUND_TOP + lane * GROUND_LANE_HEIGHT + 0.5, 1, Math.max(1, GROUND_LANE_HEIGHT - 1));
      }
    }
  }
  context.globalAlpha = 1;
  context.fillStyle = TIMELINE_COLORS.selected;
  for (const object of visibleObjects) {
    if (!selected.has(object.id)) continue;
    const x = timelineXAtTime(object.startUs, view, surfaceWidth);
    const vertical = timelineObjectBandBounds(object);
    context.fillRect(Math.round(x) - 1, vertical.top, 2, Math.max(2, vertical.bottom - vertical.top));
  }
}

function drawDetailedMarkers(
  context: CanvasRenderingContext2D,
  visibleObjects: readonly TimelineObject[],
  selected: ReadonlySet<string>,
  view: TimelineView,
  surfaceWidth: number,
  controlEventFocus: ControlEventFocus,
  timing: TimingMap,
): void {
  const drawingOrder = [
    ...visibleObjects.filter((object) => !isSkyTimelineObject(object)),
    ...visibleObjects.filter((object) => object.kind === "sky-area"),
    ...visibleObjects.filter((object) => object.kind === "flick"),
  ];
  for (const object of drawingOrder) {
    const startX = timelineXAtTime(object.startUs, view, surfaceWidth);
    const endX = timelineXAtTime(object.endUs, view, surfaceWidth);
    const vertical = timelineObjectBandBounds(object);
    const objectHeight = Math.max(2, vertical.bottom - vertical.top);
    const skyObject = isSkyTimelineObject(object);
    const focusedEvent = (object.kind === "tempo" || object.kind === "scroll-speed")
      && controlEventFocus === object.kind;
    context.fillStyle = timelineObjectColor(object.kind);
    context.strokeStyle = selected.has(object.id) ? TIMELINE_COLORS.selected : timelineObjectColor(object.kind);
    context.lineWidth = selected.has(object.id) ? 1.5 : focusedEvent ? 1.8 : 1;
    context.globalAlpha = skyObject ? 0.3 : focusedEvent ? 1 : 0.82;
    if (object.kind === "hold" || object.kind === "tap") {
      const core = "#c3fef9";
      const cap = Math.min(1.4, objectHeight * 0.15);
      if (object.kind === "hold") {
        const length = Math.max(2, endX - startX);
        context.globalAlpha = 0.4;
        context.fillRect(startX, vertical.top, length, objectHeight);
        context.fillStyle = core;
        context.globalAlpha = 0.8;
        context.fillRect(startX, vertical.top, length, 0.6);
        context.fillRect(startX, vertical.bottom - 0.6, length, 0.6);
        context.globalAlpha = 0.65;
        context.fillRect(startX, (vertical.top + vertical.bottom) / 2 - 0.4, length, 0.8);
      }
      context.globalAlpha = 1;
      context.fillStyle = "#285563";
      context.fillRect(startX - 1.5, vertical.top, 3, objectHeight);
      context.fillStyle = core;
      context.fillRect(startX - 1.5, vertical.top, 3, cap);
      context.fillRect(startX - 1.5, vertical.bottom - cap, 3, cap);
      context.globalAlpha = 0.8;
      context.fillRect(startX - 1.5, vertical.top, 0.8, objectHeight);
      if (selected.has(object.id)) {
        context.globalAlpha = 1;
        context.strokeStyle = TIMELINE_COLORS.selected;
        context.strokeRect(startX - 1.5, vertical.top, Math.max(3, endX - startX), objectHeight);
      }
    } else if (object.kind === "sky-area") {
      drawSkyArea(context, object, selected.has(object.id), view, surfaceWidth, startX, endX, vertical, objectHeight, timing);
    } else if (object.kind === "flick") {
      const radius = Math.max(4, Math.min(7, objectHeight / 2 + (selected.has(object.id) ? 1 : 0)));
      const color = timelineFlickColor(object.direction ?? "right");
      context.fillStyle = color;
      context.strokeStyle = selected.has(object.id) ? TIMELINE_COLORS.selected : color;
      const shape = timelineFlickMarkerShape(
        startX,
        (vertical.top + vertical.bottom) / 2,
        radius,
        object.direction ?? "right",
      );
      drawTimelineMarkerPath(context, shape.body);
      context.globalAlpha = selected.has(object.id) ? 0.88 : 0.78;
      context.fill();
      context.globalAlpha = 1;
      context.stroke();
      context.strokeStyle = "#f4ffff";
      context.lineWidth = 1;
      context.globalAlpha = 0.9;
      context.beginPath();
      context.moveTo(shape.core[0].x, shape.core[0].y);
      context.lineTo(shape.core[1].x, shape.core[1].y);
      context.stroke();
      context.lineWidth = selected.has(object.id) ? 1.7 : 1.35;
      context.globalAlpha = 1;
      context.beginPath();
      context.moveTo(shape.terminal[0].x, shape.terminal[0].y);
      context.lineTo(shape.terminal[1].x, shape.terminal[1].y);
      context.stroke();
    } else {
      context.fillRect(startX - 1, vertical.top, 3, objectHeight);
      context.globalAlpha = 1;
      if (selected.has(object.id)) context.strokeRect(startX - 1.5, vertical.top, 4, objectHeight);
    }
    context.globalAlpha = 1;
  }
}

function drawSkyArea(
  context: CanvasRenderingContext2D,
  object: Extract<TimelineObject, { kind: "sky-area" }> | TimelineObject,
  selected: boolean,
  view: TimelineView,
  surfaceWidth: number,
  startX: number,
  endX: number,
  vertical: { top: number; bottom: number },
  objectHeight: number,
  timing: TimingMap,
): void {
  const segments = object.skySegments ?? [];
  if (segments.length === 0) {
    context.fillRect(startX, vertical.top, Math.max(2, endX - startX), objectHeight);
    context.globalAlpha = selected ? 1 : 0.55;
    context.strokeRect(startX, vertical.top, Math.max(2, endX - startX), objectHeight);
    return;
  }
  for (const [segmentIndex, segment] of segments.entries()) {
    const visualEndUs = skyAreaRenderEndUs(segment.endUs, segments[segmentIndex + 1]?.startUs, timing);
    const segmentStartX = timelineXAtTime(segment.startUs, view, surfaceWidth);
    const segmentEndX = timelineXAtTime(visualEndUs, view, surfaceWidth);
    const sampleCount = Math.max(4, Math.min(32, Math.ceil(Math.abs(segmentEndX - segmentStartX) / 10)));
    const leftPoints: Array<{ x: number; y: number }> = [];
    const rightPoints: Array<{ x: number; y: number }> = [];
    for (let sample = 0; sample <= sampleCount; sample += 1) {
      const progress = sample / sampleCount;
      const timeUs = segment.startUs + (visualEndUs - segment.startUs) * progress;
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
    context.globalAlpha = selected ? 1 : 0.55;
    context.stroke();
  }
}
