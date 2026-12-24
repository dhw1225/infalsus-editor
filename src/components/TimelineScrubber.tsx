import { createPortal } from "react-dom";
import { useWorkspace } from "./workspace/useWorkspace";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  normalizeLoopRange,
  rationalToNumber,
  selectWaveformLevel,
  TapTempoEstimator,
  timelineObjects,
  TimingMap,
  type ChartV1,
} from "../core";
import type { WaveformData } from "../audio/waveform";
import { useEditorStore } from "../store/editorStore";
import {
  playbackPositionUs,
  usePlaybackPositionStore,
} from "../store/playbackPositionStore";
import { renderTimelineCanvas } from "./timeline/timelineCanvasRenderer";
import { TimelineControls } from "./timeline/TimelineControls";
import { TimelineTimingTools } from "./timeline/TimelineTimingTools";
import { TimelineOverlay } from "./timeline/TimelineOverlay";
import { TIMELINE_ZOOM_FACTOR, timelineMetrics } from "./timeline/timelineGeometry";
import { useTimelineGestures } from "./timeline/useTimelineGestures";
import { useTimelineViewport } from "./timeline/useTimelineViewport";
import { measurePerformance } from "../performance/performanceProbe";

interface TimelineScrubberProps {
  timingHost: HTMLDivElement | null;
  chart: ChartV1;
  waveform: WaveformData;
  transientTimesUs: Float64Array;
  durationUs: number;
  onScrubStart: () => void;
  onSeek: (timeUs: number) => void;
}

function TimelineAutoFollow({
  playing,
  update,
}: {
  playing: boolean;
  update: (currentTimeUs: number, playing: boolean) => void;
}) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  const updateRef = useRef(update);
  useEffect(() => { updateRef.current = update; }, [update]);
  useEffect(() => updateRef.current(currentTimeUs, playing), [currentTimeUs, playing]);
  return null;
}

export function clampTimelineTimeUs(currentTimeUs: number, durationUs: number): number {
  if (!Number.isFinite(durationUs) || durationUs <= 0) return 0;
  if (!Number.isFinite(currentTimeUs)) return 0;
  return Math.min(durationUs, Math.max(0, currentTimeUs));
}

export function TimelineScrubber({
  timingHost,
  chart,
  waveform,
  transientTimesUs,
  durationUs,
  onScrubStart,
  onSeek,
}: TimelineScrubberProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const playing = useEditorStore((state) => state.playing);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const snapSubdivision = useEditorStore((state) => state.snapSubdivision);
  const timelineView = useEditorStore((state) => state.timelineView);
  const workspace = useWorkspace();
  const focus = workspace.mode === "focus";
  const timelineCollapsed = focus || workspace.timelineCollapsed;
  const loopRange = useEditorStore((state) => state.loopRange);
  const loopEnabled = useEditorStore((state) => state.loopEnabled);
  const timingToolsExpanded = workspace.showTiming && workspace.inspectorOpen;
  const waveformGain = useEditorStore((state) => state.waveformGain);
  const controlEventFocus = useEditorStore((state) => state.controlEventFocus);
  const setTimelineView = useEditorStore((state) => state.setTimelineView);
  const setTimelineCollapsed = useEditorStore((state) => state.setTimelineCollapsed);
  const setLoopRange = useEditorStore((state) => state.setLoopRange);
  const setLoopEnabled = useEditorStore((state) => state.setLoopEnabled);
  const navigateTimelineObject = useEditorStore((state) => state.navigateTimelineObject);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const setCurrentBpm = useEditorStore((state) => state.setCurrentBpm);
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const objects = useMemo(() => timelineObjects(chart), [chart]);
  const [activeTransientUs, setActiveTransientUs] = useState<number>();
  const tapTempoEstimatorRef = useRef(new TapTempoEstimator());
  const [tapEstimate, setTapEstimate] = useState<number>();
  useEffect(() => setActiveTransientUs(undefined), [transientTimesUs]);
  useEffect(() => {
    tapTempoEstimatorRef.current.reset();
    setTapEstimate(undefined);
  }, [chart.chartId, transientTimesUs]);
  const {
    centerOn,
    fitTimeline,
    navigationBounds,
    stopAutoFollow,
    surfaceRef,
    surfaceWidth,
    surfaceHeight,
    devicePixelRatio,
    updateAutoFollow,
    view,
    zoomAt,
  } = useTimelineViewport({
    chart,
    waveform,
    durationUs,
    timelineCollapsed,
    timelineView,
    setTimelineView,
  });
  const metrics = useMemo(() => timelineMetrics(surfaceHeight, waveform.levels.length > 0), [surfaceHeight, waveform.levels.length]);
  const visibleObjects = useMemo(
    () => measurePerformance("timeline-window-query", () => (
      objects.filter((object) => {
        if (object.endUs < view.startUs || object.startUs > view.endUs) return false;
        if (object.kind === "tempo" || object.kind === "scroll-speed") {
          return controlEventFocus === "all" || controlEventFocus === object.kind;
        }
        return true;
      })
    )),
    [controlEventFocus, objects, view.endUs, view.startUs],
  );
  const detailedMarkers = visibleObjects.length <= Math.max(64, Math.floor(surfaceWidth / 7))
    && (view.endUs - view.startUs) / Math.max(1, surfaceWidth) <= 100_000;

  useEffect(() => {
    if (timelineCollapsed || metrics.surfaceHeight <= 1) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    measurePerformance("timeline-canvas", () => renderTimelineCanvas(canvas, {
      chart,
      waveform,
      timing,
      view,
      surfaceWidth,
      metrics,
      devicePixelRatio,
      visibleObjects,
      selectedIds,
      snapSubdivision,
      detailedMarkers,
      loopRange,
      loopEnabled,
      waveformGain,
      transientTimesUs,
      activeTransientUs,
      controlEventFocus,
    }));
  }, [
    chart,
    activeTransientUs,
    controlEventFocus,
    detailedMarkers,
    loopEnabled,
    loopRange,
    selectedIds,
    snapSubdivision,
    surfaceWidth,
    metrics,
    devicePixelRatio,
    timelineCollapsed,
    timing,
    view,
    visibleObjects,
    waveform,
    waveformGain,
    transientTimesUs,
  ]);

  const {
    finishPointer,
    clearHover,
    handlePointerDown,
    handlePointerMove,
    handleWheel,
    hovered,
    loopBounds,
    snappedLoopTime,
  } = useTimelineGestures({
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
  });

  const navigate = (direction: -1 | 1) => {
    onScrubStart();
    const object = navigateTimelineObject(direction);
    if (!object) return;
    onSeek(object.startUs);
    centerOn(object.startUs);
  };

  const tapTempo = () => {
    setTapEstimate(tapTempoEstimatorRef.current.tap(performance.now()));
  };

  const applyTapTempo = () => {
    if (tapEstimate === undefined) return;
    onScrubStart();
    setCurrentBpm(tapEstimate);
  };

  const resetTapTempo = () => {
    tapTempoEstimatorRef.current.reset();
    setTapEstimate(undefined);
  };

  const toggleLoop = () => {
    if (loopRange) {
      setLoopEnabled(!loopEnabled);
      return;
    }
    const startUs = snappedLoopTime(playbackPositionUs(), false);
    const duration = timing.durationUsForBeats(startUs, rationalToNumber(timing.barBeatsAt(startUs)));
    const range = normalizeLoopRange({ startUs, endUs: startUs + duration }, loopBounds);
    if (!range) {
      setStatusMessage("当前时间无法创建有效的循环范围");
      return;
    }
    setLoopRange(range);
    setLoopEnabled(true);
  };

  const selectedLevel = selectWaveformLevel(waveform.levels, waveform.sampleRate, view, surfaceWidth);

  return (
    <section
      className={`timeline-workspace ${timelineCollapsed ? "collapsed" : "expanded"} ${timingToolsExpanded ? "timing-open" : "timing-closed"}`}
      id="timeline-workspace"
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
      data-waveform-gain={waveformGain}
      data-transient-count={transientTimesUs.length}
      data-control-event-focus={controlEventFocus}
      data-selected-ids={selectedIds.join(",")}
    >
      <TimelineAutoFollow playing={playing} update={updateAutoFollow} />
      <TimelineControls
        collapsed={timelineCollapsed}
        playing={playing}
        focus={focus}
        waveformAvailable={waveform.levels.length > 0}
        loopEnabled={loopEnabled}
        hasLoopRange={loopRange !== undefined}
        timingToolsExpanded={timingToolsExpanded}
        onToggleCollapsed={() => setTimelineCollapsed(!timelineCollapsed)}
        onNavigate={navigate}
        onCenter={() => centerOn(playbackPositionUs())}
        onFit={fitTimeline}
        onZoomIn={() => zoomAt(1 / TIMELINE_ZOOM_FACTOR)}
        onZoomOut={() => zoomAt(TIMELINE_ZOOM_FACTOR)}
        onToggleTimingTools={() => workspace.activatePanel(!timingToolsExpanded)}
        onToggleLoop={toggleLoop}
        onClearLoop={() => setLoopRange(undefined)}
      />
      {timingHost && timingToolsExpanded && createPortal(
        <TimelineTimingTools
          onTapTempo={tapTempo}
          onApplyTapTempo={applyTapTempo}
          onResetTapTempo={resetTapTempo}
          chart={chart}
          tapEstimate={tapEstimate}
          transientTimesUs={transientTimesUs}
          waveformAvailable={waveform.levels.length > 0}
          onPause={onScrubStart}
          onSeek={onSeek}
          onCenter={centerOn}
          onActiveTransient={setActiveTransientUs}
        />,
        timingHost,
      )}
      {!timelineCollapsed && (
        <div
          ref={surfaceRef}
          className="timeline-surface"
          data-ground-top={metrics.groundTop}
          data-lane-height={metrics.laneHeight}
          role="application"
          aria-label="音频波形与谱面时间轴"
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerLeave={clearHover}
          onPointerCancel={finishPointer}
          onLostPointerCapture={finishPointer}
          onWheel={handleWheel}
          onContextMenu={(event) => event.preventDefault()}
        >
          <canvas ref={canvasRef} aria-hidden="true" />
          <TimelineOverlay
            surfaceWidth={surfaceWidth}
            playing={playing}
            hovered={hovered}
            view={view}
          />
        </div>
      )}
    </section>
  );
}
