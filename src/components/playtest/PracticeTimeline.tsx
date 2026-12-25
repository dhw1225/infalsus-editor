import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import type { ChartV1 } from "../../core/types";
import type { PlayRange } from "../../core/playtest";
import { measurePerformance } from "../../performance/performanceProbe";
import { clockLabel } from "../../playtest/practice";
import {
  adjacentStop, focusRange, MAP_WIDTH, moveHandle, noteStops, positionIn, rangeLabels, rulerLabels, scoreMap,
  timeIn, timelineBounds, type Handle,
} from "../../playtest/practiceTimeline";
import { Icon } from "../../ui/Icon";
import { presetNames, type PlanEditor, type Preset } from "./Setup";

const handles = { startUs: "起点", endUs: "终点" };
const sides = Object.keys(handles) as Handle[];

const MiniScore = memo(function MiniScore({ chart, bounds }: { chart: ChartV1; bounds: PlayRange }) {
  const map = measurePerformance("playtest-map-ms", () => scoreMap(chart, bounds));
  return <svg className="pt-mini-score" viewBox={"0 0 " + MAP_WIDTH + " 46"} preserveAspectRatio="none"
    role="img" aria-label="上方为 SKY，下方为六条地面轨道">
    <path d={map.sky} strokeWidth="7" stroke="#ac82fa" opacity=".74" />
    <path d={map.flicks} strokeWidth="3" stroke="#f6deff" vectorEffect="non-scaling-stroke" />
    <path d={map.ground} strokeWidth="3.4" strokeLinecap="round" stroke="#64d7ec" />
  </svg>;
});

interface Drag {
  pointer: number;
  side: Handle;
  from: PlayRange;
  bounds: PlayRange;
  limits: PlayRange;
  left: number;
  width: number;
  grabOffset?: number;
  x: number;
  frame?: number;
}

function dragRange(drag: Drag, x: number) {
  const { from, side, bounds, grabOffset, left, width } = drag;
  const value = timeIn(bounds, (x - left - (grabOffset ?? 0)) / width);
  return moveHandle(from, drag.limits, side, value, grabOffset === undefined);
}

function RangeRail({ chart, data, commit, stops, bounds }: {
  bounds: PlayRange;
  chart: ChartV1;
  data: PlanEditor;
  commit: (range: PlayRange) => void;
  stops: readonly number[];
}) {
  const { plan, preview, setPreview } = data;
  const range = preview ?? plan.range;
  const { startUs: left, endUs: right } = bounds;
  // Seeking past B can put the new end off-screen until pointer release
  // restores the full view. Keep the rail still under the pointer.
  const inView = (us: number) => positionIn(bounds, Math.min(right, us)) * 100;
  const pos = (us: number) => inView(us) + "%";
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const [hover, setHover] = useState<{ us: number; side: Handle }>();
  const clear = () => {
    const action = drag.current;
    if (!action) return;
    drag.current = undefined;
    if (action.frame !== undefined) cancelAnimationFrame(action.frame);
    if (rail.current?.hasPointerCapture(action.pointer)) rail.current.releasePointerCapture(action.pointer);
    setPreview(undefined);
  };

  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (!drag.current) return;
      if (event.key === "Escape") clear();
      if (["Escape", "F9", "Enter", "Tab"].includes(event.key)) event.preventDefault();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", clear);
    window.addEventListener("resize", clear);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", clear);
      window.removeEventListener("resize", clear);
      if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
    };
  }, []);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current || !event.isPrimary || event.button !== 0) return;
    const host = event.currentTarget;
    const { left, width } = host.getBoundingClientRect();
    if (width <= 0) return;
    event.preventDefault();
    const handle = (event.target as Element).closest<HTMLElement>("[data-handle]");
    const side: Handle = handle ? handle.dataset.handle as Handle : event.shiftKey ? "endUs" : "startUs";
    host.querySelector<HTMLElement>("[data-handle=" + side + "]")?.focus({ preventScroll: true });
    host.setPointerCapture(event.pointerId);
    const offset = event.clientX - left - positionIn(bounds, range[side]) * width;
    const action: Drag = { pointer: event.pointerId, side, left, width, from: range, bounds, x: event.clientX,
      limits: handle ? bounds : timelineBounds(data.ranges.whole, range),
      grabOffset: handle ? offset : undefined };
    drag.current = action;
    setHover(undefined);
    setPreview(dragRange(action, event.clientX));
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const action = drag.current;
    if (!action) {
      if (event.pointerType === "touch" || (event.target as Element).closest("[data-handle]")) {
        setHover(undefined);
        return;
      }
      const { left, width } = event.currentTarget.getBoundingClientRect();
      setHover({ us: timeIn(bounds, (event.clientX - left) / width), side: event.shiftKey ? "endUs" : "startUs" });
      return;
    }
    if (event.pointerId !== action.pointer) return;
    action.x = event.clientX;
    if (action.frame !== undefined) return;
    action.frame = requestAnimationFrame(() => {
      action.frame = undefined;
      // Commit the latest pointer and the camera layout effect before this
      // paint. A normal React update here can miss it by another full frame.
      flushSync(() => setPreview(dragRange(action, action.x)));
    });
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const action = drag.current;
    if (action?.pointer !== event.pointerId) return;
    const next = dragRange(action, event.clientX);
    clear();
    if (next.startUs !== action.from.startUs || next.endUs !== action.from.endUs) commit(next);
  };
  const cancelPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer === event.pointerId) clear();
  };
  const adjust = (event: KeyboardEvent, side: Handle) => {
    if (drag.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 1_000 : 100_000;
    let time = range[side];
    switch (event.key) {
      case "Home": time = left; break;
      case "End": time = right; break;
      case "ArrowLeft": case "ArrowDown": time -= step; break;
      case "ArrowRight": case "ArrowUp": time += step; break;
      case "PageUp": time = adjacentStop(stops, time, 1) ?? right; break;
      case "PageDown": time = adjacentStop(stops, time, -1) ?? left; break;
      default: return;
    }
    event.preventDefault();
    const next = moveHandle(range, bounds, side, time);
    if (next[side] !== range[side]) commit(next);
  };

  return <div className="pt-ruler">
    <div className="pt-rail" ref={rail} onPointerDown={start} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer} onPointerLeave={() => setHover(undefined)}>
      <MiniScore chart={chart} bounds={bounds} />
      <div className="pt-mask">
        <div className="pt-interval" style={{ left: pos(range.startUs), right: 100 - inView(range.endUs) + "%" }} />
      </div>
      {hover && <div className="pt-seek-tip">
        <i style={{ left: pos(hover.us) }} />
        <span style={{ left: "clamp(84px, " + pos(hover.us) + ", 100% - 84px)" }}>
          <b>{clockLabel(hover.us)}</b>　{hover.side === "endUs" ? "设为终点" : "设为起点 · ⇧ 终点"}
        </span>
      </div>}
      {sides.map((side) => <div key={side} role="slider" tabIndex={0} data-handle={side}
        aria-description="方向键微调 100 毫秒，Shift 加方向键微调 1 毫秒，翻页键跳到相邻音符。"
        style={{ left: pos(range[side]) }} aria-label={"练习" + handles[side]}
        aria-valuemin={side === "startUs" ? left : range.startUs + 1}
        aria-valuemax={side === "endUs" ? Math.max(right, range.endUs) : Math.min(right, range.endUs - 1)}
        aria-valuenow={range[side]} aria-valuetext={clockLabel(range[side], 6)}
        data-tip={"拖动调整" + handles[side]} data-detail="方向键微调 100 ms，按住 Shift 微调 1 ms。"
        onKeyDown={(event) => adjust(event, side)}>
        {side === "startUs" ? "A" : "B"}
      </div>)}
    </div>
    <div className="pt-scale" aria-hidden="true">
      {rulerLabels(bounds).map((label, i) => <span key={i}>{label}</span>)}
    </div>
  </div>;
}

const shortcuts = {
  whole: "从头试玩全谱", current: "从编辑器光标开始", selection: "使用编辑器选区",
  loop: "使用编辑器循环区间并开启循环", custom: "输入精确的起止时间（毫秒）",
};

export function PracticeTimeline({ chart, data }: { chart: ChartV1; data: PlanEditor }) {
  const { plan, ranges, preview, choose, preset, custom, setCustom } = data;
  const range = preview ?? plan.range;
  const [a, b] = rangeLabels(range);
  // Freeze the viewport while the handles move. Only a committed change can
  // expand the overview for an out-of-chart selection or a negative lead-in.
  const { startUs, endUs } = timelineBounds(ranges.whole, plan.range);
  const full = useMemo(() => ({ startUs, endUs }), [startUs, endUs]);
  const [zoom, setZoom] = useState<PlayRange>();
  const focus = focusRange(full, plan.range);
  const stops = useMemo(() => measurePerformance("playtest-stops-ms", () => noteStops(chart)), [chart]);
  const [editing, setEditing] = useState<{ preset: Preset; range: PlayRange; repeat: boolean; focus: Handle }>();
  const finish = (next: PlayRange) => {
    if (zoom && (next.startUs < zoom.startUs || next.endUs > zoom.endUs)) setZoom(undefined);
    setEditing(undefined);
    choose("custom", next);
  };
  const select = (key: Preset, focus: Handle = "startUs") => {
    setZoom(undefined);
    if (key === "custom") {
      if (editing) {
        if (data.valid) setEditing(undefined);
        return;
      }
      setEditing({ preset, range, repeat: plan.repeat, focus });
    } else setEditing(undefined);
    choose(key);
  };
  const closeEditor = (event: KeyboardEvent) => {
    if (!editing || (event.key !== "Escape" && event.key !== "Enter")) return;
    event.preventDefault();
    if (event.key === "Escape") {
      choose(editing.preset, editing.range);
      data.setRepeat(editing.repeat);
    } else if (!data.valid) return;
    setEditing(undefined);
  };
  const jump = (direction: -1 | 1) => {
    const time = adjacentStop(stops, range.startUs, direction);
    const name = direction === -1 ? "上一音符" : "下一音符";
    return <button type="button" disabled={time === undefined} aria-label={name}
      data-tip={name + (time === undefined ? "" : " · " + clockLabel(time))}
      onClick={() => time !== undefined && finish(moveHandle(range, full, "startUs", time, true))}>
      <Icon name={direction === -1 ? "previous" : "next"} />
    </button>;
  };

  return <section className="pt-practice" aria-label="练习区间" data-dragging={!!preview}>
    <div className="pt-row pt-range">
      {editing && !preview ? <div className="pt-custom" onKeyDown={closeEditor}>
        <input type="number" step="0.001" aria-label="练习起点毫秒" value={custom[0]} autoFocus={editing.focus === "startUs"}
          onFocus={(event) => event.target.select()} onChange={(e) => setCustom([e.target.value, custom[1]])} />
        <span>—</span>
        <input type="number" step="0.001" aria-label="练习终点毫秒" value={custom[1]} autoFocus={editing.focus === "endUs"}
          onFocus={(event) => event.target.select()} onChange={(e) => setCustom([custom[0], e.target.value])} /> ms
      </div> : <button type="button" className="pt-stamps"
        onClick={(e) => select("custom", (e.target as Element).closest("time:last-child") ? "endUs" : "startUs")}
        data-tip="精确输入起止时间" data-detail="包括起点，终点处的音符留到下一段。">
        <time aria-label={"起点 " + a}>{a}</time> — <time aria-label={"终点 " + b}>{b}</time>
      </button>}
      {!editing && <button type="button" className="pt-focus" disabled={!zoom && !focus}
        aria-label={zoom ? "显示全谱" : "放大选段"} aria-pressed={!!zoom}
        data-tip={zoom ? "显示全谱" : "放大选段"} onClick={() => setZoom(zoom ? undefined : focus)}>
        <Icon name={zoom ? "zoomOut" : "zoomIn"} />
        <span>{zoom ? "显示全谱" : "放大选段"}</span>
      </button>}
      <label className="pt-repeat">
        <input type="checkbox" checked={plan.repeat} onChange={(e) => data.setRepeat(e.target.checked)} />
        <Icon name="loop" />循环练习
      </label>
    </div>
    <RangeRail chart={chart} data={data} stops={stops} commit={finish} bounds={zoom ?? full} />
    <div className="pt-row pt-shortcuts">
      <div className="pt-choice pt-presets" role="group" aria-label="选择区间">
        {(Object.keys(presetNames) as Preset[]).map((key) =>
          (key === "custom" || ranges[key]) && <button type="button" key={key} data-tip={shortcuts[key]}
            aria-pressed={key === preset} onClick={() => select(key)}>{presetNames[key]}</button>)}
      </div>
      <div className="pt-jumps">
        {jump(-1)}{jump(1)}
        <button type="button" data-tip="保留起点，练到全曲结束" disabled={range.endUs >= ranges.whole.endUs}
          onClick={() => finish({ ...range, endUs: ranges.whole.endUs })}>到结尾</button>
      </div>
    </div>
  </section>;
}
