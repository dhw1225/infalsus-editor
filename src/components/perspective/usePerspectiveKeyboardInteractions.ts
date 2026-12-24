import { editorShortcutsBlocked } from "../../ui/focus";
import { useEffect, useRef } from "react";
import type { Graphics } from "pixi.js";
import {
  createPerspectiveLayout,
  viewportContains,
  groundLaneCoordinateWorldPoint,
  intersectPlayfieldPlane,
  projectTrackPoint,
  worldZToDepth,
  PLAYFIELD,
  isSkyAreaNote,
  selectionHorizontalMode,
  skyPoint,
  snapSubdivisionLabel,
  TIMELINE_MIN_TIME_US,
  TimingMap,
  VisualTimingMap,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import {
  playbackPositionUs,
} from "../../store/playbackPositionStore";
import type {
  KeyboardEdit,
  MarqueeSelection,
  MutableRef,
  PointerEdit,
} from "./perspectiveInteractionTypes";

interface UsePerspectiveKeyboardInteractionsOptions {
  hostRef: MutableRef<HTMLDivElement | null>;
  pointerEditRef: MutableRef<PointerEdit | null>;
  marqueeRef: MutableRef<MarqueeSelection | null>;
  marqueeGraphicRef: MutableRef<Graphics | null>;
  rendererReady: boolean;
  timing: TimingMap;
  onSeek: (timeUs: number) => void;
}

export function usePerspectiveKeyboardInteractions({
  hostRef,
  pointerEditRef,
  marqueeRef,
  marqueeGraphicRef,
  rendererReady,
  timing,
  onSeek,
}: UsePerspectiveKeyboardInteractionsOptions): void {
  const keyboardEditRef = useRef<KeyboardEdit | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (event: WheelEvent) => {
      const bounds = host.getBoundingClientRect();
      const viewport = createPerspectiveLayout(host.clientWidth, host.clientHeight).viewport;
      if (!viewportContains(viewport, event.clientX - bounds.left, event.clientY - bounds.top)) return;
      const state = useEditorStore.getState();
      if (state.playing || event.deltaY === 0) return;
      event.preventDefault();
      const direction = event.deltaY > 0 ? -1 : 1;
      const currentTimeUs = playbackPositionUs();
      const targetTimeUs = state.snapEnabled
        ? Math.max(
          TIMELINE_MIN_TIME_US,
          timing.adjacentGridTimeUs(
            currentTimeUs,
            event.shiftKey ? 1 : Math.max(1, state.snapSubdivision),
            direction,
          ),
        )
        : timing.timeAtBeat(
          timing.beatAt(currentTimeUs)
            + (event.shiftKey ? 1 : 1 / Math.max(1, state.snapSubdivision)) * direction,
        );
      onSeek(targetTimeUs);
      state.setStatusMessage(
        event.shiftKey ? "按整拍移动时间" : `按 ${snapSubdivisionLabel(state.snapSubdivision)} 移动时间`,
      );
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, [hostRef, onSeek, timing]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const preventContextMenu = (event: MouseEvent) => event.preventDefault();
    host.addEventListener("contextmenu", preventContextMenu);
    return () => host.removeEventListener("contextmenu", preventContextMenu);
  }, [hostRef]);

  useEffect(() => {
    if (!rendererReady) return;
    const isArrowKey = (key: string): key is KeyboardEdit["key"] => (
      key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown"
    );
    const isContinuous = (edit: KeyboardEdit) => (
      ((edit.key === "ArrowUp" || edit.key === "ArrowDown") && !edit.snapEnabled)
      || ((edit.key === "ArrowLeft" || edit.key === "ArrowRight")
        && edit.horizontalMode === "sky"
        && edit.skySnapDenominator === undefined)
    );
    const preview = (edit: KeyboardEdit, timestamp: number) => {
      const direction = edit.key === "ArrowUp" || edit.key === "ArrowRight" ? 1 : -1;
      let deltaTimeUs = 0;
      let horizontalDelta = 0;
      if (edit.key === "ArrowUp" || edit.key === "ArrowDown") {
        if (edit.snapEnabled) {
          deltaTimeUs = edit.timing.adjacentGridTimeUs(
            edit.anchorTimeUs,
            edit.subdivision,
            direction,
            edit.stepCount,
          ) - edit.anchorTimeUs;
        } else {
          const distance = 2 + Math.max(0, timestamp - edit.startedAt) * 0.18;
          const point = intersectPlayfieldPlane(edit.viewport,
            edit.viewport.x + edit.viewport.width / 2,
            edit.anchorScreenY - direction * distance, 0, edit.anchorHeight);
          if (!point) return;
          const targetDepth = worldZToDepth(point.z);
          deltaTimeUs = edit.visualTiming.timeAtDepth(
            edit.viewTimeUs,
            targetDepth,
            edit.trackSpeed,
          ) - edit.anchorTimeUs;
        }
      } else if (edit.horizontalMode === "ground") {
        horizontalDelta = direction * edit.stepCount;
      } else if (edit.horizontalMode === "sky" && edit.skySnapDenominator !== undefined) {
        horizontalDelta = direction * edit.stepCount / edit.skySnapDenominator;
      } else if (edit.horizontalMode === "sky") {
        const distance = 2 + Math.max(0, timestamp - edit.startedAt) * 0.18;
        horizontalDelta = direction * distance / edit.skyPixelWidth;
      }
      useEditorStore.getState().previewSelectionMove(deltaTimeUs, horizontalDelta);
    };
    const animate = (timestamp: number) => {
      const edit = keyboardEditRef.current;
      if (!edit) return;
      if (isContinuous(edit)) {
        preview(edit, timestamp);
      } else if (timestamp - edit.startedAt >= 300) {
        const stepCount = 2 + Math.floor((timestamp - edit.startedAt - 300) / 100);
        if (stepCount !== edit.stepCount) {
          edit.stepCount = stepCount;
          preview(edit, timestamp);
        }
      }
      edit.animationFrame = window.requestAnimationFrame(animate);
    };
    const finishKeyboardEdit = (cancel = false) => {
      const edit = keyboardEditRef.current;
      if (!edit) return;
      window.cancelAnimationFrame(edit.animationFrame);
      if (!cancel && isContinuous(edit)) preview(edit, performance.now());
      keyboardEditRef.current = null;
      if (cancel) useEditorStore.getState().cancelNoteEdit();
      else useEditorStore.getState().commitNoteEdit();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (editorShortcutsBlocked(event)) return;
      const target = event.target as HTMLElement | null;
      const editingText = target?.tagName === "INPUT"
        || target?.tagName === "TEXTAREA"
        || target?.tagName === "SELECT";
      if (event.key === "Escape") {
        if (keyboardEditRef.current) {
          event.preventDefault();
          finishKeyboardEdit(true);
        }
        if (pointerEditRef.current) {
          event.preventDefault();
          const hadGesture = pointerEditRef.current.kind !== "move" || pointerEditRef.current.started;
          pointerEditRef.current = null;
          if (hadGesture) useEditorStore.getState().cancelNoteEdit();
        }
        if (marqueeRef.current) {
          event.preventDefault();
          marqueeRef.current = null;
          marqueeGraphicRef.current?.clear();
        }
        return;
      }
      if (editingText || !isArrowKey(event.key)) return;
      event.preventDefault();
      if (event.repeat || keyboardEditRef.current || pointerEditRef.current) return;
      const state = useEditorStore.getState();
      if (state.playing) {
        state.setStatusMessage("请先暂停播放再移动按键");
        return;
      }
      if (state.selectedIds.length === 0 || !state.bundle || !state.activeDifficulty) return;
      const activeChart = state.bundle.charts[state.activeDifficulty];
      const selected = new Set(state.selectedIds);
      const selectedNotes = activeChart?.notes.filter((item) => selected.has(item.id)) ?? [];
      const selectedEvents = activeChart?.events.filter((item) => selected.has(item.id)) ?? [];
      const anchorNote = selectedNotes.find((item) => item.id === state.selectedIds[0]);
      const anchorEvent = selectedEvents.find((item) => item.id === state.selectedIds[0]);
      const anchor = anchorNote ?? anchorEvent;
      const host = hostRef.current;
      if (!activeChart || !anchor || !host) return;
      const horizontalMode = selectionHorizontalMode(selectedNotes, selectedEvents);
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && horizontalMode === "none") return;
      const anchorTimeUs = anchorNote
        ? isSkyAreaNote(anchorNote) ? anchorNote.segments[0]?.startUs : anchorNote.timeUs
        : anchorEvent!.timeUs;
      if (anchorTimeUs === undefined || !state.beginNoteEdit("方向键移动按键")) return;
      const keyboardTiming = new TimingMap(activeChart);
      const keyboardVisualTiming = new VisualTimingMap(activeChart);
      const layout = createPerspectiveLayout(host.clientWidth, host.clientHeight);
      const currentTimeUs = playbackPositionUs();
      const anchorDepth = keyboardVisualTiming.depthAt(anchorTimeUs, currentTimeUs, state.trackSpeed);
      const skyPixelWidth = Math.max(
        1,
        skyPoint(layout, 1, anchorDepth).x - skyPoint(layout, 0, anchorDepth).x,
      );
      const anchorHeight = anchorNote && (anchorNote.type === "tap" || anchorNote.type === "hold")
        ? groundLaneCoordinateWorldPoint(anchorNote.laneStart + anchorNote.laneSpan / 2).height
        : anchorNote ? PLAYFIELD.skyHeight : 0;
      const edit: KeyboardEdit = {
        key: event.key,
        horizontalMode,
        anchorTimeUs,
        snapEnabled: state.snapEnabled,
        subdivision: Math.max(1, state.snapSubdivision),
        skySnapDenominator: state.skySnapEnabled ? state.skySnapDenominator : undefined,
        startedAt: performance.now(),
        stepCount: 1,
        animationFrame: 0,
        viewTimeUs: currentTimeUs,
        trackSpeed: state.trackSpeed,
        anchorDepth,
        viewport: layout.viewport,
        anchorHeight,
        anchorScreenY: projectTrackPoint(layout, { x: 0, height: anchorHeight }, anchorDepth).y,
        skyPixelWidth,
        timing: keyboardTiming,
        visualTiming: keyboardVisualTiming,
      };
      keyboardEditRef.current = edit;
      preview(edit, edit.startedAt);
      edit.animationFrame = window.requestAnimationFrame(animate);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (keyboardEditRef.current?.key !== event.key) return;
      event.preventDefault();
      finishKeyboardEdit();
    };
    const onBlur = () => finishKeyboardEdit();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      finishKeyboardEdit(true);
    };
  }, [hostRef, marqueeGraphicRef, marqueeRef, pointerEditRef, rendererReady]);
}
