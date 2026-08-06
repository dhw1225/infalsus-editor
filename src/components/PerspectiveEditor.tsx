import { useEffect, useMemo, useRef, useState } from "react";
import {
  Application,
  Container,
  FederatedPointerEvent,
  Graphics,
  Rectangle,
  Text,
} from "pixi.js";
import {
  createPerspectiveLayout,
  depthAtY,
  fieldBoundsAt,
  laneAtX,
  leftAt,
  noteSamples,
  progressAtDepth,
  ratioAtX,
  rationalToNumber,
  rightAt,
  TimingMap,
  VisualTimingMap,
  xAt,
  yAt,
  type ChartV1,
  type NoteV1,
  type PerspectiveLayer,
} from "../core";
import { useEditorStore } from "../store/editorStore";

const COLORS = {
  background: 0x070911,
  ground: 0x111827,
  sky: 0x18142b,
  trackEdge: 0x586783,
  lane: 0x2b3851,
  subdivision: 0x34405a,
  beat: 0x687692,
  measure: 0xa4b2cc,
  judgement: 0x80f3ff,
  skyJudgement: 0xb273ff,
  tap: 0xe9f7ff,
  hold: 0x72d8ff,
  flickLeft: 0xffd257,
  flickRight: 0x76f1a3,
  field: 0xa864ff,
  tempo: 0xff668e,
  scroll: 0xffa55e,
  laneEvent: 0x84e0ff,
  selected: 0xffffff,
};

interface EditorLayers {
  track: Container;
  grid: Container;
  bodies: Container;
  field: Container;
  notes: Container;
  events: Container;
  overlay: Container;
}

function clearLayer(layer: Container): void {
  layer.removeChildren().forEach((child) => child.destroy({ children: true }));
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
    style: { fill: color, fontFamily: "Segoe UI, Microsoft YaHei UI, sans-serif", fontSize: size, fontWeight: "600" },
  });
  label.position.set(x, y);
  layer.addChild(label);
}

function makeSelectable(
  graphic: Graphics,
  objectId: string,
  label: string,
  hitArea?: Rectangle,
  interactionLayer: PerspectiveLayer | "event" = "event",
): void {
  graphic.eventMode = "static";
  graphic.cursor = "pointer";
  if (hitArea) graphic.hitArea = hitArea;
  graphic.on("pointerdown", (event: FederatedPointerEvent) => {
    const state = useEditorStore.getState();
    if (state.tool !== "select" && interactionLayer !== "event") {
      const skyTool = state.tool === "flick-left" || state.tool === "flick-right" || state.tool === "field";
      const groundTool = state.tool === "tap" || state.tool === "hold" || state.tool === "lane";
      if ((interactionLayer === "sky" && !skyTool) || (interactionLayer === "ground" && !groundTool)) return;
    }
    event.stopPropagation();
    state.setSelection([objectId]);
    state.setStatusMessage(`已选择 ${label}`);
  });
}

function inView(depth: number): boolean {
  return depth >= 0 && depth <= 1;
}

export function PerspectiveEditor({ chart }: { chart: ChartV1 }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const layersRef = useRef<EditorLayers | null>(null);
  const dragRef = useRef<{ startY: number; startTimeUs: number } | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const [sizeVersion, setSizeVersion] = useState(0);
  const currentTimeUs = useEditorStore((state) => state.currentTimeUs);
  const trackSpeed = useEditorStore((state) => state.trackSpeed);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const tool = useEditorStore((state) => state.tool);
  const snapSubdivision = useEditorStore((state) => state.snapSubdivision);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const visualTiming = useMemo(() => new VisualTimingMap(chart), [chart]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let initialized = false;
    const app = new Application();
    const observer = new ResizeObserver(() => setSizeVersion((value) => value + 1));
    observer.observe(host);
    void app.init({
      resizeTo: host,
      preference: "webgl",
      antialias: true,
      backgroundColor: COLORS.background,
      resolution: window.devicePixelRatio,
      autoDensity: true,
    }).then(() => {
      initialized = true;
      if (disposed) {
        app.destroy(true, { children: true });
        return;
      }
      const layers: EditorLayers = {
        track: new Container(),
        grid: new Container(),
        bodies: new Container(),
        field: new Container(),
        notes: new Container(),
        events: new Container(),
        overlay: new Container(),
      };
      app.stage.addChild(
        layers.track,
        layers.grid,
        layers.bodies,
        layers.field,
        layers.notes,
        layers.events,
        layers.overlay,
      );
      host.appendChild(app.canvas);
      appRef.current = app;
      layersRef.current = layers;
      setRendererReady(true);
      setSizeVersion((value) => value + 1);
    });
    return () => {
      disposed = true;
      observer.disconnect();
      appRef.current = null;
      layersRef.current = null;
      if (initialized) app.destroy(true, { children: true });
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
      const direction = event.deltaY > 0 ? 1 : -1;
      const targetBeat = timing.beatAt(state.currentTimeUs) + beatStep * direction;
      state.setCurrentTimeUs(timing.timeAtBeat(targetBeat));
      state.setStatusMessage(event.shiftKey ? "按整拍移动时间" : `按 1/${state.snapSubdivision} 分音移动时间`);
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, [timing]);

  useEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    if (!app || !layers || !rendererReady || app.screen.width <= 0 || app.screen.height <= 0) return;
    Object.values(layers).forEach(clearLayer);

    const width = app.screen.width;
    const height = app.screen.height;
    const layout = createPerspectiveLayout(width, height);
    const selected = new Set(selectedIds);
    const visibleEndUs = visualTiming.timeAtDepth(currentTimeUs, 1, trackSpeed);
    let visibleFieldSegments = 0;
    const depthFor = (timeUs: number) => visualTiming.depthAt(timeUs, currentTimeUs, trackSpeed);
    const screenPoint = (timeUs: number, ratio: number, layer: PerspectiveLayer) => {
      const depth = depthFor(timeUs);
      const progress = progressAtDepth(depth);
      return { depth, progress, x: xAt(layout, ratio, progress), y: yAt(layout, layer, progress) };
    };

    const ground = new Graphics()
      .poly([
        layout.leftTop, layout.horizonY,
        layout.rightTop, layout.horizonY,
        layout.rightBottom, layout.groundJudgeY,
        layout.leftBottom, layout.groundJudgeY,
      ])
      .fill({ color: COLORS.ground, alpha: 0.98 })
      .stroke({ color: COLORS.trackEdge, width: 1.5 });
    for (let lane = 1; lane < 6; lane += 1) {
      ground.moveTo(xAt(layout, lane / 6, 0), layout.horizonY)
        .lineTo(xAt(layout, lane / 6, 1), layout.groundJudgeY);
    }
    ground.stroke({ color: COLORS.lane, width: 1 });
    layers.track.addChild(ground);

    const sky = new Graphics()
      .poly([
        layout.leftTop, layout.horizonY,
        layout.rightTop, layout.horizonY,
        layout.rightBottom, layout.skyJudgeY,
        layout.leftBottom, layout.skyJudgeY,
      ])
      .fill({ color: COLORS.sky, alpha: 0.44 })
      .stroke({ color: 0x665285, width: 1.2 });
    layers.track.addChild(sky);

    const minorGrid = new Graphics();
    const beatGrid = new Graphics();
    const measureGrid = new Graphics();
    for (const line of timing.gridLines(currentTimeUs, visibleEndUs, snapSubdivision)) {
      const depth = depthFor(line.timeUs);
      if (!inView(depth)) continue;
      const progress = progressAtDepth(depth);
      const target = line.major ? measureGrid : Number.isInteger(line.beat) ? beatGrid : minorGrid;
      for (const layer of ["ground", "sky"] as const) {
        const y = yAt(layout, layer, progress);
        target.moveTo(leftAt(layout, progress), y).lineTo(rightAt(layout, progress), y);
      }
      if (line.major) {
        const meter = timing.meterAt(line.timeUs);
        const measure = Math.floor(line.beat / Math.max(1, meter.numerator)) + 1;
        addText(layers.grid, String(measure), leftAt(layout, progress) - 28, yAt(layout, "ground", progress) - 6, 9);
      }
    }
    minorGrid.stroke({ color: COLORS.subdivision, alpha: 0.48, width: 1 });
    beatGrid.stroke({ color: COLORS.beat, alpha: 0.72, width: 1.2 });
    measureGrid.stroke({ color: COLORS.measure, alpha: 0.9, width: 1.8 });
    layers.grid.addChild(minorGrid, beatGrid, measureGrid);

    const renderHead = (note: Exclude<NoteV1, { type: "field" }>) => {
      const point = screenPoint(note.timeUs, 0.5, note.type === "flick" ? "sky" : "ground");
      if (!inView(point.depth)) return;
      if (note.type === "tap" || note.type === "hold") {
        const x1 = xAt(layout, note.laneStart / 6, point.progress);
        const x2 = xAt(layout, (note.laneStart + note.laneSpan) / 6, point.progress);
        const noteWidth = Math.max(6, x2 - x1 - 4);
        const graphic = new Graphics().roundRect(x1 + 2, point.y - 4, noteWidth, 8, 2)
          .fill({ color: note.type === "tap" ? COLORS.tap : COLORS.hold, alpha: 0.98 });
        if (selected.has(note.id)) graphic.stroke({ color: COLORS.selected, width: 2 });
        makeSelectable(graphic, note.id, note.type.toUpperCase(), new Rectangle(x1 - 2, point.y - 9, Math.max(14, x2 - x1 + 4), 18), "ground");
        layers.notes.addChild(graphic);
      } else {
        const center = rationalToNumber(note.center);
        const half = rationalToNumber(note.width) / 2;
        const x1 = xAt(layout, center - half, point.progress);
        const x2 = xAt(layout, center + half, point.progress);
        const graphic = new Graphics().roundRect(x1, point.y - 5, Math.max(8, x2 - x1), 10, 3)
          .fill({ color: note.direction === "left" ? COLORS.flickLeft : COLORS.flickRight, alpha: 0.98 });
        const direction = note.direction === "left" ? -1 : 1;
        const centerX = (x1 + x2) / 2;
        graphic.poly([
          centerX + direction * (x2 - x1) * 0.34, point.y,
          centerX + direction * (x2 - x1) * 0.08, point.y - 4,
          centerX + direction * (x2 - x1) * 0.08, point.y + 4,
        ]).fill({ color: 0x161523 });
        if (selected.has(note.id)) graphic.stroke({ color: COLORS.selected, width: 2 });
        makeSelectable(graphic, note.id, "FLICK", new Rectangle(x1 - 3, point.y - 10, Math.max(16, x2 - x1 + 6), 20), "sky");
        layers.notes.addChild(graphic);
      }
    };

    for (const note of chart.notes) {
      if (note.type === "hold") {
        const bodyStartUs = Math.max(currentTimeUs, note.timeUs);
        const bodyEndUs = Math.min(visibleEndUs, note.timeUs + note.durationUs);
        if (bodyEndUs > bodyStartUs) {
          const start = screenPoint(bodyStartUs, 0.5, "ground");
          const end = screenPoint(bodyEndUs, 0.5, "ground");
          const x1Start = xAt(layout, note.laneStart / 6, start.progress) + 5;
          const x2Start = xAt(layout, (note.laneStart + note.laneSpan) / 6, start.progress) - 5;
          const x1End = xAt(layout, note.laneStart / 6, end.progress) + 2;
          const x2End = xAt(layout, (note.laneStart + note.laneSpan) / 6, end.progress) - 2;
          const body = new Graphics().poly([
            x1Start, start.y,
            x2Start, start.y,
            x2End, end.y,
            x1End, end.y,
          ]).fill({ color: COLORS.hold, alpha: 0.38 });
          if (selected.has(note.id)) body.stroke({ color: COLORS.selected, alpha: 0.85, width: 1.5 });
          makeSelectable(body, note.id, "HOLD", undefined, "ground");
          layers.bodies.addChild(body);
        }
      }

      if (note.type === "field") {
        for (const segment of note.segments) {
          const startUs = Math.max(currentTimeUs, segment.startUs);
          const endUs = Math.min(visibleEndUs, segment.endUs);
          if (endUs <= startUs) continue;
          const leftPoints: number[] = [];
          const rightPoints: number[] = [];
          for (let index = 0; index <= 24; index += 1) {
            const timeUs = startUs + (endUs - startUs) * index / 24;
            const depth = depthFor(timeUs);
            if (!inView(depth)) continue;
            const progress = progressAtDepth(depth);
            const bounds = fieldBoundsAt(segment, timeUs);
            const y = yAt(layout, "sky", progress);
            leftPoints.push(xAt(layout, bounds.left, progress), y);
            rightPoints.unshift(y);
            rightPoints.unshift(xAt(layout, bounds.right, progress));
          }
          if (leftPoints.length < 4) continue;
          visibleFieldSegments += 1;
          const field = new Graphics().poly([...leftPoints, ...rightPoints])
            .fill({ color: COLORS.field, alpha: 0.58 });
          if (selected.has(note.id)) field.stroke({ color: COLORS.selected, alpha: 0.9, width: 2 });
          makeSelectable(field, note.id, "FIELD", undefined, "sky");
          layers.field.addChild(field);
        }
      } else {
        renderHead(note);
      }

      if (note.type === "hold" || note.type === "field") {
        const dots = new Graphics();
        for (const sample of noteSamples(note, chart)) {
          const depth = depthFor(sample.timeUs);
          if (!inView(depth)) continue;
          const progress = progressAtDepth(depth);
          if (note.type === "hold") {
            const center = (note.laneStart + note.laneSpan / 2) / 6;
            dots.circle(xAt(layout, center, progress), yAt(layout, "ground", progress), 2)
              .fill({ color: COLORS.selected, alpha: 0.78 });
          } else {
            const segment = note.segments.find((item) => item.id === sample.segmentId);
            if (!segment) continue;
            const bounds = fieldBoundsAt(segment, sample.timeUs);
            dots.circle(xAt(layout, (bounds.left + bounds.right) / 2, progress), yAt(layout, "sky", progress), 2)
              .fill({ color: COLORS.selected, alpha: 0.72 });
          }
        }
        layers.notes.addChild(dots);
      }
    }

    for (const event of chart.events) {
      const depth = depthFor(event.timeUs);
      if (!inView(depth)) continue;
      const progress = progressAtDepth(depth);
      const y = yAt(layout, "ground", progress);
      let x = leftAt(layout, progress) - 18;
      let color = COLORS.tempo;
      let text = "BPM";
      if (event.type === "scroll-speed") {
        x -= 18;
        color = COLORS.scroll;
        text = `${(event.multiplierMicro / 1_000_000).toFixed(2)}×`;
      } else if (event.type === "lane-visibility") {
        x = xAt(layout, (event.lane + 0.5) / 6, progress);
        color = event.enabled ? COLORS.laneEvent : 0xff7b91;
        text = event.enabled ? "ON" : "OFF";
      }
      const marker = new Graphics().poly([x, y - 6, x + 6, y, x, y + 6, x - 6, y])
        .fill({ color, alpha: 0.98 });
      if (selected.has(event.id)) marker.stroke({ color: COLORS.selected, width: 2 });
      makeSelectable(marker, event.id, event.type.toUpperCase(), new Rectangle(x - 9, y - 9, 18, 18));
      layers.events.addChild(marker);
      addText(layers.events, text, x + 9, y - 6, 8, color);
    }

    const judgement = new Graphics()
      .moveTo(layout.leftBottom, layout.groundJudgeY)
      .lineTo(layout.rightBottom, layout.groundJudgeY)
      .stroke({ color: COLORS.judgement, width: 2.5 });
    const skyJudgement = new Graphics()
      .moveTo(layout.skyLineLeft, layout.skyJudgeY)
      .lineTo(layout.skyLineRight, layout.skyJudgeY)
      .stroke({ color: COLORS.skyJudgement, width: 3 });
    layers.overlay.addChild(judgement, skyJudgement);
    addText(layers.overlay, "GROUND", layout.leftBottom + 4, layout.groundJudgeY + 7, 9, COLORS.judgement);
    addText(layers.overlay, "SKY", layout.skyLineLeft + 8, layout.skyJudgeY - 18, 9, COLORS.skyJudgement);
    addText(layers.overlay, `${(currentTimeUs / 1_000_000).toFixed(3)} s`, layout.rightBottom - 70, layout.groundJudgeY + 7, 9, COLORS.judgement);

    const finishDrag = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      const state = useEditorStore.getState();
      if (state.snapEnabled) state.setCurrentTimeUs(timing.snapTimeUs(state.currentTimeUs, state.snapSubdivision));
      state.setStatusMessage("已定位编辑时间");
    };
    const beginDrag = (event: FederatedPointerEvent) => {
      if (useEditorStore.getState().playing) return;
      event.stopPropagation();
      dragRef.current = { startY: event.global.y, startTimeUs: useEditorStore.getState().currentTimeUs };
    };
    for (const judgeY of [layout.groundJudgeY, layout.skyJudgeY]) {
      const handleX = Math.max(5, layout.leftBottom - 30);
      const hit = new Graphics().roundRect(handleX, judgeY - 8, 24, 16, 4)
        .fill({ color: 0x8190aa, alpha: 0.24 })
        .stroke({ color: 0xb8c5db, alpha: 0.5, width: 1 });
      hit.eventMode = "static";
      hit.cursor = "ns-resize";
      hit.hitArea = new Rectangle(handleX - 4, judgeY - 11, 32, 22);
      hit.on("pointerdown", beginDrag);
      layers.overlay.addChild(hit);
    }

    app.stage.removeAllListeners();
    app.stage.eventMode = "static";
    app.stage.hitArea = new Rectangle(0, 0, width, height);
    app.stage.on("pointermove", (event: FederatedPointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const depth = -(event.global.y - drag.startY) / Math.max(1, layout.groundJudgeY - layout.horizonY);
      useEditorStore.getState().setCurrentTimeUs(visualTiming.timeAtDepth(drag.startTimeUs, depth, trackSpeed));
    });
    app.stage.on("pointerup", finishDrag);
    app.stage.on("pointerupoutside", finishDrag);
    app.stage.on("pointerdown", (event: FederatedPointerEvent) => {
      const state = useEditorStore.getState();
      if (state.tool === "select") {
        state.setSelection([]);
        return;
      }
      const skyTool = state.tool === "flick-left" || state.tool === "flick-right" || state.tool === "field";
      const groundTool = state.tool === "tap" || state.tool === "hold" || state.tool === "lane";
      const layer: PerspectiveLayer = skyTool ? "sky" : "ground";
      const depth = depthAtY(layout, layer, event.global.y);
      if (depth === undefined) {
        state.setStatusMessage(skyTool ? "请在抬高的 SKY 轨道内放置" : "请在 GROUND 轨道内放置");
        return;
      }
      const rawTimeUs = visualTiming.timeAtDepth(state.currentTimeUs, depth, state.trackSpeed);
      const timeUs = state.snapEnabled
        ? timing.snapTimeUs(rawTimeUs, state.snapSubdivision)
        : rawTimeUs;
      let laneOrPosition = 0;
      if (skyTool) {
        const ratio = ratioAtX(layout, event.global.x, depth);
        if (ratio === undefined) {
          state.setStatusMessage("请在 SKY 轨道范围内放置");
          return;
        }
        laneOrPosition = ratio;
      } else if (groundTool) {
        const lane = laneAtX(layout, event.global.x, depth);
        if (lane === undefined) {
          state.setStatusMessage("请在 GROUND 轨道范围内放置");
          return;
        }
        laneOrPosition = lane;
      }
      state.addAt(timeUs, laneOrPosition);
    });
    hostRef.current?.setAttribute("data-visible-end-us", String(visibleEndUs));
    hostRef.current?.setAttribute("data-visible-field-segments", String(visibleFieldSegments));
  }, [
    chart,
    currentTimeUs,
    rendererReady,
    selectedIds,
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
      role="application"
      aria-label="透视制谱区"
    />
  );
}
