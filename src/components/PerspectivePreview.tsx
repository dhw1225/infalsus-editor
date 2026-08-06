import { useEffect, useRef, useState } from "react";
import { Application, Graphics, Text } from "pixi.js";
import { fieldBoundsAt, rationalToNumber, type ChartV1 } from "../core";
import { useEditorStore } from "../store/editorStore";

export function PerspectivePreview({ chart }: { chart: ChartV1 }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const currentTimeUs = useEditorStore((state) => state.currentTimeUs);
  const visualSpeed = useEditorStore((state) => state.visualSpeed);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let initialized = false;
    const app = new Application();
    void app.init({ resizeTo: host, preference: "webgl", antialias: true, backgroundColor: 0x070911, resolution: window.devicePixelRatio, autoDensity: true })
      .then(() => {
        initialized = true;
        if (disposed) return app.destroy(true, { children: true });
        host.appendChild(app.canvas);
        appRef.current = app;
        setRendererReady(true);
      });
    return () => {
      disposed = true;
      appRef.current = null;
      if (initialized) app.destroy(true, { children: true });
    };
  }, []);

  useEffect(() => {
    const app = appRef.current;
    if (!app) return;
    const width = app.screen.width;
    const height = app.screen.height;
    if (!width || !height) return;
    app.stage.removeChildren().forEach((child) => child.destroy({ children: true }));
    const horizonY = 28;
    const judgeY = height - 26;
    const leftTop = width * 0.36;
    const rightTop = width * 0.64;
    const leftBottom = width * 0.08;
    const rightBottom = width * 0.92;
    const lookAheadUs = Math.round(5_000_000 / Math.max(0.25, visualSpeed));
    const progress = (timeUs: number) => 1 - (timeUs - currentTimeUs) / lookAheadUs;
    const yAt = (p: number) => horizonY + Math.max(0, Math.min(1, p)) ** 1.7 * (judgeY - horizonY);
    const leftAt = (p: number) => leftTop + (leftBottom - leftTop) * p;
    const rightAt = (p: number) => rightTop + (rightBottom - rightTop) * p;
    const xAt = (ratio: number, p: number) => leftAt(p) + ratio * (rightAt(p) - leftAt(p));

    const track = new Graphics().poly([leftTop, horizonY, rightTop, horizonY, rightBottom, judgeY, leftBottom, judgeY])
      .fill({ color: 0x11182a, alpha: 0.95 }).stroke({ color: 0x54627e, width: 1 });
    for (let lane = 1; lane < 6; lane += 1) {
      track.moveTo(xAt(lane / 6, 0), horizonY).lineTo(xAt(lane / 6, 1), judgeY);
    }
    track.stroke({ color: 0x27344e, width: 1 });
    app.stage.addChild(track);

    for (const note of chart.notes) {
      const timeUs = note.type === "field" ? (note.segments[0]?.startUs ?? 0) : note.timeUs;
      const p = progress(timeUs);
      if (p < 0 || p > 1.12) continue;
      const y = yAt(p);
      if (note.type === "tap" || note.type === "hold") {
        const x1 = xAt(note.laneStart / 6, p);
        const x2 = xAt((note.laneStart + note.laneSpan) / 6, p);
        app.stage.addChild(new Graphics().roundRect(x1 + 2, y - 3, Math.max(5, x2 - x1 - 4), 7, 2)
          .fill({ color: note.type === "tap" ? 0xeaf8ff : 0x6fd8ff }));
      } else if (note.type === "flick") {
        const center = rationalToNumber(note.center);
        const half = rationalToNumber(note.width) / 2;
        const x1 = xAt(center - half, p);
        const x2 = xAt(center + half, p);
        app.stage.addChild(new Graphics().roundRect(x1, y - 4, x2 - x1, 8, 3)
          .fill({ color: note.direction === "left" ? 0xffd45c : 0x72f0a4 }));
      } else {
        const segment = note.segments.find((item) => currentTimeUs <= item.endUs && currentTimeUs + lookAheadUs >= item.startUs);
        if (!segment) continue;
        const points: number[] = [];
        const right: number[] = [];
        for (let index = 0; index <= 16; index += 1) {
          const sampleTime = segment.startUs + (segment.endUs - segment.startUs) * index / 16;
          const sampleP = progress(sampleTime);
          if (sampleP < 0 || sampleP > 1) continue;
          const bounds = fieldBoundsAt(segment, sampleTime);
          points.push(xAt(bounds.left, sampleP), yAt(sampleP));
          right.unshift(yAt(sampleP));
          right.unshift(xAt(bounds.right, sampleP));
        }
        if (points.length >= 4) app.stage.addChild(new Graphics().poly([...points, ...right]).fill({ color: 0xa864ff, alpha: 0.58 }));
      }
    }

    const judge = new Graphics().moveTo(leftBottom, judgeY).lineTo(rightBottom, judgeY).stroke({ color: 0x82f2ff, width: 2 });
    app.stage.addChild(judge);
    const label = new Text({ text: "LIVE PREVIEW", style: { fill: 0x97a3bd, fontFamily: "Segoe UI", fontSize: 10, fontWeight: "600" } });
    label.position.set(10, 8);
    app.stage.addChild(label);
  }, [chart, currentTimeUs, visualSpeed, rendererReady]);

  return <div className="pixi-host perspective-preview" ref={hostRef} data-testid="perspective-preview" />;
}
