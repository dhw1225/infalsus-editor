import { useEffect, useMemo, useRef, useState } from "react";
import {
  FederatedPointerEvent,
  type Graphics,
} from "pixi.js";
import {
  createPerspectiveLayout,
  controlEventVisible,
  disabledLaneIntervals,
  groundPositionAtScreen,
  groundTimePoint,
  isSkyAreaNote,
  skyPositionAtScreen,
  TimingMap,
  VisualTimingMap,
  type ChartV1,
  type FlickNote,
  type NoteV1,
  type PerspectivePoint,
  type SkyAreaNote,
  type SkyAreaSegment,
} from "../core";
import { useEditorStore } from "../store/editorStore";
import {
  playbackPositionUs,
  usePlaybackPositionStore,
} from "../store/playbackPositionStore";
import { PERSPECTIVE_THEME as THEME } from "./perspective/perspectiveTheme";
import {
  clearLayer,
  type VisualNode,
} from "./perspective/pixiScene";
import { PerspectiveNodePool } from "./perspective/perspectiveNodePool";
import { renderPerspectiveObjects } from "./perspective/perspectiveObjectRenderer";
import { PerspectiveSelectionRegistry } from "./perspective/perspectiveSelection";
import {
  renderJudgementLines,
  renderLaneOffShadows,
  renderStaticTrack,
  renderSurfaceHighlights,
  renderTimingGrid,
} from "./perspective/staticTrackRenderer";
import { usePerspectivePixi } from "./perspective/usePerspectivePixi";
import type {
  MarqueeSelection,
  PointerEdit,
} from "./perspective/perspectiveInteractionTypes";
import {
  addJudgementScrubHandles,
  createMarqueeGraphic,
  renderDurationHandle as renderFeedbackDurationHandle,
  renderTimeRangeMarker,
  renderWidthHandle as renderFeedbackWidthHandle,
} from "./perspective/perspectiveFeedbackRenderer";
import { PerspectiveInteractionController } from "./perspective/perspectiveInteractionController";
import { usePerspectiveKeyboardInteractions } from "./perspective/usePerspectiveKeyboardInteractions";

export function PerspectiveEditor({
  chart,
  onSelectionIntent,
}: {
  chart: ChartV1;
  onSelectionIntent: () => void;
}) {
  const {
    appRef,
    gradientsRef,
    hostRef,
    layersRef,
    paletteRef,
    rendererError,
    rendererKind,
    rendererReady,
    sizeVersion,
    visualsRef,
  } = usePerspectivePixi();
  const scrubRef = useRef<{ startY: number; startTimeUs: number } | null>(null);
  const pointerEditRef = useRef<PointerEdit | null>(null);
  const marqueeRef = useRef<MarqueeSelection | null>(null);
  const marqueeGraphicRef = useRef<Graphics | null>(null);
  const [hoveredId, setHoveredId] = useState<string>();
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  const trackSpeed = useEditorStore((state) => state.trackSpeed);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const timeRangeStartUs = useEditorStore((state) => state.timeRangeStartUs);
  const timeRangeEndUs = useEditorStore((state) => state.timeRangeEndUs);
  const timeRangePhase = useEditorStore((state) => state.timeRangePhase);
  const activeSkyAreaSegmentId = useEditorStore((state) => state.activeSkyAreaSegmentId);
  const tool = useEditorStore((state) => state.tool);
  const snapSubdivision = useEditorStore((state) => state.snapSubdivision);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const showGroundGrid = useEditorStore((state) => state.showGroundGrid);
  const showSkyGrid = useEditorStore((state) => state.showSkyGrid);
  const playing = useEditorStore((state) => state.playing);
  const controlEventFocus = useEditorStore((state) => state.controlEventFocus);
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const visualTiming = useMemo(() => new VisualTimingMap(chart), [chart]);
  const renderedChart = useMemo<ChartV1>(() => ({
    ...chart,
    events: chart.events.filter((event) => controlEventVisible(event, controlEventFocus)),
  }), [chart, controlEventFocus]);

  usePerspectiveKeyboardInteractions({
    hostRef,
    appRef,
    pointerEditRef,
    marqueeRef,
    marqueeGraphicRef,
    rendererReady,
    timing,
  });

  // The calibrated track is static while playing and is rebuilt only after a resize.
  useEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    if (!app || !layers || !rendererReady || app.screen.width <= 0 || app.screen.height <= 0) return;
    gradientsRef.current = renderStaticTrack(app, layers, gradientsRef.current, paletteRef.current);
  }, [rendererReady, sizeVersion]);

  useEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    if (!app || !layers || !rendererReady || app.screen.width <= 0 || app.screen.height <= 0) return;
    clearLayer(layers.surfaceHighlight);
    clearLayer(layers.grid);
    clearLayer(layers.events);
    clearLayer(layers.overlay);
    const width = app.screen.width;
    const height = app.screen.height;
    const layout = createPerspectiveLayout(width, height);
    const selected = new Set(selectedIds);
    const selectedGround = chart.notes.some((note) => (
      selected.has(note.id) && (note.type === "tap" || note.type === "hold")
    ));
    const selectedSky = chart.notes.some((note) => (
      selected.has(note.id) && (note.type === "flick" || isSkyAreaNote(note))
    ));
    const singleGridSurface = showGroundGrid !== showSkyGrid;
    const highlightedGround = singleGridSurface ? showGroundGrid : selectedGround;
    const highlightedSky = singleGridSurface ? showSkyGrid : selectedSky;
    renderSurfaceHighlights(layers, layout, highlightedGround, highlightedSky);
    const nodePool = new PerspectiveNodePool(visualsRef.current);
    const selectionRegistry = new PerspectiveSelectionRegistry();
    const registerSelectionShape = (id: string, polygon: PerspectivePoint[]) => {
      selectionRegistry.register(id, polygon);
    };
    const visibleEndUs = visualTiming.timeAtDepth(currentTimeUs, 1, trackSpeed);
    const pulse = playing ? 0.86 + Math.sin(currentTimeUs / 120_000) * 0.12 : 0.94;
    let visibleWidthHandles = 0;
    let visibleDurationHandles = 0;
    let activeDurationHandle: PerspectivePoint | undefined;
    const depthFor = (timeUs: number) => visualTiming.depthAt(timeUs, currentTimeUs, trackSpeed);

    const rangeTimeAtPointer = (event: FederatedPointerEvent): number | undefined => {
      const state = useEditorStore.getState();
      const groundPosition = groundPositionAtScreen(layout, event.global.x, event.global.y);
      const skyPosition = skyPositionAtScreen(layout, event.global.x, event.global.y);
      const depth = groundPosition?.depth ?? skyPosition?.depth;
      if (depth === undefined) return undefined;
      const rawTimeUs = visualTiming.timeAtDepth(playbackPositionUs(), depth, state.trackSpeed);
      return state.snapEnabled
        ? timing.snapTimeUs(rawTimeUs, state.snapSubdivision)
        : Math.round(rawTimeUs);
    };

    const handleRangePointer = (
      event: FederatedPointerEvent,
      fallbackTimeUs?: number,
    ): boolean => {
      if (event.button !== 0) return false;
      onSelectionIntent();
      const state = useEditorStore.getState();
      const rawTimeUs = rangeTimeAtPointer(event);
      const timeUs = rawTimeUs ?? (fallbackTimeUs === undefined
        ? undefined
        : state.snapEnabled
          ? timing.snapTimeUs(fallbackTimeUs, state.snapSubdivision)
          : Math.round(fallbackTimeUs));
      if (timeUs === undefined) {
        state.setStatusMessage("请在 GROUND 或 SKY 轨道内设置时间范围");
        return false;
      }
      if (state.timeRangePhase === "start" || state.timeRangeStartUs === undefined) {
        state.setTimeRangeStart(timeUs);
      } else {
        state.applyTimeRangeSelection(state.timeRangeStartUs, timeUs);
      }
      return true;
    };

    const placeAtPointer = (event: FederatedPointerEvent): boolean => {
      const state = useEditorStore.getState();
      if (state.tool === "select") return false;
      const skyTool = state.tool === "flick-left"
        || state.tool === "flick-right"
        || state.tool === "sky-area";
      const groundTool = state.tool === "tap"
        || state.tool === "hold"
        || state.tool === "lane"
        || state.tool === "tempo"
        || state.tool === "scroll";
      if (skyTool) {
        const position = skyPositionAtScreen(layout, event.global.x, event.global.y);
        if (!position) {
          state.setStatusMessage("请在抬高的 SKY 轨道内放置");
          return false;
        }
        const rawTimeUs = visualTiming.timeAtDepth(playbackPositionUs(), position.depth, state.trackSpeed);
        state.addAt(
          state.snapEnabled ? timing.snapTimeUs(rawTimeUs, state.snapSubdivision) : rawTimeUs,
          position.ratio,
        );
        return true;
      }
      if (groundTool) {
        const position = groundPositionAtScreen(layout, event.global.x, event.global.y);
        if (!position) {
          state.setStatusMessage("请在 GROUND 轨道范围内放置");
          return false;
        }
        const rawTimeUs = visualTiming.timeAtDepth(playbackPositionUs(), position.depth, state.trackSpeed);
        state.addAt(
          state.snapEnabled ? timing.snapTimeUs(rawTimeUs, state.snapSubdivision) : rawTimeUs,
          position.lane,
        );
        return true;
      }
      return false;
    };

    const acquire = nodePool.acquire.bind(nodePool);

    const bindNoteInteraction = (
      node: VisualNode,
      note: NoteV1,
      label: string,
      skyAreaSegmentId?: string,
    ) => {
      node.interaction.on("pointerdown", (event: FederatedPointerEvent) => {
        event.stopPropagation();
        if (useEditorStore.getState().tool === "time-range") {
          if (event.button === 0) handleRangePointer(
            event,
            isSkyAreaNote(note) ? note.segments[0]?.startUs : note.timeUs,
          );
          return;
        }
        if (event.button === 2) {
          if (note.type === "flick" || isSkyAreaNote(note)) {
            onSelectionIntent();
            placeAtPointer(event);
          } else {
            onSelectionIntent();
            useEditorStore.getState().setSelection([note.id]);
          }
          return;
        }
        if (event.button !== 0) return;
        onSelectionIntent();
        const state = useEditorStore.getState();
        if (event.ctrlKey) {
          state.toggleSelection(note.id, skyAreaSegmentId);
          return;
        }
        const alreadySelected = state.selectedIds.includes(note.id);
        if (!alreadySelected) state.setSelection([note.id], skyAreaSegmentId);
        state.setStatusMessage(`已选择 ${label}`);
        const layer = note.type === "tap" || note.type === "hold" ? "ground" : "sky";
        const groundPosition = layer === "ground"
          ? groundPositionAtScreen(layout, event.global.x, event.global.y)
          : undefined;
        const skyPosition = layer === "sky"
          ? skyPositionAtScreen(layout, event.global.x, event.global.y)
          : undefined;
        const position = groundPosition ?? skyPosition;
        if (!position) return;
        pointerEditRef.current = {
          kind: "move",
          layer,
          startX: event.global.x,
          startY: event.global.y,
          startDepth: position.depth,
          startHorizontal: groundPosition?.laneCoordinate ?? skyPosition!.ratio,
          anchorTimeUs: isSkyAreaNote(note) ? note.segments[0]?.startUs ?? 0 : note.timeUs,
          started: false,
        };
      });
      node.interaction.on("pointerover", () => setHoveredId(note.id));
      node.interaction.on("pointerout", () => setHoveredId((value) => value === note.id ? undefined : value));
    };

    const decorateSelection = (
      node: ReturnType<typeof acquire>,
      points: PerspectivePoint[],
      closed = true,
    ) => nodePool.decorateSelection(node, points, selected, hoveredId, closed);

    const renderWidthHandle = (
      key: string,
      note: FlickNote | SkyAreaNote,
      ratio: number,
      timeUs: number,
      edge: "left" | "right",
      segmentId?: string,
      endpoint?: "start" | "end",
    ) => {
      const visible = renderFeedbackWidthHandle(
        { nodePool, layers, layout, depthFor },
        {
          key,
          note,
          ratio,
          timeUs,
          onPointerDown: (event) => {
            event.stopPropagation();
            if (event.button === 2) {
              onSelectionIntent();
              placeAtPointer(event);
              return;
            }
            if (event.button !== 0) return;
            onSelectionIntent();
            const state = useEditorStore.getState();
            state.setSelection([note.id], segmentId);
            if (!state.beginNoteEdit(`调整 ${isSkyAreaNote(note) ? "SkyArea" : "Flick"} 宽度`)) return;
            pointerEditRef.current = {
              kind: "resize",
              noteId: note.id,
              edge,
              anchorTimeUs: timeUs,
              segmentId,
              endpoint,
            };
          },
        },
      );
      if (visible) visibleWidthHandles += 1;
    };

    const renderDurationHandle = (
      note: SkyAreaNote,
      segment: SkyAreaSegment,
    ) => {
      const point = renderFeedbackDurationHandle(
        { nodePool, layers, layout, depthFor },
        {
          note,
          segment,
          onPointerDown: (event, endpoint, handlePoint) => {
            event.stopPropagation();
            if (event.button === 2) {
              onSelectionIntent();
              placeAtPointer(event);
              return;
            }
            if (event.button !== 0) return;
            onSelectionIntent();
            const state = useEditorStore.getState();
            state.setSelection([note.id], segment.id);
            if (!state.beginNoteEdit("调整 SkyArea 时长")) return;
            pointerEditRef.current = {
              kind: "duration-resize",
              noteId: note.id,
              segmentId: segment.id,
              pointerOffsetY: endpoint.y - handlePoint.y,
            };
          },
        },
      );
      if (!point) return;
      activeDurationHandle = point;
      visibleDurationHandles += 1;
    };

    const hiddenLaneIntervals = disabledLaneIntervals(chart.events, currentTimeUs, visibleEndUs);
    renderLaneOffShadows(layers, layout, hiddenLaneIntervals, depthFor);
    renderTimingGrid(
      layers,
      layout,
      timing,
      currentTimeUs,
      visibleEndUs,
      snapSubdivision,
      showGroundGrid,
      showSkyGrid,
      depthFor,
    );

    const { visibleNoteHeads, visibleSkyAreaSegments } = renderPerspectiveObjects({
      palette: paletteRef.current,
      chart: renderedChart,
      controlEventFocus,
      layers,
      nodePool,
      layout,
      selected,
      hoveredId,
      activeSkyAreaSegmentId,
      currentTimeUs,
      visibleEndUs,
      pulse,
      depthFor,
      registerSelectionShape,
      bindNoteInteraction,
      renderWidthHandle,
      renderDurationHandle,
      bindEventInteraction: (marker, event, depth) => {
        marker.on("pointerdown", (pointerEvent: FederatedPointerEvent) => {
          pointerEvent.stopPropagation();
          if (useEditorStore.getState().tool === "time-range") {
            if (pointerEvent.button === 0) handleRangePointer(pointerEvent, event.timeUs);
            return;
          }
          if (pointerEvent.button === 2) {
            onSelectionIntent();
            useEditorStore.getState().setSelection([event.id]);
            return;
          }
          if (pointerEvent.button !== 0) return;
          onSelectionIntent();
          const state = useEditorStore.getState();
          if (pointerEvent.ctrlKey) {
            state.toggleSelection(event.id);
            return;
          }
          if (!state.selectedIds.includes(event.id)) state.setSelection([event.id]);
          pointerEditRef.current = {
            kind: "move",
            layer: event.type === "lane-visibility" ? "lane-event" : "event",
            startX: pointerEvent.global.x,
            startY: pointerEvent.global.y,
            startDepth: depth,
            startHorizontal: event.type === "lane-visibility" ? event.lane : 0,
            anchorTimeUs: event.timeUs,
            started: false,
          };
        });
      },
    });

    renderJudgementLines(layers, layout, width, currentTimeUs);
    const groundTimePointAtDepth = (depth: number) => groundTimePoint(layout, depth);
    renderTimeRangeMarker(
      layers,
      width,
      depthFor,
      groundTimePointAtDepth,
      timeRangeStartUs,
      "范围起点",
      THEME.lane,
    );
    renderTimeRangeMarker(
      layers,
      width,
      depthFor,
      groundTimePointAtDepth,
      timeRangeEndUs,
      "范围终点",
      THEME.skyEdge,
    );

    const interactionController = new PerspectiveInteractionController({
      chart,
      layout,
      width,
      height,
      currentTimeUs,
      trackSpeed,
      timing,
      visualTiming,
      depthFor,
      scrubRef,
      pointerEditRef,
      marqueeRef,
      marqueeGraphicRef,
      selectionRegistry,
      handleRangePointer,
      placeAtPointer,
      onSelectionIntent,
    });
    addJudgementScrubHandles(layers, layout, interactionController.beginScrub);
    const marqueeGraphic = createMarqueeGraphic(layers);
    interactionController.bindStage(app, marqueeGraphic);

    hostRef.current?.setAttribute("data-visible-end-us", String(visibleEndUs));
    hostRef.current?.setAttribute("data-visible-skyarea-segments", String(visibleSkyAreaSegments));
    hostRef.current?.setAttribute("data-active-width-handles", String(visibleWidthHandles));
    hostRef.current?.setAttribute("data-active-duration-handles", String(visibleDurationHandles));
    hostRef.current?.setAttribute("data-duration-handle-x", activeDurationHandle ? String(activeDurationHandle.x) : "");
    hostRef.current?.setAttribute("data-duration-handle-y", activeDurationHandle ? String(activeDurationHandle.y) : "");
    hostRef.current?.setAttribute("data-visible-note-heads", String(visibleNoteHeads));
    hostRef.current?.setAttribute("data-disabled-lane-intervals", String(hiddenLaneIntervals.length));
    hostRef.current?.setAttribute("data-time-range-phase", timeRangePhase);
    hostRef.current?.setAttribute("data-time-range-start-us", timeRangeStartUs === undefined ? "" : String(timeRangeStartUs));
    hostRef.current?.setAttribute("data-time-range-end-us", timeRangeEndUs === undefined ? "" : String(timeRangeEndUs));
    hostRef.current?.setAttribute("data-ground-far-y", String(layout.farGroundY));
    hostRef.current?.setAttribute("data-sky-far-y", String(layout.farSkyY));
    hostRef.current?.setAttribute("data-ground-grid-visible", String(showGroundGrid));
    hostRef.current?.setAttribute("data-sky-grid-visible", String(showSkyGrid));
    hostRef.current?.setAttribute("data-control-event-focus", controlEventFocus);
    hostRef.current?.setAttribute("data-visible-control-events", String(renderedChart.events.length));
    hostRef.current?.setAttribute(
      "data-highlighted-layers",
      [highlightedGround ? "ground" : "", highlightedSky ? "sky" : ""].filter(Boolean).join(","),
    );
  }, [
    activeSkyAreaSegmentId,
    chart,
    controlEventFocus,
    currentTimeUs,
    hoveredId,
    onSelectionIntent,
    playing,
    rendererReady,
    renderedChart,
    showGroundGrid,
    showSkyGrid,
    selectedIds,
    timeRangeEndUs,
    timeRangePhase,
    timeRangeStartUs,
    sizeVersion,
    snapEnabled,
    snapSubdivision,
    timing,
    tool,
    trackSpeed,
    visualTiming,
  ]);

  return (
    <div
      className="pixi-host perspective-editor"
      ref={hostRef}
      data-testid="perspective-editor"
      data-tool={tool}
      data-renderer={rendererKind}
      role="application"
      tabIndex={0}
      onPointerDown={() => hostRef.current?.focus({ preventScroll: true })}
      aria-label="透视制谱区"
    >
      {rendererError && <div className="renderer-error" role="alert">{rendererError}</div>}
    </div>
  );
}
