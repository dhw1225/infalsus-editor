import { useEffect, useMemo, useRef, useState } from "react";
import {
  FederatedPointerEvent,
  type Graphics,
} from "pixi.js";
import {
  createPerspectiveLayout,
  effectiveVerticalFovDegrees,
  PLAYFIELD,
  controlEventVisible,
  disabledLaneIntervals,
  rationalToNumber,
  groundLaneEdges,
  groundPositionAtScreen,
  groundTimePoint,
  isSkyAreaNote,
  skyPositionAtScreen,
  TimingMap,
  VisualTimingMap,
  type ChartV1,
  type FlickNote,
  type HoldNote,
  type NoteV1,
  type PerspectivePoint,
  type SkyAreaEditPoint,
  type SkyAreaNote,
  type SkyAreaSegment,
} from "../core";
import { useEditorStore } from "../store/editorStore";
import { skyAreaMoveSegmentId } from "../store/editorStoreHelpers";
import {
  playbackPositionUs,
  usePlaybackPositionStore,
} from "../store/playbackPositionStore";
import { recordPerformance } from "../performance/performanceProbe";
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
  renderSkyHorizontalGrid,
  renderStaticTrack,
  renderSurfaceHighlights,
  renderTimingGrid,
} from "./perspective/staticTrackRenderer";
import { updatePerspectiveSurfaceTime } from "./perspective/perspectiveSurfaceMaterial";
import { usePerspectivePixi } from "./perspective/usePerspectivePixi";
import type {
  MarqueeSelection,
  PointerEdit,
  SkyAreaBodyPress,
  SkyAreaClick,
} from "./perspective/perspectiveInteractionTypes";
import {
  addJudgementScrubHandles,
  createMarqueeGraphic,
  renderCenterHandle as renderFeedbackCenterHandle,
  renderDurationHandle as renderFeedbackDurationHandle,
  renderGroundWidthHandle as renderFeedbackGroundWidthHandle,
  renderTimeRangeMarker,
  renderWidthHandle as renderFeedbackWidthHandle,
  type JoinHandleSide,
  type VerticalHitBounds,
} from "./perspective/perspectiveFeedbackRenderer";
import {
  PerspectiveInteractionController,
  skyRatioAtScreenX,
} from "./perspective/perspectiveInteractionController";
import { usePerspectiveKeyboardInteractions } from "./perspective/usePerspectiveKeyboardInteractions";
import { createPerspectiveVisibilityIndex } from "./perspective/perspectiveVisibilityIndex";
import { currentPerspectiveVisualTestConfig } from "./perspective/visualTestConfig";

/** A second SkyArea body click within this interval and distance selects the whole SkyArea. */
const SKY_AREA_DOUBLE_CLICK_MS = 500;
const SKY_AREA_DOUBLE_CLICK_DISTANCE = 8;

export function PerspectiveEditor({
  chart,
  onSelectionIntent,
  onSeek,
}: {
  chart: ChartV1;
  onSelectionIntent: () => void;
  onSeek: (timeUs: number) => void;
}) {
  const {
    appRef,
    gradientsRef,
    hostRef,
    layersRef,
    rendererError,
    rendererKind,
    rendererReady,
    sizeVersion,
    visualsRef,
  } = usePerspectivePixi();
  const scrubRef = useRef<{ startY: number; startTimeUs: number; layer: "ground" | "sky" } | null>(null);
  const pointerEditRef = useRef<PointerEdit | null>(null);
  const marqueeRef = useRef<MarqueeSelection | null>(null);
  const marqueeGraphicRef = useRef<Graphics | null>(null);
  const skyAreaClickRef = useRef<SkyAreaClick | null>(null);
  const sceneReadyGenerationRef = useRef(0);
  const [hoveredId, setHoveredId] = useState<string>();
  const playbackTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  const visualTestConfig = useMemo(currentPerspectiveVisualTestConfig, []);
  const currentTimeUs = visualTestConfig?.timeUs ?? playbackTimeUs;
  const trackSpeed = useEditorStore((state) => state.trackSpeed);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const timeRangeStartUs = useEditorStore((state) => state.timeRangeStartUs);
  const timeRangeEndUs = useEditorStore((state) => state.timeRangeEndUs);
  const timeRangePhase = useEditorStore((state) => state.timeRangePhase);
  const activeSkyAreaSegmentId = useEditorStore((state) => state.activeSkyAreaSegmentId);
  const skyAreaSegmentScopeId = useEditorStore((state) => state.skyAreaSegmentScopeId);
  const tool = useEditorStore((state) => state.tool);
  const snapSubdivision = useEditorStore((state) => state.snapSubdivision);
  const skySnapEnabled = useEditorStore((state) => state.skySnapEnabled);
  const skySnapDenominator = useEditorStore((state) => state.skySnapDenominator);
  const showGroundGrid = useEditorStore((state) => state.showGroundGrid);
  const showSkyGrid = useEditorStore((state) => state.showSkyGrid);
  const controlEventFocus = useEditorStore((state) => state.controlEventFocus);
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const visualTiming = useMemo(() => new VisualTimingMap(chart), [chart]);
  const visibilityIndex = useMemo(() => createPerspectiveVisibilityIndex(chart), [chart]);
  const notesById = useMemo(
    () => new Map(chart.notes.map((note) => [note.id, note])),
    [chart],
  );

  usePerspectiveKeyboardInteractions({
    hostRef,
    appRef,
    pointerEditRef,
    marqueeRef,
    marqueeGraphicRef,
    rendererReady,
    timing,
    onSeek,
  });

  // The calibrated track is static while playing and is rebuilt only after a resize.
  useEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    if (!app || !layers || !rendererReady || app.screen.width <= 0 || app.screen.height <= 0) return;
    gradientsRef.current = renderStaticTrack(app, layers, gradientsRef.current);
  }, [rendererReady, sizeVersion]);

  useEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    if (!app || !layers || !rendererReady || app.screen.width <= 0 || app.screen.height <= 0) return;
    const sceneUpdateStartedAt = performance.now();
    const readyGeneration = ++sceneReadyGenerationRef.current;
    hostRef.current?.setAttribute("data-scene-ready", "false");
    clearLayer(layers.surfaceHighlight);
    clearLayer(layers.skyHorizontalGrid);
    clearLayer(layers.grid);
    clearLayer(layers.events);
    clearLayer(layers.overlay);
    const width = app.screen.width;
    const height = app.screen.height;
    const layout = createPerspectiveLayout(width, height);
    const pointerEdit = pointerEditRef.current;
    const skyEditActive = pointerEdit?.kind === "resize"
      || pointerEdit?.kind === "sky-center"
      || (pointerEdit?.kind === "move" && pointerEdit.layer === "sky");
    const horizontalGridLines = renderSkyHorizontalGrid(
      layers,
      layout,
      skySnapEnabled ? skySnapDenominator : undefined,
      skyEditActive,
    );
    const selected = new Set(selectedIds);
    const selectedNotes = selectedIds
      .map((id) => notesById.get(id))
      .filter((note): note is NoteV1 => note !== undefined);
    const selectedGround = selectedNotes.some((note) => note.type === "tap" || note.type === "hold");
    const selectedSky = selectedNotes.some((note) => note.type === "flick" || isSkyAreaNote(note));
    const selectedSkyArea = selectedIds.length === 1 && selectedNotes[0] && isSkyAreaNote(selectedNotes[0])
      ? selectedNotes[0]
      : undefined;
    const skyAreaMoveSegment = skyAreaMoveSegmentId(chart.notes, {
      selectedIds,
      activeSkyAreaSegmentId,
      skyAreaSegmentScopeId,
    });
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
    const visibleObjects = visibilityIndex.query(currentTimeUs, visibleEndUs);
    const renderedChart: ChartV1 = {
      ...chart,
      notes: [...visibleObjects.notes],
      events: visibleObjects.events.filter((event) => controlEventVisible(event, controlEventFocus)),
    };
    let visibleWidthHandles = 0;
    let visibleCenterHandles = 0;
    let visibleGroundWidthHandles = 0;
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

    const selectSkyAreaSegment = (note: SkyAreaNote, segmentId: string) => {
      const state = useEditorStore.getState();
      state.selectSkyAreaSegment(note.id, segmentId);
      const segmentIndex = note.segments.findIndex((segment) => segment.id === segmentId);
      state.setStatusMessage(note.segments.length > 1
        ? `已选择 SkyArea 第 ${segmentIndex + 1} 段；双击选中整个 SkyArea`
        : "已选择 SKYAREA");
    };

    /**
     * A click selects one SkyArea segment and a double-click the whole SkyArea. Pressing a
     * SkyArea that is already selected as a whole, or as part of a larger selection, keeps that
     * selection so it can be dragged; a click without a drag then selects the pressed segment.
     */
    const pressSkyAreaBody = (
      note: SkyAreaNote,
      segmentId: string,
      event: FederatedPointerEvent,
    ): SkyAreaBodyPress => {
      const state = useEditorStore.getState();
      const pressedAtMs = performance.now();
      const lastClick = skyAreaClickRef.current;
      const doubleClick = lastClick !== null
        && lastClick.noteId === note.id
        && pressedAtMs - lastClick.atMs <= SKY_AREA_DOUBLE_CLICK_MS
        && Math.hypot(event.global.x - lastClick.x, event.global.y - lastClick.y) <= SKY_AREA_DOUBLE_CLICK_DISTANCE;
      const segmentSelected = state.selectedIds.length === 1
        && state.selectedIds[0] === note.id
        && state.skyAreaSegmentScopeId === note.id;
      const selectsSegmentOnClick = !doubleClick && state.selectedIds.includes(note.id) && !segmentSelected;
      if (doubleClick) {
        state.selectWholeSkyArea(note.id, segmentId);
      } else if (!selectsSegmentOnClick) {
        selectSkyAreaSegment(note, segmentId);
      }
      return { noteId: note.id, segmentId, pressedAtMs, selectsSegmentOnClick, doubleClick };
    };

    /** Right-click on a handle force-places like the surface below; returns true for a primary press. */
    const primaryHandlePress = (event: FederatedPointerEvent): boolean => {
      event.stopPropagation();
      if (event.button === 2) {
        onSelectionIntent();
        placeAtPointer(event);
        return false;
      }
      if (event.button !== 0) return false;
      onSelectionIntent();
      return true;
    };

    /** Focuses a handle's SkyArea segment without changing a whole or segment selection. */
    const focusSkyAreaSegment = (note: SkyAreaNote, segmentId: string) => {
      const state = useEditorStore.getState();
      if (state.selectedIds.length === 1 && state.selectedIds[0] === note.id) {
        state.setActiveSkyAreaSegment(segmentId);
      } else {
        state.setSelection([note.id], segmentId);
      }
      return useEditorStore.getState();
    };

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
        let skyAreaPress: SkyAreaBodyPress | undefined;
        if (isSkyAreaNote(note) && skyAreaSegmentId !== undefined) {
          skyAreaPress = pressSkyAreaBody(note, skyAreaSegmentId, event);
        } else {
          if (!state.selectedIds.includes(note.id)) state.setSelection([note.id]);
          state.setStatusMessage(`已选择 ${label}`);
        }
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
          skyAreaPress,
        };
      });
      node.interaction.on("pointerover", () => setHoveredId(note.id));
      node.interaction.on("pointerout", () => setHoveredId((value) => value === note.id ? undefined : value));
    };

    const renderWidthHandle = (
      key: string,
      note: FlickNote,
      ratio: number,
      timeUs: number,
      edge: "left" | "right",
    ) => {
      const visible = renderFeedbackWidthHandle(
        { nodePool, layers, layout, depthFor },
        {
          key,
          note,
          ratio,
          edge,
          centerRatio: rationalToNumber(note.center),
          timeUs,
          onPointerDown: (event) => {
            if (!primaryHandlePress(event)) return;
            const state = useEditorStore.getState();
            state.setSelection([note.id]);
            if (!state.beginNoteEdit("调整 Flick 对称宽度")) return;
            pointerEditRef.current = { kind: "resize", noteId: note.id, edge, anchorTimeUs: timeUs };
          },
        },
      );
      if (visible) visibleWidthHandles += 1;
    };

    const renderSkyAreaEndpointHandles = (
      note: SkyAreaNote,
      editPoint: SkyAreaEditPoint,
      verticalBounds: VerticalHitBounds,
      side?: JoinHandleSide,
    ) => {
      const target = { segmentId: editPoint.segmentId, endpoint: editPoint.endpoint };
      const center = rationalToNumber(editPoint.point.center);
      const halfWidth = rationalToNumber(editPoint.point.width) / 2;
      const context = { nodePool, layers, layout, depthFor };
      for (const edge of ["left", "right"] as const) {
        const visible = renderFeedbackWidthHandle(context, {
          key: `${note.id}:resize:${editPoint.segmentId}:${editPoint.endpoint}:${edge}`,
          note,
          ratio: edge === "left" ? center - halfWidth : center + halfWidth,
          centerRatio: center,
          edge,
          timeUs: editPoint.timeUs,
          verticalBounds,
          side,
          onPointerDown: (event) => {
            if (!primaryHandlePress(event)) return;
            const state = focusSkyAreaSegment(note, target.segmentId);
            if (!state.beginNoteEdit("调整 SkyArea 端点宽度")) return;
            pointerEditRef.current = {
              kind: "resize",
              noteId: note.id,
              edge,
              anchorTimeUs: editPoint.timeUs,
              target,
            };
          },
        });
        if (visible) visibleWidthHandles += 1;
      }
      const centerVisible = renderFeedbackCenterHandle(context, {
        key: `${note.id}:center:${editPoint.segmentId}:${editPoint.endpoint}`,
        note,
        ratio: center,
        leftRatio: center - halfWidth,
        rightRatio: center + halfWidth,
        timeUs: editPoint.timeUs,
        verticalBounds,
        side,
        onPointerDown: (event) => {
          if (!primaryHandlePress(event)) return;
          const state = focusSkyAreaSegment(note, target.segmentId);
          if (!state.beginNoteEdit("移动 SkyArea 端点中心")) return;
          pointerEditRef.current = {
            kind: "sky-center",
            noteId: note.id,
            target,
            anchorTimeUs: editPoint.timeUs,
            startRatio: skyRatioAtScreenX(layout, event.global.x, depthFor(editPoint.timeUs)),
          };
        },
      });
      if (centerVisible) visibleCenterHandles += 1;
    };

    const renderGroundWidthHandle = (
      key: string,
      note: Extract<NoteV1, { type: "tap" | "hold" }>,
      boundary: number,
      timeUs: number,
      edge: "left" | "right",
    ) => {
      const visible = renderFeedbackGroundWidthHandle(
        { nodePool, layers, layout, depthFor },
        {
          key,
          note,
          boundary,
          edge,
          timeUs,
          onPointerDown: (event) => {
            if (!primaryHandlePress(event)) return;
            const state = useEditorStore.getState();
            state.setSelection([note.id]);
            if (!state.beginNoteEdit("Resize ground width")) return;
            pointerEditRef.current = {
              kind: "ground-resize",
              noteId: note.id,
              edge,
              anchorTimeUs: timeUs,
            };
          },
        },
      );
      if (visible) visibleGroundWidthHandles += 1;
    };

    const renderDurationHandle = (
      note: HoldNote | SkyAreaNote,
      segment?: SkyAreaSegment,
    ) => {
      // The Hold diamond sits beyond the tail, where it would swallow other tools' placements.
      if (note.type === "hold" && tool !== "select" && tool !== "hold") return;
      const point = renderFeedbackDurationHandle(
        { nodePool, layers, layout, depthFor },
        {
          note,
          segment,
          onPointerDown: (event, endpoint, handlePoint) => {
            if (!primaryHandlePress(event)) return;
            let state = useEditorStore.getState();
            if (note.type === "hold" || !segment) state.setSelection([note.id]);
            else state = focusSkyAreaSegment(note, segment.id);
            if (!state.beginNoteEdit(note.type === "hold" ? "调整 Hold 时长" : "调整 SkyArea 时长")) return;
            pointerEditRef.current = {
              kind: "duration-resize",
              noteId: note.id,
              segmentId: note.type === "hold" ? undefined : segment?.id,
              layer: note.type === "hold" ? "ground" : "sky",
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
      chart: renderedChart,
      controlEventFocus,
      layers,
      nodePool,
      layout,
      selected,
      hoveredId,
      activeSkyAreaSegmentId,
      skyAreaMoveSegmentId: skyAreaMoveSegment,
      currentTimeUs,
      visibleEndUs,
      timing,
      depthFor,
      registerSelectionShape,
      bindNoteInteraction,
      renderWidthHandle,
      renderSkyAreaEndpointHandles,
      renderGroundWidthHandle,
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
      layout.viewport,
      depthFor,
      groundTimePointAtDepth,
      timeRangeStartUs,
      "范围起点",
      layers.palette.lane,
    );
    renderTimeRangeMarker(
      layers,
      layout.viewport,
      depthFor,
      groundTimePointAtDepth,
      timeRangeEndUs,
      "范围终点",
      layers.palette.skyEdge,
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
      skyAreaClickRef,
      selectionRegistry,
      handleRangePointer,
      placeAtPointer,
      onSelectionIntent,
      onSeek,
      onSkyAreaSegmentClick: (noteId, segmentId) => {
        const note = notesById.get(noteId);
        if (note && isSkyAreaNote(note)) selectSkyAreaSegment(note, segmentId);
      },
    });
    addJudgementScrubHandles(layers, layout, interactionController.beginScrub);
    const marqueeGraphic = createMarqueeGraphic(layers);
    interactionController.bindStage(app, marqueeGraphic);

    hostRef.current?.setAttribute("data-visible-end-us", String(visibleEndUs));
    hostRef.current?.setAttribute("data-visible-skyarea-segments", String(visibleSkyAreaSegments));
    hostRef.current?.setAttribute("data-active-width-handles", String(visibleWidthHandles));
    hostRef.current?.setAttribute("data-active-center-handles", String(visibleCenterHandles));
    hostRef.current?.setAttribute(
      "data-skyarea-selection-scope",
      selectedSkyArea ? (skyAreaMoveSegment ? "segment" : "whole") : "",
    );
    hostRef.current?.setAttribute("data-active-ground-width-handles", String(visibleGroundWidthHandles));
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
    hostRef.current?.setAttribute("data-camera-projection", PLAYFIELD.camera.projection);
    hostRef.current?.setAttribute("data-camera-gate-fit", PLAYFIELD.camera.gateFit);
    hostRef.current?.setAttribute("data-camera-effective-fov", String(effectiveVerticalFovDegrees(layout.viewport)));
    for (const [key, value] of Object.entries(layout.viewport)) {
      hostRef.current?.setAttribute(`data-playfield-${key}`, String(value));
    }
    const texture = hostRef.current?.querySelector<HTMLElement>(".workspace-atmosphere-texture");
    if (texture) texture.style.clipPath = `inset(${layout.viewport.y}px ${width - layout.viewport.x - layout.viewport.width}px ${height - layout.viewport.y - layout.viewport.height}px ${layout.viewport.x}px)`;
    const [sideOuter, sideInner] = groundLaneEdges(layout, 0, 0);
    hostRef.current?.setAttribute(
      "data-side-bank-angle",
      String(Math.atan2(
        Math.abs(sideOuter.y - sideInner.y),
        Math.abs(sideOuter.x - sideInner.x),
      ) * 180 / Math.PI),
    );
    hostRef.current?.setAttribute("data-ground-grid-visible", String(showGroundGrid));
    hostRef.current?.setAttribute("data-sky-grid-visible", String(showSkyGrid));
    hostRef.current?.setAttribute("data-sky-horizontal-grid-visible", String(skySnapEnabled));
    hostRef.current?.setAttribute("data-sky-horizontal-grid-lines", String(horizontalGridLines));
    hostRef.current?.setAttribute("data-control-event-focus", controlEventFocus);
    hostRef.current?.setAttribute("data-visible-control-events", String(renderedChart.events.length));
    hostRef.current?.setAttribute(
      "data-highlighted-layers",
      [highlightedGround ? "ground" : "", highlightedSky ? "sky" : ""].filter(Boolean).join(","),
    );
    hostRef.current?.setAttribute("data-scene-width", String(width));
    hostRef.current?.setAttribute("data-scene-height", String(height));
    hostRef.current?.setAttribute("data-scene-layout-version", String(sizeVersion));
    hostRef.current?.setAttribute("data-visible-index-notes", String(visibleObjects.notes.length));
    hostRef.current?.setAttribute("data-visible-index-events", String(visibleObjects.events.length));
    hostRef.current?.setAttribute("data-scene-node-count", String(visualsRef.current.size));
    hostRef.current?.setAttribute("data-visual-seed", visualTestConfig ? String(visualTestConfig.seed) : "");
    updatePerspectiveSurfaceTime(layers, currentTimeUs);
    hostRef.current?.setAttribute(
      "data-surface-mesh-count",
      String(layers.managedSurfaceMaterials.reduce((count, material) => count + material.meshCount, 0)),
    );
    recordPerformance("perspective-scene", performance.now() - sceneUpdateStartedAt);
    const publishReady = () => {
      if (sceneReadyGenerationRef.current !== readyGeneration) return;
      hostRef.current?.setAttribute(
        "data-frame-ready",
        `${sizeVersion}:${width}x${height}:${currentTimeUs}`,
      );
      hostRef.current?.setAttribute("data-scene-ready", "true");
    };
    if (layers.capabilities.renderer === "webgl") {
      const renderStartedAt = performance.now();
      app.render();
      recordPerformance("perspective-render", performance.now() - renderStartedAt);
      publishReady();
    } else {
      // Let the Canvas ticker settle one resize frame, then perform an explicit
      // render and publish only after that bitmap has reached a presentation
      // frame. Merely waiting for two RAF callbacks can still expose a cleared
      // backing store under sustained SwiftShader/GPU pressure.
      app.ticker.start();
      window.requestAnimationFrame(() => {
        app.ticker.stop();
        if (sceneReadyGenerationRef.current !== readyGeneration) return;
        const renderStartedAt = performance.now();
        app.render();
        recordPerformance("perspective-render", performance.now() - renderStartedAt);
        window.requestAnimationFrame(() => {
          publishReady();
        });
      });
    }
  }, [
    activeSkyAreaSegmentId,
    chart,
    skyAreaSegmentScopeId,
    controlEventFocus,
    currentTimeUs,
    hoveredId,
    onSelectionIntent,
    rendererReady,
    skySnapDenominator,
    skySnapEnabled,
    showGroundGrid,
    showSkyGrid,
    selectedIds,
    timeRangeEndUs,
    timeRangePhase,
    timeRangeStartUs,
    sizeVersion,
    snapSubdivision,
    timing,
    tool,
    trackSpeed,
    notesById,
    onSeek,
    visibilityIndex,
    visualTiming,
    visualTestConfig,
  ]);

  return (
    <div
      className="pixi-host perspective-editor"
      ref={hostRef}
      data-testid="perspective-editor"
      data-tool={tool}
      data-renderer={rendererKind}
      data-renderer-quality={rendererKind === "webgl" ? "high" : rendererKind === "canvas" ? "fallback" : "initializing"}
      role="application"
      tabIndex={0}
      onPointerDown={() => hostRef.current?.focus({ preventScroll: true })}
      aria-label="透视制谱区"
    >
      <div className="workspace-atmosphere-texture" aria-hidden="true" />
      {rendererError && <div className="renderer-error" role="alert">{rendererError}</div>}
    </div>
  );
}
