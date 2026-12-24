import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import {
  createPerspectiveLayout, disabledLaneIntervals, isSkyAreaNote, noteEndUs, noteStartUs, skyPoint,
  TimingMap, VisualTimingMap, type ChartV1, type DisabledLaneInterval, type FlickNote, type NoteV1, type SkyAreaSegment,
} from "../../core";
import { connectSpans, SKY_JOIN_US, type PlayRange, type SkySpan } from "../../core/playtest";
import { recordPerformance } from "../../performance/performanceProbe";
import type { PlayRunner } from "../../playtest/runner";
import type { PointerBounds } from "../../playtest/pointer";
import { PerspectiveNodePool } from "../perspective/perspectiveNodePool";
import { PlaytestBatch } from "../perspective/playtestBatch";
import { renderPerspectiveObjects } from "../perspective/perspectiveObjectRenderer";
import { updatePerspectiveSurfaceTime } from "../perspective/perspectiveSurfaceMaterial";
import { createPerspectiveVisibilityIndex } from "../perspective/perspectiveVisibilityIndex";
import { clearLayer } from "../perspective/pixiScene";
import { renderJudgementLines, renderLaneOffShadows, renderStaticTrack } from "../perspective/staticTrackRenderer";
import { usePerspectivePixi } from "../perspective/usePerspectivePixi";
import { renderFeedback } from "./feedback";
import { FeedbackState } from "./feedbackState";
import { LightPool } from "./lightPool";
import { renderScenery } from "./scenery";

const noop = () => {};
const passive = {
  selected: new Set<string>(), controlEventFocus: "hidden" as const, registerSelectionShape: noop,
  bindNoteInteraction: noop, bindEventInteraction: noop, renderWidthHandle: noop, renderSkyAreaEndpointHandles: noop,
  renderGroundWidthHandle: noop, renderDurationHandle: noop,
};

function sceneIndex(chart: ChartV1) {
  const notes: NoteV1[] = [];
  const flicks: FlickNote[] = [];
  const spans: SkySpan[] = [];
  // Index individual spans: a long multi-segment field must not scan every
  // segment in the song each frame. The renderer still gets both neighbours.
  for (const note of chart.notes) {
    if (note.type === "flick") flicks.push(note);
    if (isSkyAreaNote(note)) {
      for (const segment of note.segments) {
        notes.push({ ...note, segments: [segment] });
        spans.push({ noteId: note.id, segment, startUs: segment.startUs, endUs: segment.endUs });
      }
    } else notes.push(note);
  }
  // Connect before culling. Native neighbours can cross editing object IDs.
  const previous = new Map<SkyAreaSegment, SkyAreaSegment>();
  const next = new Map<SkyAreaSegment, SkyAreaSegment>();
  connectSpans(spans.sort((a, b) => a.startUs - b.startUs));
  for (const { segment, previous: before } of spans) {
    if (!before) continue;
    previous.set(segment, before.segment);
    next.set(before.segment, segment);
  }
  const index = createPerspectiveVisibilityIndex({ notes, events: [] });
  const swipes = createPerspectiveVisibilityIndex({ notes: flicks, events: [] });
  const lanes = Array.from({ length: 6 }, () => [] as DisabledLaneInterval[]);
  for (const interval of disabledLaneIntervals(chart.events, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)) {
    lanes[interval.lane].push(interval);
  }
  const shadows = (from: number, to: number) => {
    const visible: DisabledLaneInterval[] = [];
    for (const list of lanes) {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (list[mid].endUs <= from) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < list.length && list[i].startUs < to; i++) {
        visible.push({ ...list[i], startUs: Math.max(from, list[i].startUs), endUs: Math.min(to, list[i].endUs) });
      }
    }
    return visible;
  };
  const visual = new VisualTimingMap(chart);
  const timing = new TimingMap(chart);
  const visibleNotes = (from: number, to: number) => {
    if (to < from) return [];
    const visible: NoteV1[] = [];
    for (const note of index.query(from - SKY_JOIN_US, to + SKY_JOIN_US).notes) {
      if (isSkyAreaNote(note)) {
        visible.push(note);
      } else if (note.timeUs <= to && (note.timeUs >= from || note.type === "hold")) visible.push(note);
    }
    return visible;
  };
  return { timing, visual, visibleNotes, swipes, shadows, notes, previous, next };
}

export function usePlayfield(
  chart: ChartV1, range: PlayRange, chartSpeed: number, current: RefObject<PlayRunner | undefined>,
) {
  const pixi = usePerspectivePixi(true);
  const { appRef, hostRef, rendererReady, sceneSize, layersRef, visualsRef, gradientsRef } = pixi;
  const scene = useMemo(() => sceneIndex(chart), [chart]);
  const frame = useMemo(() => new FeedbackState(), []);
  const lights = useRef<LightPool | undefined>(undefined);
  const batch = useRef<PlaytestBatch | undefined>(undefined);
  const layout = useMemo(() => createPerspectiveLayout(sceneSize.width, sceneSize.height), [sceneSize]);
  const draw = useRef<(runner?: PlayRunner) => void>(noop);
  const bounds = useRef<PointerBounds>({ left: 0, right: 1, fitScale: 1 });
  const { startUs, endUs } = range;
  const first = useMemo(() => {
    let time = Infinity;
    for (const note of scene.notes) {
      const at = noteStartUs(note);
      if (at < endUs && noteEndUs(note) >= startUs) time = Math.min(time, Math.max(startUs, at));
    }
    return Number.isFinite(time) ? time : startUs;
  }, [scene, startUs, endUs]);

  useLayoutEffect(() => {
    const layers = layersRef.current;
    if (!rendererReady || !layers) return;
    const pool = new LightPool(layers.edit, layers.capabilities.renderer === "webgl");
    if (layers.capabilities.renderer === "webgl") batch.current = new PlaytestBatch(layers);
    lights.current = pool;
    hostRef.current!.dataset.managedTextureCount = "1";
    return () => {
      lights.current = undefined;
      batch.current?.dispose();
      batch.current = undefined;
      pool.dispose();
    };
  }, [rendererReady]);

  useLayoutEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    const host = hostRef.current;
    if (!app || !layers || !host || !rendererReady || !sceneSize.width) return;
    layers.playfieldRoot.eventMode = "none";
    gradientsRef.current = renderStaticTrack(layout, layers, gradientsRef.current, false);
    renderScenery(layers, layout, lights.current!);
    const root = host.getBoundingClientRect();
    const left = root.left + skyPoint(layout, 0, 0).x;
    const right = root.left + skyPoint(layout, 1, 0).x;
    bounds.current = { left, right, fitScale: root.width / layout.viewport.width };
    host.dataset.skyLeft = String(left);
    host.dataset.skyRight = String(right);
    const { x, y } = layout.viewport;
    host.style.setProperty("--playfield-inset", y + "px " + x + "px");
  }, [rendererReady, layout]);

  useLayoutEffect(() => {
    const app = appRef.current;
    const layers = layersRef.current;
    const host = hostRef.current;
    if (!app || !layers || !host || !rendererReady || !sceneSize.width) return;
    const { timing, visual } = scene;
    draw.current = (runner) => {
      const begin = performance.now();
      const speed = runner?.plan.chartSpeed ?? chartSpeed;
      const range = runner?.chart.range ?? { startUs, endUs };
      const now = runner?.displayUs ?? visual.timeAtDepth(first, -0.08, speed);
      const far = visual.timeAtDepth(now, 1, speed);
      const until = Math.min(range.endUs - 1, far);
      const depthFor = (timeUs: number) => visual.depthAt(timeUs, now, speed);
      const notes = scene.visibleNotes(Math.max(now, range.startUs), until);
      const reduced = !!runner?.plan.prefs.reducedMotion || layers.capabilities.reducedMotion;
      const actions = runner?.session.state;
      frame.sample(runner);
      batch.current?.begin();
      clearLayer(layers.grid);
      clearLayer(layers.overlay);
      const intervals = scene.shadows(now, far);
      if (intervals.length) renderLaneOffShadows(layers, layout, intervals, depthFor);
      renderPerspectiveObjects({
        ...passive, chart: { ...chart, notes, events: [] }, timing, layers, layout, depthFor, currentTimeUs: now,
        visibleEndUs: until, nodePool: new PerspectiveNodePool(visualsRef.current),
        playtest: {
          startUs: range.startUs, hiddenHeads: actions?.hiddenHeads, reduced,
          areas: frame.areas, holds: frame.holds, batch: batch.current,
          previous: scene.previous, next: scene.next,
        },
      });
      renderJudgementLines(layers, layout, layout.width, reduced ? 0 : now, false);
      const swipes = runner?.automaticSky && runner.positionUs + 180_000 >= range.startUs && runner.positionUs - 180_000 < range.endUs
        ? scene.swipes.query(Math.max(range.startUs, runner.positionUs - 180_000),
            Math.min(range.endUs - 1, runner.positionUs + 180_000)).notes as FlickNote[]
        : [];
      batch.current?.feedback.attach(layers.overlay);
      const feedback = renderFeedback(layers, layout, runner, swipes, frame, lights.current!, batch.current?.feedback);
      batch.current?.upload();
      updatePerspectiveSurfaceTime(layers, reduced ? 0 : now);
      host.dataset.skyStatus = feedback.sky;
      host.dataset.holds = String(feedback.holds);
      host.dataset.lanes = String(feedback.held);
      host.dataset.cursor = feedback.x.toFixed(5);
      host.dataset.visibleNotes = String(notes.length);
      host.dataset.sceneNodeCount = String(visualsRef.current.size + (batch.current?.size ?? 0));
      recordPerformance("playtest-visible-count", notes.length);
      recordPerformance("playtest-scene-ms", performance.now() - begin);
      const start = performance.now();
      app.render();
      recordPerformance("playtest-render-ms", performance.now() - start);
      host.dataset.sceneReady = "true";
    };
    draw.current(current.current?.phase === "practice" ? undefined : current.current);
    const lost = () => current.current?.pause("图形设备连接中断");
    app.canvas.addEventListener("webglcontextlost", lost);
    return () => {
      app.canvas.removeEventListener("webglcontextlost", lost);
      draw.current = noop;
    };
  }, [rendererReady, scene, chart, layout, startUs, endUs, first, chartSpeed, current]);

  return { ...pixi, layout, draw, bounds };
}
