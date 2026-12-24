import { useLayoutEffect, useRef, useState } from "react";
import { deviceIntervals, SKY_SCALE } from "../../core/playtest";
import { PlayControls } from "../../playtest/controls";
import { keyName, type PlaytestPreferences } from "../../playtest/preferences";
import { Button } from "../../ui/Button";

type Summary = ReturnType<typeof deviceIntervals>;
interface Readout {
  running: boolean;
  seconds: number;
  source: string;
  mode: string;
  count: number;
  peak: number;
  seen: number;
  held: number;
  stats?: Summary;
}
const limitMs = 30_000;
const packetLimit = 300_000;

function countLanes(mask: number) {
  let count = 0;
  while (mask) { mask &= mask - 1; count++; }
  return count;
}

/** Use the live adapter, including its raw/aggregate filtering and fallback.
 * No chart, score or transport is created. Only device timestamps survive
 * until the end of the check. Poll the indicator independently of React. */
function startCheck(
  host: HTMLElement, bar: HTMLElement, prefs: PlaytestPreferences, publish: (snapshot: Readout) => void,
) {
  const samples: number[] = [];
  const start = performance.now();
  let running = true;
  let seen = 0, peak = 0, ticket = 0, refreshAt = 0;
  let x = -1;
  let bounds = { left: 0, right: 0, fitScale: 1 };
  const measure = () => {
    const { left, right } = bar.getBoundingClientRect();
    bounds = { left, right, fitScale: Math.max(1, innerWidth * 9 / (innerHeight * 16)) };
  };
  const read = () => {
    const held = controls.heldMask;
    seen |= held;
    peak = Math.max(peak, countLanes(held));
    publish({
      running, held: running ? held : 0, seen, peak,
      seconds: Math.min(30, Math.floor((performance.now() - start) / 1000)),
      mode: controls.absoluteFallback ? "已回退到绝对位置"
        : !running ? (prefs.pointerMode === "relative" ? "相对移动" : "绝对位置")
        : controls.locked ? "相对移动 · 已锁定"
          : prefs.pointerMode === "relative" ? "等待锁定" : "绝对位置",
      source: controls.source, count: samples.length,
      stats: running ? undefined : deviceIntervals(samples),
    });
  };
  const stop = (report = true) => {
    if (!running) return;
    running = false;
    cancelAnimationFrame(ticket);
    window.removeEventListener("resize", measure);
    window.removeEventListener("scroll", measure, true);
    observer.disconnect();
    if (report) read();
    controls.detach();
    samples.length = 0;
  };
  const controls = new PlayControls(host, { ...prefs, mode: "manual" }, false, {
    bounds: () => bounds,
    timestamp: (stamp) => stamp <= start + limitMs ? Math.round(stamp * 1000) : undefined,
    push: (event) => {
      if (event.kind !== "move") { read(); return; }
      if (event.deviceUs !== undefined && samples.length < packetLimit) samples.push(event.deviceUs);
    },
    pause: () => stop(), retry: () => stop(), stopAfterRound: () => stop(), change: read,
  });
  const tick = () => {
    const now = performance.now();
    if (controls.x !== x) {
      x = controls.x;
      bar.style.setProperty("--cursor", (100 * x / SKY_SCALE) + "%");
    }
    if (now >= start + limitMs || samples.length >= packetLimit) { stop(); return; }
    if (now >= refreshAt) {
      refreshAt = now + 250;
      read();
    }
    ticket = requestAnimationFrame(tick);
  };
  const observer = new ResizeObserver(measure);
  observer.observe(bar);
  window.addEventListener("resize", measure);
  window.addEventListener("scroll", measure, true);
  measure();
  controls.attach();
  tick();
  return stop;
}

function ms(value?: number) {
  return value === undefined ? "—" : (value / 1000).toFixed(2);
}

export function InputCheck({ prefs }: { prefs: PlaytestPreferences }) {
  const host = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const cancel = useRef<ReturnType<typeof startCheck> | undefined>(undefined);
  const [data, setData] = useState<Readout>();
  useLayoutEffect(() => () => { cancel.current?.(false); }, []);
  const stats = data?.stats;
  const duration = data?.seconds ?? 0;
  const mode = data?.mode ?? (prefs.pointerMode === "relative" ? "相对移动" : "绝对位置");
  const cells = [
    ["P50", ms(stats?.p50)], ["P95", ms(stats?.p95)], ["P99", ms(stats?.p99)],
    ["活动最大", ms(stats?.activeMaxUs)], ["总最大", ms(stats && (stats.size || stats.idle) ? stats.maxUs : undefined)],
    ["超过 8 ms", stats?.size ? (stats.over8 * 100).toFixed(2) + "%" : "—"],
  ];
  return <div tabIndex={-1} className="pt-input-check" ref={host} data-running={!!data?.running}>
    <div className="pt-row">
      <strong>六轨同押</strong>
      <span>已触发 {countLanes(data?.seen ?? 0)} / 6　最多同时 {data?.peak ?? 0} 轨</span>
      <Button compact icon={data?.running ? "pause" : "keys"} onClick={() => {
        if (data?.running) cancel.current?.();
        else cancel.current = startCheck(host.current!, rail.current!, prefs, setData);
      }}>{data?.running ? "停止并统计" : data ? "重新检查" : "开始检查"}</Button>
    </div>
    <div className="pt-bind-grid">
      {prefs.bindings.map((keys, i) => <div className="pt-check-key" key={i}
        data-seen={!!((data?.seen ?? 0) & (1 << i))} data-held={!!((data?.held ?? 0) & (1 << i))}>
        {keys.map((k) => <span className="truncate" key={k} title={keyName(k)}>{keyName(k)}</span>)}
      </div>)}
    </div>
    <div className="pt-row">
      <strong>鼠标采样</strong>
      <span>{mode} · {data?.source ?? "未采样"}</span>
      <span>{data?.count ?? 0} 点　{duration} / 30 s</span>
    </div>
    <div ref={rail} className="pt-check-rail" aria-hidden="true"><i /></div>
    <dl className="pt-check-stats">
      {cells.map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}
    </dl>
    {stats ? <>
      <p>单位 ms · {stats.size} 个活动间隔，含 {stats.same} 次同戳。排除 {stats.idle} 段超过 100 ms 的停顿。</p>
      <p>仅反映页面收到的事件间隔，受移动、设备和系统采样合并影响，无法直接推算硬件回报率。</p>
    </> : <>
      <p>试按主键、备用键或同押，并连续左右移动鼠标。按 Esc 提前结束，最长 30 秒。</p>
      <p>结束后显示事件间隔（ms）。此页使用当前键鼠设置，无需播放谱面，数据不会保存。</p>
    </>}
  </div>;
}
