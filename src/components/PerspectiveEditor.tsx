import { useEffect, useMemo, useRef, useState } from "react";
import "pixi.js/unsafe-eval";
import {
  Application,
  Container,
  FederatedPointerEvent,
  FillGradient,
  Graphics,
  Rectangle,
  Text,
} from "pixi.js";
import {
  createPerspectiveLayout,
  createFlickVisualShape,
  depthAtY,
  disabledLaneIntervals,
  skyAreaJoinSpans,
  formatMilliseconds,
  skyAreaBoundsAt,
  groundBoundaryPoint,
  groundLaneCoordinatePoint,
  groundLaneTimePoint,
  groundPositionAtScreen,
  groundSpanPoints,
  groundTimePoint,
  laneAtX,
  isSkyAreaNote,
  noteSamples,
  rationalToNumber,
  rectangleIntersectsPolygon,
  selectionHorizontalMode,
  skyJudgementPoint,
  skyPoint,
  skyPositionAtScreen,
  snapSubdivisionLabel,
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

const THEME = {
  background: 0x050912,
  floorNear: 0x0b2536,
  floorFar: 0x07111e,
  floorInset: 0x102f42,
  lane: 0x56c7ee,
  laneDim: 0x28627d,
  leftSideNear: 0x3c326d,
  leftSideFar: 0x17152e,
  leftEdge: 0xc4a5ff,
  rightSideNear: 0x5a1f38,
  rightSideFar: 0x21101e,
  rightEdge: 0xff7f9d,
  skyNear: 0x3f4d99,
  skyFar: 0x17152e,
  skyEdge: 0xb58aff,
  subdivision: 0x376079,
  beat: 0x6da3b9,
  measure: 0xc4eaff,
  tapBody: 0x76cfe9,
  tapCore: 0xdaf8ff,
  hold: 0x45c9f1,
  holdCore: 0xf4ffff,
  flickLeft: 0xb884ff,
  flickRight: 0x73efb4,
  skyArea: 0xc3acff,
  skyAreaEdge: 0xf8efff,
  skyAreaGlow: 0x7247e1,
  tempo: 0xff668e,
  scroll: 0xffa55e,
  laneEvent: 0x84e0ff,
  surfaceGround: 0x2b9dcc,
  surfaceGroundEdge: 0x73dfff,
  surfaceSky: 0x8874df,
  surfaceSkyEdge: 0xd1c4ff,
  selected: 0xffffff,
  hovered: 0x91efff,
} as const;

interface EditorLayers {
  track: Container;
  surfaceHighlight: Container;
  grid: Container;
  bodies: Container;
  skyArea: Container;
  notes: Container;
  events: Container;
  edit: Container;
  overlay: Container;
}

interface VisualNode {
  key: string;
  objectId: string;
  kind: string;
  container: Container;
  glow: Graphics;
  body: Graphics;
  detail: Graphics;
  interaction: Graphics;
  edit: Graphics;
}

interface ObjectPointerEdit {
  kind: "move";
  layer: "ground" | "sky" | "event" | "lane-event";
  startX: number;
  startY: number;
  startDepth: number;
  startHorizontal: number;
  anchorTimeUs: number;
  started: boolean;
}

interface ResizePointerEdit {
  kind: "resize";
  noteId: string;
  edge: "left" | "right";
  anchorTimeUs: number;
  segmentId?: string;
  endpoint?: "start" | "end";
}

interface DurationResizePointerEdit {
  kind: "duration-resize";
  noteId: string;
  segmentId: string;
  pointerOffsetY: number;
}

type PointerEdit = ObjectPointerEdit | ResizePointerEdit | DurationResizePointerEdit;

interface MarqueeSelection {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  additive: boolean;
  started: boolean;
}

interface KeyboardEdit {
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
  horizontalMode: "ground" | "sky" | "none";
  anchorTimeUs: number;
  snapEnabled: boolean;
  subdivision: number;
  startedAt: number;
  stepCount: number;
  animationFrame: number;
  viewTimeUs: number;
  trackSpeed: number;
  anchorDepth: number;
  trackPixelHeight: number;
  skyPixelWidth: number;
  timing: TimingMap;
  visualTiming: VisualTimingMap;
}

function clearLayer(layer: Container): void {
  layer.removeChildren().forEach((child) => child.destroy({ children: true }));
}

function flatten(points: PerspectivePoint[]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

function addText(
  layer: Container,
  text: string,
  x: number,
  y: number,
  size = 10,
  color = 0x8e9bb5,
): void {
  const label = new Text({
    text,
    style: {
      fill: color,
      fontFamily: "Segoe UI, Microsoft YaHei UI, sans-serif",
      fontSize: size,
      fontWeight: "600",
    },
  });
  label.position.set(x, y);
  layer.addChild(label);
}

function addEventLabel(
  layer: Container,
  text: string,
  x: number,
  timeY: number,
  color: number,
): void {
  const label = new Text({
    text,
    style: {
      fill: color,
      fontFamily: "Segoe UI, Microsoft YaHei UI, sans-serif",
      fontSize: 8,
      fontWeight: "700",
      stroke: { color: THEME.background, width: 3 },
    },
  });
  const placeAbove = timeY >= 22;
  label.anchor.set(0.5, placeAbove ? 1 : 0);
  label.position.set(x, timeY + (placeAbove ? -10 : 10));
  label.eventMode = "none";
  layer.addChild(label);
}

function inView(depth: number): boolean {
  return depth >= 0 && depth <= 1;
}

function groundRibbon(
  layout: ReturnType<typeof createPerspectiveLayout>,
  laneStart: number,
  laneSpan: number,
  nearDepth: number,
  farDepth: number,
): PerspectivePoint[] {
  return [
    ...groundSpanPoints(layout, laneStart, laneSpan, nearDepth),
    ...groundSpanPoints(layout, laneStart, laneSpan, farDepth).reverse(),
  ];
}

function line(graphic: Graphics, points: PerspectivePoint[]): Graphics {
  if (points.length === 0) return graphic;
  graphic.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    graphic.lineTo(points[index].x, points[index].y);
  }
  return graphic;
}

function makeGradient(start: number, end: number): FillGradient {
  return new FillGradient({
    type: "linear",
    start: { x: 0, y: 1 },
    end: { x: 0, y: 0 },
    colorStops: [
      { offset: 0, color: start },
      { offset: 1, color: end },
    ],
    textureSpace: "local",
  });
}

export function PerspectiveEditor({
  chart,
  onSelectionIntent,
}: {
  chart: ChartV1;
  onSelectionIntent: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const layersRef = useRef<EditorLayers | null>(null);
  const visualsRef = useRef(new Map<string, VisualNode>());
  const gradientsRef = useRef<FillGradient[]>([]);
  const scrubRef = useRef<{ startY: number; startTimeUs: number } | null>(null);
  const pointerEditRef = useRef<PointerEdit | null>(null);
  const keyboardEditRef = useRef<KeyboardEdit | null>(null);
  const marqueeRef = useRef<MarqueeSelection | null>(null);
  const marqueeGraphicRef = useRef<Graphics | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const [rendererKind, setRendererKind] = useState<"webgl" | "canvas">();
  const [rendererError, setRendererError] = useState<string>();
  const [sizeVersion, setSizeVersion] = useState(0);
  const [hoveredId, setHoveredId] = useState<string>();
  const currentTimeUs = useEditorStore((state) => state.currentTimeUs);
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
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const visualTiming = useMemo(() => new VisualTimingMap(chart), [chart]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let activeApp: Application | null = null;
    const observer = new ResizeObserver(() => setSizeVersion((value) => value + 1));
    observer.observe(host);
    const destroyApp = (app: Application) => {
      try {
        app.destroy(true, { children: true });
      } catch {
        // A renderer can fail during initialization before it has a complete teardown path.
      }
    };
    const initialize = async () => {
      let lastError: unknown;
      for (const preference of ["webgl", "canvas"] as const) {
        const app = new Application();
        try {
          await app.init({
            resizeTo: host,
            preference: [preference],
            antialias: true,
            backgroundColor: THEME.background,
            resolution: window.devicePixelRatio,
            autoDensity: true,
          });
          if (disposed) {
            destroyApp(app);
            return;
          }
          const layers: EditorLayers = {
            track: new Container(),
            surfaceHighlight: new Container(),
            grid: new Container(),
            bodies: new Container(),
            skyArea: new Container(),
            notes: new Container(),
            events: new Container(),
            edit: new Container(),
            overlay: new Container(),
          };
          app.stage.addChild(
            layers.track,
            layers.surfaceHighlight,
            layers.grid,
            layers.bodies,
            layers.skyArea,
            layers.notes,
            layers.events,
            layers.edit,
            layers.overlay,
          );
          host.appendChild(app.canvas);
          activeApp = app;
          appRef.current = app;
          layersRef.current = layers;
          setRendererKind(preference);
          setRendererError(undefined);
          if (preference === "canvas") {
            useEditorStore.getState().setStatusMessage("WebGL 预览不可用，已切换到 Canvas 渲染器");
          }
          setRendererReady(true);
          setSizeVersion((value) => value + 1);
          return;
        } catch (error) {
          lastError = error;
          destroyApp(app);
        }
      }
      if (disposed) return;
      const detail = lastError instanceof Error ? lastError.message : String(lastError);
      const message = `透视预览初始化失败：${detail}`;
      setRendererError(message);
      useEditorStore.getState().setStatusMessage(message);
    };
    void initialize();
    return () => {
      disposed = true;
      observer.disconnect();
      visualsRef.current.clear();
      gradientsRef.current.forEach((gradient) => gradient.destroy());
      gradientsRef.current = [];
      appRef.current = null;
      layersRef.current = null;
      if (activeApp) destroyApp(activeApp);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (event: WheelEvent) => {
      const state = useEditorStore.getState();
      if (state.playing || event.deltaY === 0) return;
      event.preventDefault();
      const beatStep = event.shiftKey ? 1 : 1 / Math.max(1, state.snapSubdivision);
      const direction = event.deltaY > 0 ? -1 : 1;
      const targetBeat = timing.beatAt(state.currentTimeUs) + beatStep * direction;
      state.setCurrentTimeUs(timing.timeAtBeat(targetBeat));
      state.setStatusMessage(
        event.shiftKey ? "按整拍移动时间" : `按 ${snapSubdivisionLabel(state.snapSubdivision)} 移动时间`,
      );
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, [timing]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const preventContextMenu = (event: MouseEvent) => event.preventDefault();
    host.addEventListener("contextmenu", preventContextMenu);
    return () => host.removeEventListener("contextmenu", preventContextMenu);
  }, []);

  useEffect(() => {
    if (!rendererReady) return;
    const isArrowKey = (key: string): key is KeyboardEdit["key"] => (
      key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown"
    );
    const isContinuous = (edit: KeyboardEdit) => (
      ((edit.key === "ArrowUp" || edit.key === "ArrowDown") && !edit.snapEnabled)
      || ((edit.key === "ArrowLeft" || edit.key === "ArrowRight")
        && edit.horizontalMode === "sky")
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
          const targetDepth = edit.anchorDepth + direction * distance / edit.trackPixelHeight;
          deltaTimeUs = edit.visualTiming.timeAtDepth(
            edit.viewTimeUs,
            targetDepth,
            edit.trackSpeed,
          ) - edit.anchorTimeUs;
        }
      } else if (edit.horizontalMode === "ground") {
        horizontalDelta = direction * edit.stepCount;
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
      const app = appRef.current;
      if (!activeChart || !anchor || !app) return;
      const horizontalMode = selectionHorizontalMode(selectedNotes, selectedEvents);
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && horizontalMode === "none") return;
      const anchorTimeUs = anchorNote
        ? isSkyAreaNote(anchorNote) ? anchorNote.segments[0]?.startUs : anchorNote.timeUs
        : anchorEvent!.timeUs;
      if (anchorTimeUs === undefined || !state.beginNoteEdit("方向键移动按键")) return;
      const keyboardTiming = new TimingMap(activeChart);
      const keyboardVisualTiming = new VisualTimingMap(activeChart);
      const layout = createPerspectiveLayout(app.screen.width, app.screen.height);
      const anchorDepth = keyboardVisualTiming.depthAt(anchorTimeUs, state.currentTimeUs, state.trackSpeed);
      const skyPixelWidth = Math.max(
        1,
        skyPoint(layout, 1, anchorDepth).x - skyPoint(layout, 0, anchorDepth).x,
      );
      const edit: KeyboardEdit = {
        key: event.key,
        horizontalMode,
        anchorTimeUs,
        snapEnabled: state.snapEnabled,
        subdivision: Math.max(1, state.snapSubdivision),
        startedAt: performance.now(),
        stepCount: 1,
        animationFrame: 0,
        viewTimeUs: state.currentTimeUs,
        trackSpeed: state.trackSpeed,
        anchorDepth,
        trackPixelHeight: Math.max(1, layout.groundJudgeY - layout.farGroundY),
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
  }, [rendererReady]);

  // The calibrated track is static while playing and is rebuilt only after a resize.
  useEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    if (!app || !layers || !rendererReady || app.screen.width <= 0 || app.screen.height <= 0) return;
    clearLayer(layers.track);
    gradientsRef.current.forEach((gradient) => gradient.destroy());
    gradientsRef.current = [];
    const layout = createPerspectiveLayout(app.screen.width, app.screen.height);
    const floorGradient = makeGradient(THEME.floorNear, THEME.floorFar);
    const leftGradient = makeGradient(THEME.leftSideNear, THEME.leftSideFar);
    const rightGradient = makeGradient(THEME.rightSideNear, THEME.rightSideFar);
    const skyGradient = makeGradient(THEME.skyNear, THEME.skyFar);
    gradientsRef.current.push(floorGradient, leftGradient, rightGradient, skyGradient);

    for (let lane = 1; lane <= 4; lane += 1) {
      const polygon = groundRibbon(layout, lane, 1, 0, 1);
      const floor = new Graphics().poly(flatten(polygon)).fill(floorGradient);
      floor.stroke({ color: THEME.floorInset, alpha: 0.9, width: 1 });
      layers.track.addChild(floor);
    }
    const leftSide = new Graphics().poly(flatten(groundRibbon(layout, 0, 1, 0, 1)))
      .fill(leftGradient)
      .stroke({ color: THEME.leftEdge, alpha: 0.75, width: 1.4 });
    const rightSide = new Graphics().poly(flatten(groundRibbon(layout, 5, 1, 0, 1)))
      .fill(rightGradient)
      .stroke({ color: THEME.rightEdge, alpha: 0.75, width: 1.4 });
    layers.track.addChild(leftSide, rightSide);

    const longitudinal = new Graphics();
    for (let boundary = 1; boundary <= 5; boundary += 1) {
      line(longitudinal, [
        groundBoundaryPoint(layout, boundary, 0),
        groundBoundaryPoint(layout, boundary, 1),
      ]);
    }
    for (const coordinate of [0.2, 0.4, 0.6, 0.8, 5.2, 5.4, 5.6, 5.8]) {
      line(longitudinal, [
        groundLaneCoordinatePoint(layout, coordinate, 0),
        groundLaneCoordinatePoint(layout, coordinate, 1),
      ]);
    }
    longitudinal.stroke({ color: THEME.laneDim, alpha: 0.74, width: 1 });
    layers.track.addChild(longitudinal);

    const skyPlane = new Graphics().poly(flatten([
      skyPoint(layout, 0, 0),
      skyPoint(layout, 1, 0),
      skyPoint(layout, 1, 1),
      skyPoint(layout, 0, 1),
    ])).fill({ fill: skyGradient, alpha: 0.18 });
    skyPlane.stroke({ color: THEME.skyEdge, alpha: 0.26, width: 1.2 });
    layers.track.addChild(skyPlane);

    const frontGlow = new Graphics();
    const frontCore = new Graphics();
    const leftFront = [groundBoundaryPoint(layout, 0, 0), groundBoundaryPoint(layout, 1, 0)];
    const mainFront = [groundBoundaryPoint(layout, 1, 0), groundBoundaryPoint(layout, 5, 0)];
    const rightFront = [groundBoundaryPoint(layout, 5, 0), groundBoundaryPoint(layout, 6, 0)];
    line(frontGlow, leftFront).stroke({ color: THEME.leftEdge, alpha: 0.3, width: 10 });
    line(frontGlow, mainFront).stroke({ color: THEME.lane, alpha: 0.32, width: 10 });
    line(frontGlow, rightFront).stroke({ color: THEME.rightEdge, alpha: 0.3, width: 10 });
    line(frontCore, leftFront).stroke({ color: THEME.leftEdge, alpha: 1, width: 3 });
    line(frontCore, mainFront).stroke({ color: 0x9ff5ff, alpha: 1, width: 3 });
    line(frontCore, rightFront).stroke({ color: THEME.rightEdge, alpha: 1, width: 3 });
    layers.track.addChild(frontGlow, frontCore);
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
    const addSurfaceHighlight = (
      polygon: PerspectivePoint[],
      fillColor: number,
      fillAlpha: number,
      edgeColor: number,
      edgeAlpha: number,
    ) => {
      const highlight = new Graphics()
        .poly(flatten(polygon))
        .fill({ color: fillColor, alpha: fillAlpha })
        .stroke({ color: edgeColor, alpha: edgeAlpha, width: 1 });
      highlight.eventMode = "none";
      layers.surfaceHighlight.addChild(highlight);
    };
    if (highlightedGround) {
      addSurfaceHighlight(
        groundRibbon(layout, 0, 1, 0, 1),
        THEME.surfaceGround,
        0.15,
        THEME.leftEdge,
        0.36,
      );
      addSurfaceHighlight(
        groundRibbon(layout, 1, 4, 0, 1),
        THEME.surfaceGround,
        0.195,
        THEME.surfaceGroundEdge,
        0.42,
      );
      addSurfaceHighlight(
        groundRibbon(layout, 5, 1, 0, 1),
        THEME.surfaceGround,
        0.15,
        THEME.rightEdge,
        0.36,
      );
    }
    if (highlightedSky) {
      addSurfaceHighlight(
        [
          skyPoint(layout, 0, 0),
          skyPoint(layout, 1, 0),
          skyPoint(layout, 1, 1),
          skyPoint(layout, 0, 1),
        ],
        THEME.surfaceSky,
        0.225,
        THEME.surfaceSkyEdge,
        0.48,
      );
    }
    const visibleKeys = new Set<string>();
    const selectableShapes = new Map<string, PerspectivePoint[][]>();
    const registerSelectionShape = (id: string, polygon: PerspectivePoint[]) => {
      const shapes = selectableShapes.get(id) ?? [];
      shapes.push(polygon);
      selectableShapes.set(id, shapes);
    };
    const visibleEndUs = visualTiming.timeAtDepth(currentTimeUs, 1, trackSpeed);
    const pulse = playing ? 0.86 + Math.sin(currentTimeUs / 120_000) * 0.12 : 0.94;
    let visibleSkyAreaSegments = 0;
    let visibleWidthHandles = 0;
    let visibleDurationHandles = 0;
    let activeDurationHandle: PerspectivePoint | undefined;
    let visibleNoteHeads = 0;
    const depthFor = (timeUs: number) => visualTiming.depthAt(timeUs, currentTimeUs, trackSpeed);

    const rangeTimeAtPointer = (event: FederatedPointerEvent): number | undefined => {
      const state = useEditorStore.getState();
      const groundPosition = groundPositionAtScreen(layout, event.global.x, event.global.y);
      const skyPosition = skyPositionAtScreen(layout, event.global.x, event.global.y);
      const depth = groundPosition?.depth ?? skyPosition?.depth;
      if (depth === undefined) return undefined;
      const rawTimeUs = visualTiming.timeAtDepth(state.currentTimeUs, depth, state.trackSpeed);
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
        const rawTimeUs = visualTiming.timeAtDepth(state.currentTimeUs, position.depth, state.trackSpeed);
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
        const rawTimeUs = visualTiming.timeAtDepth(state.currentTimeUs, position.depth, state.trackSpeed);
        state.addAt(
          state.snapEnabled ? timing.snapTimeUs(rawTimeUs, state.snapSubdivision) : rawTimeUs,
          position.lane,
        );
        return true;
      }
      return false;
    };

    const acquire = (
      key: string,
      objectId: string,
      kind: string,
      parent: Container,
      label: string,
    ): VisualNode => {
      visibleKeys.add(key);
      let node = visualsRef.current.get(key);
      if (!node || node.kind !== kind) {
        node?.container.destroy({ children: true });
        const container = new Container();
        const glow = new Graphics();
        const body = new Graphics();
        const detail = new Graphics();
        const interaction = new Graphics();
        const edit = new Graphics();
        container.addChild(glow, body, detail, interaction, edit);
        interaction.eventMode = "static";
        interaction.cursor = "pointer";
        node = { key, objectId, kind, container, glow, body, detail, interaction, edit };
        visualsRef.current.set(key, node);
      }
      if (node.container.parent !== parent) parent.addChild(node.container);
      node.glow.clear();
      node.body.clear();
      node.detail.clear();
      node.interaction.clear();
      node.edit.clear();
      node.interaction.removeAllListeners();
      node.interaction.eventMode = "static";
      node.interaction.cursor = "pointer";
      return node;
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

    const decorateSelection = (node: VisualNode, points: PerspectivePoint[], closed = true) => {
      if (hoveredId !== node.objectId && !selected.has(node.objectId)) return;
      if (closed) node.edit.poly(flatten(points));
      else line(node.edit, points);
      node.edit.stroke({
        color: selected.has(node.objectId) ? THEME.selected : THEME.hovered,
        alpha: selected.has(node.objectId) ? 0.98 : 0.78,
        width: selected.has(node.objectId) ? 2.2 : 1.4,
      });
    };

    const renderWidthHandle = (
      key: string,
      note: FlickNote | SkyAreaNote,
      ratio: number,
      timeUs: number,
      edge: "left" | "right",
      segmentId?: string,
      endpoint?: "start" | "end",
    ) => {
      const depth = depthFor(timeUs);
      if (!inView(depth)) return;
      const point = skyPoint(layout, ratio, depth);
      const node = acquire(key, note.id, "width-handle", layers.edit, "宽度手柄");
      visibleWidthHandles += 1;
      node.body.roundRect(point.x - 2.5, point.y - 8, 5, 16, 2.5)
        .fill({ color: THEME.selected, alpha: 0.96 })
        .stroke({ color: THEME.hovered, alpha: 0.95, width: 1.2 });
      node.interaction.roundRect(point.x - 8, point.y - 13, 16, 26, 5)
        .fill({ color: 0xffffff, alpha: 0.001 });
      node.interaction.cursor = "ew-resize";
      node.interaction.on("pointerdown", (event: FederatedPointerEvent) => {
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
      });
    };

    const renderDurationHandle = (
      note: SkyAreaNote,
      segment: SkyAreaSegment,
    ) => {
      const depth = depthFor(segment.endUs);
      if (!inView(depth)) return;
      const endpoint = skyPoint(layout, rationalToNumber(segment.end.center), depth);
      const point = { x: endpoint.x, y: endpoint.y - 18 };
      activeDurationHandle = point;
      const node = acquire(
        `${note.id}:duration:${segment.id}`,
        note.id,
        "duration-handle",
        layers.edit,
        "时长手柄",
      );
      visibleDurationHandles += 1;
      line(node.detail, [endpoint, point])
        .stroke({ color: THEME.selected, alpha: 0.9, width: 1.5 });
      node.body.poly([
        point.x, point.y - 7,
        point.x + 7, point.y,
        point.x, point.y + 7,
        point.x - 7, point.y,
      ])
        .fill({ color: THEME.selected, alpha: 0.98 })
        .stroke({ color: THEME.skyAreaEdge, alpha: 0.98, width: 1.4 });
      node.interaction.circle(point.x, point.y, 14)
        .fill({ color: 0xffffff, alpha: 0.001 });
      node.interaction.cursor = "ns-resize";
      node.interaction.on("pointerdown", (event: FederatedPointerEvent) => {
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
          pointerOffsetY: endpoint.y - point.y,
        };
      });
    };

    const hiddenLaneIntervals = disabledLaneIntervals(chart.events, currentTimeUs, visibleEndUs);
    const hiddenLanes = new Graphics();
    hiddenLanes.eventMode = "none";
    for (const interval of hiddenLaneIntervals) {
      const startDepth = depthFor(interval.startUs);
      const endDepth = depthFor(interval.endUs);
      hiddenLanes.poly(flatten(groundRibbon(layout, interval.lane, 1, startDepth, endDepth)))
        .fill({ color: THEME.background, alpha: 0.66 })
        .stroke({ color: THEME.laneDim, alpha: 0.42, width: 1 });
    }
    layers.grid.addChild(hiddenLanes);

    if (showGroundGrid || showSkyGrid) {
      const minorGrid = new Graphics();
      const beatGrid = new Graphics();
      const measureGrid = new Graphics();
      for (const gridLine of timing.gridLines(currentTimeUs, visibleEndUs, snapSubdivision)) {
        const depth = depthFor(gridLine.timeUs);
        if (!inView(depth)) continue;
        const target = gridLine.major
          ? measureGrid
          : Number.isInteger(gridLine.beat) ? beatGrid : minorGrid;
        if (showGroundGrid) {
          const groundPoints = Array.from(
            { length: 7 },
            (_, index) => groundBoundaryPoint(layout, index, depth),
          );
          line(target, groundPoints);
        }
        if (showSkyGrid) {
          line(target, [skyPoint(layout, 0, depth), skyPoint(layout, 1, depth)]);
        }
        if (showGroundGrid && gridLine.major) {
          const barBeats = rationalToNumber(timing.barBeatsAt(gridLine.timeUs));
          const measure = Math.floor(gridLine.beat / Math.max(0.000_001, barBeats)) + 1;
          const marker = groundBoundaryPoint(layout, 0, depth);
          addText(layers.grid, String(measure), marker.x - 27, marker.y - 7, 9, THEME.measure);
        }
      }
      minorGrid.stroke({ color: THEME.subdivision, alpha: 0.42, width: 1 });
      beatGrid.stroke({ color: THEME.beat, alpha: 0.68, width: 1.2 });
      measureGrid.stroke({ color: THEME.measure, alpha: 0.88, width: 1.8 });
      layers.grid.addChild(minorGrid, beatGrid, measureGrid);
    }

    const renderGroundHead = (note: Extract<NoteV1, { type: "tap" | "hold" }>) => {
      const depth = depthFor(note.timeUs);
      if (!inView(depth)) return;
      visibleNoteHeads += 1;
      const nearDepth = Math.max(0, depth - 0.0055);
      const farDepth = Math.min(1, depth + 0.0085);
      const polygon = groundRibbon(layout, note.laneStart, note.laneSpan, nearDepth, farDepth);
      registerSelectionShape(note.id, polygon);
      const crossSection = groundSpanPoints(layout, note.laneStart, note.laneSpan, depth);
      const node = acquire(`${note.id}:head`, note.id, note.type, layers.notes, note.type.toUpperCase());
      node.glow.poly(flatten(polygon)).fill({
        color: note.type === "tap" ? THEME.tapCore : THEME.holdCore,
        alpha: 0.2 * pulse,
      });
      node.glow.stroke({ color: THEME.tapCore, alpha: 0.22 * pulse, width: 7 });
      node.body.poly(flatten(polygon)).fill({
        color: note.type === "tap" ? THEME.tapBody : THEME.hold,
        alpha: 0.94,
      });
      line(node.detail, crossSection).stroke({ color: THEME.tapCore, alpha: 0.98, width: 3.2 });
      line(node.detail, groundSpanPoints(layout, note.laneStart, note.laneSpan, farDepth))
        .stroke({ color: 0x3b8ca8, alpha: 0.9, width: 1.2 });
      node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
      line(node.interaction, crossSection).stroke({ color: 0xffffff, alpha: 0.001, width: 18 });
      bindNoteInteraction(node, note, note.type.toUpperCase());
      decorateSelection(node, polygon);
    };

    const renderFlick = (note: Extract<NoteV1, { type: "flick" }>) => {
      const depth = depthFor(note.timeUs);
      if (!inView(depth)) return;
      visibleNoteHeads += 1;
      const center = rationalToNumber(note.center);
      const half = rationalToNumber(note.width) / 2;
      const left = skyPoint(layout, center - half, depth);
      const right = skyPoint(layout, center + half, depth);
      const color = note.direction === "left" ? THEME.flickLeft : THEME.flickRight;
      const shape = createFlickVisualShape(left, right, note.direction);
      registerSelectionShape(note.id, shape.base);
      registerSelectionShape(note.id, shape.terminal);
      const node = acquire(`${note.id}:head`, note.id, "flick", layers.notes, "FLICK");
      node.glow.poly(flatten(shape.base)).fill({ color, alpha: 0.18 * pulse });
      node.glow.stroke({ color, alpha: 0.2 * pulse, width: 9 });
      node.body.poly(flatten(shape.base)).fill({ color, alpha: 0.76 });
      node.body.stroke({ color, alpha: 0.94, width: 1.4 });
      node.detail.poly(flatten(shape.core)).fill({ color: 0xf4ffff, alpha: 0.94 });
      node.detail.poly(flatten(shape.terminal)).fill({ color, alpha: 0.99 })
        .stroke({ color: 0xf8ffff, alpha: 0.96, width: 1.6 });
      node.interaction.poly(flatten(shape.base)).fill({ color: 0xffffff, alpha: 0.001 });
      node.interaction.poly(flatten(shape.terminal)).fill({ color: 0xffffff, alpha: 0.001 });
      line(node.interaction, [shape.tail, shape.terminalCenter])
        .stroke({ color: 0xffffff, alpha: 0.001, width: 24 });
      bindNoteInteraction(node, note, "FLICK");
      decorateSelection(node, shape.base);
      if (selected.size === 1 && selected.has(note.id)) {
        renderWidthHandle(`${note.id}:resize:left`, note, center - half, note.timeUs, "left");
        renderWidthHandle(`${note.id}:resize:right`, note, center + half, note.timeUs, "right");
      }
    };

    const drawSkyAreaEndpoint = (
      graphic: Graphics,
      left: PerspectivePoint,
      right: PerspectivePoint,
    ) => {
      line(graphic, [left, right])
        .stroke({ color: THEME.skyAreaEdge, alpha: 0.7, width: 1.5 });
    };

    const drawSkyAreaJoin = (
      graphic: Graphics,
      previous: SkyAreaSegment,
      next: SkyAreaSegment,
      timeUs: number,
    ) => {
      const depth = depthFor(timeUs);
      if (!inView(depth)) return;
      const previousBounds = skyAreaBoundsAt(previous, timeUs);
      const nextBounds = skyAreaBoundsAt(next, timeUs);
      for (const span of skyAreaJoinSpans(previousBounds, nextBounds)) {
        const left = Math.max(0, Math.min(1, span.left));
        const right = Math.max(0, Math.min(1, span.right));
        if (right - left <= 1e-6) continue;
        drawSkyAreaEndpoint(
          graphic,
          skyPoint(layout, left, depth),
          skyPoint(layout, right, depth),
        );
      }
    };

    for (const note of chart.notes) {
      if (note.type === "hold") {
        const bodyStartUs = Math.max(currentTimeUs, note.timeUs);
        const bodyEndUs = Math.min(visibleEndUs, note.timeUs + note.durationUs);
        if (bodyEndUs > bodyStartUs) {
          const startDepth = depthFor(bodyStartUs);
          const endDepth = depthFor(bodyEndUs);
          const polygon = groundRibbon(layout, note.laneStart, note.laneSpan, startDepth, endDepth);
          registerSelectionShape(note.id, polygon);
          const node = acquire(`${note.id}:body`, note.id, "hold-body", layers.bodies, "HOLD");
          node.glow.poly(flatten(polygon)).fill({ color: THEME.hold, alpha: 0.1 * pulse });
          node.body.poly(flatten(polygon)).fill({ color: THEME.hold, alpha: 0.31 });
          const leftEdge = [
            groundLaneCoordinatePoint(layout, note.laneStart, startDepth),
            groundLaneCoordinatePoint(layout, note.laneStart, endDepth),
          ];
          const rightEdge = [
            groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan, startDepth),
            groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan, endDepth),
          ];
          const centerLine = [
            groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan / 2, startDepth),
            groundLaneCoordinatePoint(layout, note.laneStart + note.laneSpan / 2, endDepth),
          ];
          line(node.detail, leftEdge).stroke({ color: THEME.hold, alpha: 0.9, width: 2 });
          line(node.detail, rightEdge).stroke({ color: THEME.hold, alpha: 0.9, width: 2 });
          line(node.detail, centerLine).stroke({ color: THEME.holdCore, alpha: 0.96, width: 2.2 });
          node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
          line(node.interaction, centerLine).stroke({ color: 0xffffff, alpha: 0.001, width: 20 });
          bindNoteInteraction(node, note, "HOLD");
          decorateSelection(node, polygon);
        }
        renderGroundHead(note);
      } else if (note.type === "tap") {
        renderGroundHead(note);
      } else if (note.type === "flick") {
        renderFlick(note);
      } else {
        for (const [segmentIndex, segment] of note.segments.entries()) {
          const startUs = Math.max(currentTimeUs, segment.startUs);
          const endUs = Math.min(visibleEndUs, segment.endUs);
          if (endUs <= startUs) continue;
          const leftPoints: PerspectivePoint[] = [];
          const rightPoints: PerspectivePoint[] = [];
          for (let index = 0; index <= 28; index += 1) {
            const timeUs = startUs + (endUs - startUs) * index / 28;
            const depth = depthFor(timeUs);
            if (!inView(depth)) continue;
            const bounds = skyAreaBoundsAt(segment, timeUs);
            leftPoints.push(skyPoint(layout, bounds.left, depth));
            rightPoints.push(skyPoint(layout, bounds.right, depth));
          }
          if (leftPoints.length < 2) continue;
          visibleSkyAreaSegments += 1;
          const polygon = [...leftPoints, ...rightPoints.slice().reverse()];
          registerSelectionShape(note.id, polygon);
          const node = acquire(
            `${note.id}:segment:${segment.id}`,
            note.id,
            "sky-area",
            layers.skyArea,
            "SKYAREA",
          );
          line(node.glow, leftPoints).stroke({ color: THEME.skyAreaGlow, alpha: 0.34 * pulse, width: 11 });
          line(node.glow, rightPoints).stroke({ color: THEME.skyAreaGlow, alpha: 0.34 * pulse, width: 11 });
          node.body.poly(flatten(polygon)).fill({ color: THEME.skyArea, alpha: 0.38 });
          line(node.detail, leftPoints).stroke({ color: THEME.skyAreaEdge, alpha: 0.94, width: 2.2 });
          line(node.detail, rightPoints).stroke({ color: THEME.skyAreaEdge, alpha: 0.94, width: 2.2 });
          const previous = note.segments[segmentIndex - 1];
          const next = note.segments[segmentIndex + 1];
          const clippedStart = startUs > segment.startUs;
          const clippedEnd = endUs < segment.endUs;
          const connectedToPrevious = previous?.endUs === segment.startUs;
          const connectedToNext = next?.startUs === segment.endUs;
          if (clippedStart || !connectedToPrevious) {
            drawSkyAreaEndpoint(node.detail, leftPoints[0], rightPoints[0]);
          } else if (previous) {
            drawSkyAreaJoin(node.detail, previous, segment, segment.startUs);
          }
          if (clippedEnd || !connectedToNext) {
            drawSkyAreaEndpoint(node.detail, leftPoints.at(-1)!, rightPoints.at(-1)!);
          }
          node.interaction.poly(flatten(polygon)).fill({ color: 0xffffff, alpha: 0.001 });
          bindNoteInteraction(node, note, "SKYAREA", segment.id);
          decorateSelection(node, polygon);
        }
        if (selected.size === 1 && selected.has(note.id)) {
          const activeSegment = note.segments.find((segment) => segment.id === activeSkyAreaSegmentId)
            ?? note.segments[0];
          if (activeSegment) {
            for (const endpoint of ["start", "end"] as const) {
              const point = activeSegment[endpoint];
              const timeUs = endpoint === "start" ? activeSegment.startUs : activeSegment.endUs;
              const center = rationalToNumber(point.center);
              const half = rationalToNumber(point.width) / 2;
              renderWidthHandle(
                `${note.id}:resize:${activeSegment.id}:${endpoint}:left`,
                note,
                center - half,
                timeUs,
                "left",
                activeSegment.id,
                endpoint,
              );
              renderWidthHandle(
                `${note.id}:resize:${activeSegment.id}:${endpoint}:right`,
                note,
                center + half,
                timeUs,
                "right",
                activeSegment.id,
                endpoint,
              );
            }
            renderDurationHandle(note, activeSegment);
          }
        }
      }

      if ((note.type === "hold" || isSkyAreaNote(note))
        && (hoveredId === note.id || selected.has(note.id))) {
        const node = acquire(`${note.id}:handles`, note.id, "handles", layers.edit, note.type.toUpperCase());
        for (const sample of noteSamples(note, chart)) {
          const depth = depthFor(sample.timeUs);
          if (!inView(depth)) continue;
          let point: PerspectivePoint;
          if (note.type === "hold") {
            point = groundLaneCoordinatePoint(
              layout,
              note.laneStart + note.laneSpan / 2,
              depth,
            );
          } else {
            const segment = note.segments.find((item) => item.id === sample.segmentId);
            if (!segment) continue;
            const bounds = skyAreaBoundsAt(segment, sample.timeUs);
            point = skyPoint(layout, (bounds.left + bounds.right) / 2, depth);
          }
          node.detail.circle(point.x, point.y, 3.2)
            .fill({ color: THEME.selected, alpha: 0.94 })
            .stroke({ color: THEME.hovered, alpha: 0.9, width: 1 });
        }
      }
    }

    for (const event of chart.events) {
      const depth = depthFor(event.timeUs);
      if (!inView(depth)) continue;
      const timePoint = groundTimePoint(layout, depth);
      let x = groundBoundaryPoint(layout, 0, depth).x - 20;
      const y = timePoint.y;
      let color: number = THEME.tempo;
      let label: string = "BPM";
      if (event.type === "scroll-speed") {
        x -= 34;
        color = THEME.scroll;
        label = `${(event.multiplierMicro / 1_000_000).toFixed(2)}×`;
      } else if (event.type === "lane-visibility") {
        const point = groundLaneTimePoint(layout, event.lane, depth);
        x = point.x;
        color = event.enabled ? THEME.laneEvent : THEME.rightEdge;
        label = event.enabled ? "ON" : "OFF";
      }
      registerSelectionShape(event.id, [
        { x: x - 10, y: y - 10 },
        { x: x + 10, y: y - 10 },
        { x: x + 10, y: y + 10 },
        { x: x - 10, y: y + 10 },
      ]);
      const marker = new Graphics().poly([x, y - 6, x + 6, y, x, y + 6, x - 6, y])
        .fill({ color, alpha: 0.98 });
      if (selected.has(event.id)) marker.stroke({ color: THEME.selected, width: 2 });
      marker.eventMode = "static";
      marker.cursor = "pointer";
      marker.hitArea = new Rectangle(x - 10, y - 10, 20, 20);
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
      layers.events.addChild(marker);
      addEventLabel(layers.events, label, x, y, color);
    }

    for (const [key, node] of visualsRef.current) {
      if (visibleKeys.has(key)) continue;
      node.container.destroy({ children: true });
      visualsRef.current.delete(key);
    }

    const skyGlow = new Graphics();
    const skyCore = new Graphics();
    const skyLine = [skyJudgementPoint(layout, 0), skyJudgementPoint(layout, 1)];
    line(skyGlow, skyLine).stroke({ color: THEME.skyEdge, alpha: 0.3, width: 11 });
    line(skyCore, skyLine).stroke({ color: THEME.skyEdge, alpha: 0.98, width: 3 });
    layers.overlay.addChild(skyGlow, skyCore);
    const groundLeft = groundBoundaryPoint(layout, 0, 0);
    const groundRight = groundBoundaryPoint(layout, 6, 0);
    addText(layers.overlay, "GROUND", Math.max(8, groundLeft.x + 6), layout.groundJudgeY + 9, 9, THEME.lane);
    addText(layers.overlay, "SKY", Math.max(8, skyLine[0].x + 12), layout.skyJudgeY - 19, 9, THEME.skyEdge);
    addText(layers.overlay, formatMilliseconds(currentTimeUs), Math.min(width - 90, groundRight.x - 70), layout.groundJudgeY + 9, 9, THEME.lane);
    const renderTimeRangeMarker = (timeUs: number | undefined, label: string, color: number) => {
      if (timeUs === undefined) return;
      const depth = depthFor(timeUs);
      if (!inView(depth)) return;
      const point = groundTimePoint(layout, depth);
      const marker = new Graphics();
      line(marker, [{ x: 0, y: point.y }, { x: width, y: point.y }])
        .stroke({ color, alpha: 0.72, width: 1.2 });
      marker.eventMode = "none";
      layers.overlay.addChild(marker);
      addText(layers.overlay, `${label} ${formatMilliseconds(timeUs)}`, 8, point.y - 13, 9, color);
    };
    renderTimeRangeMarker(timeRangeStartUs, "范围起点", THEME.lane);
    renderTimeRangeMarker(timeRangeEndUs, "范围终点", THEME.skyEdge);

    const finishScrub = () => {
      if (!scrubRef.current) return;
      scrubRef.current = null;
      const state = useEditorStore.getState();
      if (state.snapEnabled) {
        state.setCurrentTimeUs(timing.snapTimeUs(state.currentTimeUs, state.snapSubdivision));
      }
      state.setStatusMessage("已定位编辑时间");
    };
    const beginScrub = (event: FederatedPointerEvent) => {
      if (useEditorStore.getState().playing) return;
      event.stopPropagation();
      scrubRef.current = { startY: event.global.y, startTimeUs: useEditorStore.getState().currentTimeUs };
    };
    for (const judgeY of [layout.groundJudgeY, layout.skyJudgeY]) {
      const handleX = Math.max(6, layout.leftBottom - 30);
      const hit = new Graphics().roundRect(handleX, judgeY - 8, 24, 16, 4)
        .fill({ color: 0x8190aa, alpha: 0.2 })
        .stroke({ color: 0xb8c5db, alpha: 0.5, width: 1 });
      hit.eventMode = "static";
      hit.cursor = "ns-resize";
      hit.hitArea = new Rectangle(handleX - 4, judgeY - 11, 32, 22);
      hit.on("pointerdown", beginScrub);
      layers.overlay.addChild(hit);
    }
    const marqueeGraphic = new Graphics();
    marqueeGraphic.eventMode = "none";
    layers.overlay.addChild(marqueeGraphic);
    marqueeGraphicRef.current = marqueeGraphic;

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
      const hitIds = [...chart.notes, ...chart.events]
        .filter((item) => (selectableShapes.get(item.id) ?? [])
          .some((polygon) => rectangleIntersectsPolygon(rectangle, polygon)))
        .map((item) => item.id);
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
    };

    app.stage.removeAllListeners();
    app.stage.eventMode = "static";
    app.stage.hitArea = new Rectangle(0, 0, width, height);
    app.stage.on("pointermove", (event: FederatedPointerEvent) => {
      const scrub = scrubRef.current;
      if (scrub) {
        const depth = -(event.global.y - scrub.startY)
          / Math.max(1, layout.groundJudgeY - layout.farGroundY);
        useEditorStore.getState().setCurrentTimeUs(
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
        marqueeGraphic.clear();
        if (marquee.started) {
          const left = Math.min(marquee.startX, marquee.currentX);
          const top = Math.min(marquee.startY, marquee.currentY);
          const marqueeWidth = Math.abs(marquee.currentX - marquee.startX);
          const marqueeHeight = Math.abs(marquee.currentY - marquee.startY);
          marqueeGraphic.rect(left, top, marqueeWidth, marqueeHeight)
            .fill({ color: THEME.selected, alpha: 0.08 })
            .stroke({ color: THEME.selected, alpha: 0.9, width: 1.2 });
        }
        return;
      }
      const edit = pointerEditRef.current;
      if (!edit) return;
      const state = useEditorStore.getState();
      if (edit.kind === "duration-resize") {
        const pointerDepth = depthAtY(layout, "sky", event.global.y + edit.pointerOffsetY);
        if (pointerDepth === undefined) return;
        const rawEndUs = visualTiming.timeAtDepth(currentTimeUs, pointerDepth, trackSpeed);
        const targetEndUs = state.snapEnabled
          ? timing.snapTimeUs(rawEndUs, state.snapSubdivision)
          : Math.round(rawEndUs);
        state.previewSkyAreaSegmentEnd(edit.noteId, edit.segmentId, targetEndUs);
        return;
      }
      if (edit.kind === "resize") {
        const depth = depthFor(edit.anchorTimeUs);
        const left = skyPoint(layout, 0, depth).x;
        const right = skyPoint(layout, 1, depth).x;
        const ratio = Math.min(1, Math.max(0, (event.global.x - left) / Math.max(1, right - left)));
        state.previewSkyResize(
          edit.noteId,
          edit.edge,
          ratio,
          edit.segmentId,
          edit.endpoint,
        );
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
      const horizontal = groundPosition?.laneCoordinate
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
      marqueeRef.current = null;
      marqueeGraphic.clear();
      finishPointerEdit(true);
    });
    app.stage.on("pointerdown", (event: FederatedPointerEvent) => {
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
    hostRef.current?.setAttribute(
      "data-highlighted-layers",
      [highlightedGround ? "ground" : "", highlightedSky ? "sky" : ""].filter(Boolean).join(","),
    );
  }, [
    activeSkyAreaSegmentId,
    chart,
    currentTimeUs,
    hoveredId,
    onSelectionIntent,
    playing,
    rendererReady,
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
