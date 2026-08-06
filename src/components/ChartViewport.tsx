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
  fieldBoundsAt,
  noteEndUs,
  noteSamples,
  noteStartUs,
  rationalToNumber,
  TimeBucketIndex,
  TimingMap,
  type ChartV1,
  type NoteV1,
  type Tool,
} from "../core";
import { useEditorStore } from "../store/editorStore";

interface ChartViewportProps {
  chart: ChartV1;
  waveform: number[];
  audioDurationUs: number;
}

const COLORS = {
  background: 0x090b12,
  panel: 0x111522,
  grid: 0x31394e,
  measure: 0x7782a3,
  accent: 0x80f3ff,
  tap: 0xe9f7ff,
  hold: 0x79d5ff,
  flickLeft: 0xffd257,
  flickRight: 0x76f1a3,
  field: 0xb273ff,
  selected: 0xffffff,
};

function addLabel(container: Container, text: string, x: number, y: number, size = 11, color = 0x9aa4bf) {
  const label = new Text({ text, style: { fill: color, fontFamily: "Segoe UI, sans-serif", fontSize: size, fontWeight: "600" } });
  label.position.set(x, y);
  container.addChild(label);
}

function makeInteractive(graphic: Graphics, note: NoteV1, selected: boolean) {
  graphic.eventMode = "static";
  graphic.cursor = "pointer";
  graphic.on("pointerdown", (event: FederatedPointerEvent) => {
    event.stopPropagation();
    useEditorStore.getState().setSelection([note.id]);
    if (!selected) useEditorStore.getState().setStatusMessage(`已选择 ${note.type}`);
  });
}

export function ChartViewport({ chart, waveform, audioDurationUs }: ChartViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const currentTimeUs = useEditorStore((state) => state.currentTimeUs);
  const visualSpeed = useEditorStore((state) => state.visualSpeed);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const tool = useEditorStore((state) => state.tool);
  const snapSubdivision = useEditorStore((state) => state.snapSubdivision);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const noteIndex = useMemo(
    () => new TimeBucketIndex(chart.notes, noteStartUs, noteEndUs),
    [chart.notes],
  );
  const eventIndex = useMemo(
    () => new TimeBucketIndex(chart.events, (event) => event.timeUs, (event) => event.timeUs),
    [chart.events],
  );

  useEffect(() => {
    let disposed = false;
    let initialized = false;
    const host = hostRef.current;
    if (!host) return;
    const app = new Application();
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
      host.appendChild(app.canvas);
      appRef.current = app;
      setRendererReady(true);
      window.dispatchEvent(new Event("resize"));
    });
    return () => {
      disposed = true;
      appRef.current = null;
      if (initialized) app.destroy(true, { children: true });
    };
  }, []);

  useEffect(() => {
    const app = appRef.current;
    if (!app || app.screen.width <= 0 || app.screen.height <= 0) return;
    const width = app.screen.width;
    const height = app.screen.height;
    const header = 30;
    const footer = 22;
    const contentHeight = Math.max(1, height - header - footer);
    const skyWidth = width * 0.42;
    const groundX = skyWidth + 8;
    const groundWidth = width - groundX;
    const laneWidth = groundWidth / 6;
    const visiblePastUs = 500_000;
    const visibleFutureUs = Math.round(8_000_000 / Math.max(0.25, visualSpeed));
    const bottomUs = currentTimeUs - visiblePastUs;
    const topUs = currentTimeUs + visibleFutureUs;
    const rangeUs = topUs - bottomUs;
    const timing = new TimingMap(chart);
    const selected = new Set(selectedIds);
    const yFor = (timeUs: number) => header + ((topUs - timeUs) / rangeUs) * contentHeight;
    const xSky = (ratio: number) => 14 + ratio * (skyWidth - 28);

    const removed = app.stage.removeChildren();
    removed.forEach((child) => child.destroy({ children: true }));
    app.stage.removeAllListeners();
    app.stage.eventMode = "static";
    app.stage.hitArea = new Rectangle(0, 0, width, height);

    const base = new Graphics();
    base.rect(0, 0, skyWidth, height).fill({ color: 0x0e1020 });
    base.rect(groundX, 0, groundWidth, height).fill({ color: 0x0c1019 });
    base.rect(0, 0, width, header).fill({ color: 0x151a2a });
    app.stage.addChild(base);
    addLabel(app.stage, "SKY / MOUSE", 14, 8, 10, 0xc3a6ff);
    addLabel(app.stage, "GROUND / KEYBOARD", groundX + 8, 8, 10, 0x8adcf2);

    if (waveform.length > 0 && audioDurationUs > 0) {
      const wave = new Graphics();
      const waveCenter = skyWidth / 2;
      for (let index = 0; index < waveform.length; index += 1) {
        const timeUs = (index / (waveform.length - 1)) * audioDurationUs;
        if (timeUs < bottomUs || timeUs > topUs) continue;
        const y = yFor(timeUs);
        const half = waveform[index] * skyWidth * 0.12;
        wave.moveTo(waveCenter - half, y).lineTo(waveCenter + half, y);
      }
      wave.stroke({ color: 0x59627e, alpha: 0.26, width: 1 });
      app.stage.addChild(wave);
    }

    const grid = new Graphics();
    for (const line of timing.gridLines(bottomUs, topUs, snapSubdivision)) {
      const y = yFor(line.timeUs);
      grid.moveTo(0, y).lineTo(width, y);
    }
    grid.stroke({ color: COLORS.grid, alpha: 0.46, width: 1 });
    for (const line of timing.gridLines(bottomUs, topUs, 1).filter((item) => item.major)) {
      const y = yFor(line.timeUs);
      const measure = new Graphics().moveTo(0, y).lineTo(width, y).stroke({ color: COLORS.measure, alpha: 0.72, width: 1.5 });
      app.stage.addChild(measure);
      addLabel(app.stage, `${Math.floor(line.beat / Math.max(1, timing.meterAt(line.timeUs).numerator)) + 1}`, 3, y - 14, 9);
    }
    app.stage.addChild(grid);

    const divider = new Graphics();
    divider.moveTo(skyWidth + 4, 0).lineTo(skyWidth + 4, height).stroke({ color: 0x58617b, alpha: 0.8, width: 1 });
    for (let lane = 0; lane <= 6; lane += 1) {
      const x = groundX + lane * laneWidth;
      divider.moveTo(x, header).lineTo(x, height - footer);
    }
    divider.stroke({ color: 0x35405a, alpha: 0.8, width: 1 });
    app.stage.addChild(divider);

    noteIndex.query(bottomUs, topUs)
      .forEach((note) => {
        if (note.type === "tap" || note.type === "hold") {
          const x = groundX + note.laneStart * laneWidth + 3;
          const noteWidth = note.laneSpan * laneWidth - 6;
          const headY = yFor(note.timeUs);
          const graphic = new Graphics();
          if (note.type === "hold") {
            const endY = yFor(note.timeUs + note.durationUs);
            graphic.roundRect(x + 3, endY, noteWidth - 6, Math.max(5, headY - endY), 4)
              .fill({ color: COLORS.hold, alpha: 0.42 });
          }
          graphic.roundRect(x, headY - 5, noteWidth, 10, 3)
            .fill({ color: note.type === "tap" ? COLORS.tap : COLORS.hold, alpha: 0.96 });
          if (selected.has(note.id)) graphic.stroke({ color: COLORS.selected, width: 2 });
          makeInteractive(graphic, note, selected.has(note.id));
          app.stage.addChild(graphic);
          if (note.type === "hold") {
            const samples = noteSamples(note, chart);
            const dots = new Graphics();
            for (const sample of samples.slice(1)) dots.circle(x + noteWidth / 2, yFor(sample.timeUs), 2.2).fill({ color: 0xffffff, alpha: 0.8 });
            app.stage.addChild(dots);
          }
        } else if (note.type === "flick") {
          const center = xSky(rationalToNumber(note.center));
          const halfWidth = rationalToNumber(note.width) * (skyWidth - 28) / 2;
          const y = yFor(note.timeUs);
          const graphic = new Graphics();
          const color = note.direction === "left" ? COLORS.flickLeft : COLORS.flickRight;
          graphic.roundRect(center - halfWidth, y - 7, halfWidth * 2, 14, 5).fill({ color, alpha: 0.95 });
          const direction = note.direction === "left" ? -1 : 1;
          graphic.poly([
            center + direction * halfWidth * 0.72, y,
            center + direction * halfWidth * 0.28, y - 5,
            center + direction * halfWidth * 0.28, y + 5,
          ]).fill({ color: 0x141724 });
          if (selected.has(note.id)) graphic.stroke({ color: COLORS.selected, width: 2 });
          makeInteractive(graphic, note, selected.has(note.id));
          app.stage.addChild(graphic);
        } else {
          const graphic = new Graphics();
          for (const segment of note.segments) {
            const points: number[] = [];
            const right: number[] = [];
            for (let index = 0; index <= 24; index += 1) {
              const timeUs = segment.startUs + ((segment.endUs - segment.startUs) * index) / 24;
              const bounds = fieldBoundsAt(segment, timeUs);
              points.push(xSky(bounds.left), yFor(timeUs));
              right.unshift(yFor(timeUs));
              right.unshift(xSky(bounds.right));
            }
            graphic.poly([...points, ...right]).fill({ color: COLORS.field, alpha: 0.55 });
          }
          if (selected.has(note.id)) graphic.stroke({ color: COLORS.selected, width: 2 });
          makeInteractive(graphic, note, selected.has(note.id));
          app.stage.addChild(graphic);
          const dots = new Graphics();
          for (const sample of noteSamples(note, chart)) {
            const segment = note.segments.find((item) => item.id === sample.segmentId) ?? note.segments[0];
            if (!segment) continue;
            const bounds = fieldBoundsAt(segment, sample.timeUs);
            dots.circle(xSky((bounds.left + bounds.right) / 2), yFor(sample.timeUs), 2.3).fill({ color: 0xffffff, alpha: 0.78 });
          }
          app.stage.addChild(dots);
        }
      });

    eventIndex.query(bottomUs, topUs)
      .forEach((event) => {
        const y = yFor(event.timeUs);
        const marker = new Graphics().poly([7, y - 6, 13, y, 7, y + 6, 1, y])
          .fill({ color: event.type === "tempo" ? 0xff668e : 0xff9f5a });
        marker.eventMode = "static";
        marker.cursor = "pointer";
        marker.on("pointerdown", (pointer: FederatedPointerEvent) => {
          pointer.stopPropagation();
          useEditorStore.getState().setSelection([event.id]);
        });
        app.stage.addChild(marker);
      });

    const judgementY = yFor(currentTimeUs);
    const judgement = new Graphics().moveTo(0, judgementY).lineTo(width, judgementY)
      .stroke({ color: COLORS.accent, alpha: 0.95, width: 2 });
    app.stage.addChild(judgement);
    addLabel(app.stage, `${(currentTimeUs / 1_000_000).toFixed(3)} s`, 8, judgementY + 4, 10, COLORS.accent);

    app.stage.on("pointerdown", (event: FederatedPointerEvent) => {
      const state = useEditorStore.getState();
      if (state.tool === "select") {
        state.setSelection([]);
        return;
      }
      const position = event.global;
      if (position.y < header || position.y > height - footer) return;
      const rawTimeUs = topUs - ((position.y - header) / contentHeight) * rangeUs;
      const timeUs = snapEnabled ? timing.snapTimeUs(Math.round(rawTimeUs), snapSubdivision) : Math.round(rawTimeUs);
      const skyTool = ["flick-left", "flick-right", "field"].includes(state.tool);
      const groundTool = ["tap", "hold", "lane"].includes(state.tool);
      if (skyTool && position.x > skyWidth) {
        state.setStatusMessage("该工具需要在 SKY 区域放置");
        return;
      }
      if (groundTool && position.x < groundX) {
        state.setStatusMessage("该工具需要在 GROUND 区域放置");
        return;
      }
      const laneOrPosition = skyTool
        ? Math.min(1, Math.max(0, (position.x - 14) / (skyWidth - 28)))
        : Math.min(5, Math.max(0, Math.floor((position.x - groundX) / laneWidth)));
      state.addAt(timeUs, laneOrPosition);
    });
  }, [chart, currentTimeUs, visualSpeed, selectedIds, tool, snapSubdivision, snapEnabled, waveform, audioDurationUs, rendererReady, noteIndex, eventIndex]);

  return <div className="pixi-host chart-viewport" ref={hostRef} data-testid="chart-viewport" />;
}
