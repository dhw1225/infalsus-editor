import {
  FederatedPointerEvent,
  Graphics,
  Rectangle,
  type Application,
} from "pixi.js";
import {
  viewportContains,
  intersectPlayfieldPlane,
  worldZToDepth,
  PLAYFIELD,
  depthAtY,
  groundLaneCoordinatePoint,
  groundPositionAtScreen,
  groundTimePoint,
  laneAtX,
  skyPoint,
  skyPositionAtScreen,
  type ChartV1,
  type TimingMap,
  type VisualTimingMap,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import {
  playbackPositionUs,
} from "../../store/playbackPositionStore";
import type {
  MarqueeSelection,
  MutableRef,
  PointerEdit,
  SkyAreaClick,
} from "./perspectiveInteractionTypes";
import type { PerspectiveSelectionRegistry } from "./perspectiveSelection";
import { updateMarqueeGraphic } from "./perspectiveFeedbackRenderer";

/** SKY ratio of a screen x at a depth; not clamped, so drag offsets beyond the track still count. */
export function skyRatioAtScreenX(
  layout: ReturnType<typeof import("../../core").createPerspectiveLayout>,
  x: number,
  depth: number,
): number {
  const left = skyPoint(layout, 0, depth).x;
  const right = skyPoint(layout, 1, depth).x;
  return (x - left) / Math.max(1, right - left);
}

interface PerspectiveInteractionControllerOptions {
  chart: ChartV1;
  layout: ReturnType<typeof import("../../core").createPerspectiveLayout>;
  width: number;
  height: number;
  currentTimeUs: number;
  trackSpeed: number;
  timing: TimingMap;
  visualTiming: VisualTimingMap;
  depthFor: (timeUs: number) => number;
  scrubRef: MutableRef<{ startY: number; startTimeUs: number; layer: "ground" | "sky" } | null>;
  pointerEditRef: MutableRef<PointerEdit | null>;
  marqueeRef: MutableRef<MarqueeSelection | null>;
  marqueeGraphicRef: MutableRef<Graphics | null>;
  skyAreaClickRef: MutableRef<SkyAreaClick | null>;
  selectionRegistry: PerspectiveSelectionRegistry;
  handleRangePointer: (event: FederatedPointerEvent, fallbackTimeUs?: number) => boolean;
  placeAtPointer: (event: FederatedPointerEvent) => boolean;
  onSelectionIntent: () => void;
  onSeek: (timeUs: number) => void;
  onSkyAreaSegmentClick: (noteId: string, segmentId: string) => void;
}

export class PerspectiveInteractionController {
  constructor(private readonly options: PerspectiveInteractionControllerOptions) {}

  readonly beginScrub = (event: FederatedPointerEvent, layer: "ground" | "sky" = "ground"): void => {
    if (useEditorStore.getState().playing) return;
    event.stopPropagation();
    this.options.scrubRef.current = {
      startY: event.global.y,
      layer,
      startTimeUs: playbackPositionUs(),
    };
  };

  bindStage(app: Application, marqueeGraphic: Graphics): void {
    for (const event of ["pointermove", "pointerup", "pointerupoutside", "pointercancel", "pointerdown"] as const) {
      app.stage.removeAllListeners(event);
    }
    const {
      chart,
      currentTimeUs,
      depthFor,
      handleRangePointer,
      height,
      layout,
      marqueeGraphicRef,
      marqueeRef,
      onSelectionIntent,
      onSeek,
      onSkyAreaSegmentClick,
      placeAtPointer,
      pointerEditRef,
      scrubRef,
      selectionRegistry,
      skyAreaClickRef,
      timing,
      trackSpeed,
      visualTiming,
      width,
    } = this.options;
    marqueeGraphicRef.current = marqueeGraphic;

    const finishScrub = () => {
      if (!scrubRef.current) return;
      scrubRef.current = null;
      const state = useEditorStore.getState();
      if (state.snapEnabled) {
        onSeek(timing.snapTimeUs(playbackPositionUs(), state.snapSubdivision));
      }
      state.setStatusMessage("已定位编辑时间");
    };
    const finishMarquee = () => {
      const marquee = marqueeRef.current;
      if (!marquee) return;
      marqueeRef.current = null;
      marqueeGraphic.clear();
      const state = useEditorStore.getState();
      if (!marquee.started) {
        if (!marquee.additive) state.setSelection([]);
        return;
      }
      const rectangle = {
        left: Math.min(marquee.startX, marquee.currentX),
        top: Math.min(marquee.startY, marquee.currentY),
        right: Math.max(marquee.startX, marquee.currentX),
        bottom: Math.max(marquee.startY, marquee.currentY),
      };
      const hitIds = selectionRegistry.intersectingIds(
        [...chart.notes, ...chart.events].map((item) => item.id),
        rectangle,
      );
      const nextIds = marquee.additive
        ? [...new Set([...state.selectedIds, ...hitIds])]
        : hitIds;
      state.setSelection(nextIds);
      state.setStatusMessage(`已选择 ${nextIds.length} 个对象`);
    };
    const finishPointerEdit = (cancel = false) => {
      const edit = pointerEditRef.current;
      if (!edit) return;
      pointerEditRef.current = null;
      const state = useEditorStore.getState();
      if (cancel) state.cancelNoteEdit();
      else if (edit.kind !== "move" || edit.started) state.commitNoteEdit();
      if (edit.kind !== "move" || !edit.skyAreaPress) return;
      const press = edit.skyAreaPress;
      // Only a completed click can start a double-click; a drag or cancel never does.
      if (cancel || edit.started) {
        skyAreaClickRef.current = null;
        return;
      }
      if (press.selectsSegmentOnClick) onSkyAreaSegmentClick(press.noteId, press.segmentId);
      skyAreaClickRef.current = press.doubleClick
        ? null
        : { noteId: press.noteId, atMs: press.pressedAtMs, x: edit.startX, y: edit.startY };
    };

    app.stage.removeAllListeners();
    app.stage.eventMode = "static";
    app.stage.hitArea = new Rectangle(0, 0, width, height);
    app.stage.on("pointermove", (event: FederatedPointerEvent) => {
      const scrub = scrubRef.current;
      if (scrub) {
        const judgeY = scrub.layer === "sky" ? layout.skyJudgeY : layout.groundJudgeY;
        const point = intersectPlayfieldPlane(layout.viewport, layout.centerX,
          judgeY + event.global.y - scrub.startY, 0, scrub.layer === "sky" ? PLAYFIELD.skyHeight : 0);
        if (!point) return;
        const depth = worldZToDepth(point.z);
        onSeek(
          visualTiming.timeAtDepth(scrub.startTimeUs, depth, trackSpeed),
        );
        return;
      }
      const marquee = marqueeRef.current;
      if (marquee) {
        marquee.currentX = event.global.x;
        marquee.currentY = event.global.y;
        marquee.started = marquee.started
          || Math.hypot(marquee.currentX - marquee.startX, marquee.currentY - marquee.startY) >= 4;
        updateMarqueeGraphic(marqueeGraphic, marquee);
        return;
      }
      const edit = pointerEditRef.current;
      if (!edit) return;
      const state = useEditorStore.getState();
      if (edit.kind === "duration-resize") {
        const pointerDepth = depthAtY(layout, edit.layer, event.global.y + edit.pointerOffsetY);
        if (pointerDepth === undefined) return;
        const rawEndUs = visualTiming.timeAtDepth(currentTimeUs, pointerDepth, trackSpeed);
        const targetEndUs = state.snapEnabled
          ? timing.snapTimeUs(rawEndUs, state.snapSubdivision)
          : Math.round(rawEndUs);
        if (edit.segmentId === undefined) state.previewHoldEnd(edit.noteId, targetEndUs);
        else state.previewSkyAreaSegmentEnd(edit.noteId, edit.segmentId, targetEndUs);
        return;
      }
      if (edit.kind === "ground-resize") {
        const depth = depthFor(edit.anchorTimeUs);
        const position = groundPositionAtScreen(layout, event.global.x, groundTimePoint(layout, depth).y);
        const requestedBoundary = position?.laneCoordinate
          ?? (event.global.x < groundLaneCoordinatePoint(layout, 1, depth).x ? 1 : 5);
        state.previewGroundResize(edit.noteId, edit.edge, requestedBoundary);
        return;
      }
      if (edit.kind === "resize") {
        const ratio = skyRatioAtScreenX(layout, event.global.x, depthFor(edit.anchorTimeUs));
        state.previewSkyResize(edit.noteId, edit.edge, Math.min(1, Math.max(0, ratio)), edit.target);
        return;
      }
      if (edit.kind === "sky-center") {
        const ratio = skyRatioAtScreenX(layout, event.global.x, depthFor(edit.anchorTimeUs));
        state.previewSkyAreaCenter(edit.noteId, edit.target, ratio - edit.startRatio);
        return;
      }
      if (!edit.started && Math.hypot(event.global.x - edit.startX, event.global.y - edit.startY) < 4) return;
      if (!edit.started) {
        if (!state.beginNoteEdit("移动按键")) return;
        edit.started = true;
      }
      const groundPosition = edit.layer === "ground"
        ? groundPositionAtScreen(layout, event.global.x, event.global.y)
        : undefined;
      const skyPosition = edit.layer === "sky"
        ? skyPositionAtScreen(layout, event.global.x, event.global.y)
        : undefined;
      const eventDepth = edit.layer === "event" || edit.layer === "lane-event"
        ? depthAtY(layout, "ground", event.global.y)
        : undefined;
      const position = groundPosition ?? skyPosition;
      const pointerDepth = position?.depth ?? eventDepth;
      if (pointerDepth === undefined) return;
      const startPointerTimeUs = visualTiming.timeAtDepth(currentTimeUs, edit.startDepth, trackSpeed);
      const pointerTimeUs = visualTiming.timeAtDepth(currentTimeUs, pointerDepth, trackSpeed);
      const rawTargetTimeUs = edit.anchorTimeUs + pointerTimeUs - startPointerTimeUs;
      const targetTimeUs = state.snapEnabled
        ? timing.snapTimeUs(rawTargetTimeUs, state.snapSubdivision)
        : rawTargetTimeUs;
      const lanePosition = edit.layer === "lane-event"
        ? laneAtX(layout, event.global.x, pointerDepth)
          ?? (event.global.x < layout.centerX ? 0 : 5)
        : undefined;
      // A segment of a SkyArea chain keeps its time, so the pointer's SKY ratio is read at the
      // depth where the drag started rather than at the pointer's current depth.
      const segmentScoped = edit.layer === "sky"
        && useEditorStore.getState().noteEditGesture?.skyAreaSegmentId !== undefined;
      const horizontal = segmentScoped
        ? skyRatioAtScreenX(layout, event.global.x, edit.startDepth)
        : groundPosition?.laneCoordinate
          ?? skyPosition?.ratio
          ?? lanePosition
          ?? edit.startHorizontal;
      state.previewSelectionMove(
        targetTimeUs - edit.anchorTimeUs,
        horizontal - edit.startHorizontal,
      );
    });
    app.stage.on("pointerup", () => {
      finishScrub();
      finishMarquee();
      finishPointerEdit();
    });
    app.stage.on("pointerupoutside", () => {
      finishScrub();
      finishMarquee();
      finishPointerEdit();
    });
    app.stage.on("pointercancel", () => {
      finishScrub();
      marqueeRef.current = null;
      marqueeGraphic.clear();
      finishPointerEdit(true);
    });
    app.stage.on("pointerdown", (event: FederatedPointerEvent) => {
      if (!viewportContains(layout.viewport, event.global.x, event.global.y)) return;
      const state = useEditorStore.getState();
      if (state.tool === "time-range") {
        handleRangePointer(event);
        return;
      }
      if (event.button === 2) {
        onSelectionIntent();
        placeAtPointer(event);
        return;
      }
      if (event.button !== 0) return;
      if (state.tool === "select") {
        onSelectionIntent();
        marqueeRef.current = {
          startX: event.global.x,
          startY: event.global.y,
          currentX: event.global.x,
          currentY: event.global.y,
          additive: event.ctrlKey,
          started: false,
        };
        return;
      }
      onSelectionIntent();
      placeAtPointer(event);
    });
  }
}
