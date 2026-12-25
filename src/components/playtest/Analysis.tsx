import { useMemo, useState, type ReactNode } from "react";
import { SKY_AREA_SAFE_DURATION_US } from "../../core";
import {
  ERROR_BIN_US, ERROR_RADIUS, emptyFieldBand, analyze, displacedSwipe, fieldReading, fieldUnderFlick, traceFor, traceIndex,
  type Family, type Judgement, type ReviewIndex, type FieldOverlay, type TracePoint,
} from "../../core/playtest";
import { visibleBand } from "../../playtest/fieldBand";
import { clockLabel, timeError } from "../../playtest/practice";
import type { RoundResult } from "../../playtest/runner";

export const names: Record<Family, string> = { tap: "Tap", hold: "Hold", flick: "Flick", sky: "SkyArea" };

const percent = (value: number) => (value * 100).toFixed(1) + "%";
type DisplacedSwipe = ReturnType<typeof displacedSwipe>;

function FieldReadout({ reading, startUs }: {
  reading: NonNullable<ReturnType<typeof fieldReading>>; startUs?: number;
}) {
  const { left, right, inside, safe } = reading;
  return <span className="pt-field-readout" data-warning={!inside} data-broken={safe.broken}>
    Field {startUs !== undefined && "(" + clockLabel(startUs) + ") "}{emptyFieldBand({ left, right }) ? "无可接范围" :
      percent(Math.max(0, left)) + " – " + percent(Math.min(1, right)) + (inside ? " · 区内" : " · 越界")}
    {safe.broken ? " · 强制失误剩余 " + (safe.remainingForcedMissUs / 1000).toFixed(1) + " ms" :
      " · 安全 " + (safe.remainingSafeUs / 1000).toFixed(1) + " ms"}
  </span>;
}

/** Zoom a short in-Field brush and keep the entire sweep and both bands
 * visible. Absolute percentage labels keep different records comparable. */
function traceAxis(points: TracePoint[], overlays: FieldOverlay[], sweep: DisplacedSwipe) {
  if (!overlays.length && !sweep) return { bottom: 0, top: 100 };
  let lo = sweep ? Math.max(0, Math.min(sweep.from, sweep.to)) : 1;
  let hi = sweep ? Math.min(1, Math.max(sweep.from, sweep.to)) : 0;
  for (const samples of [points, ...overlays.map(o => o.samples)]) {
    for (const p of samples) {
      lo = Math.min(lo, p.left, p.right, p.x);
      hi = Math.max(hi, p.left, p.right, p.x);
    }
  }
  const padding = Math.max(.04, (.28 - hi + lo) / 2);
  const bottom = Math.max(0, Math.floor((lo - padding) * 100 + 1e-8));
  const top = Math.min(100, Math.ceil((hi + padding) * 100 - 1e-8));
  return { bottom, top };
}

function TraceProbe({ points, event, overlays, project, sweep, children }: {
  points: TracePoint[]; event: Judgement; overlays: FieldOverlay[]; project: (x: number) => number;
  sweep: DisplacedSwipe; children: ReactNode;
}) {
  const { target: { timeUs: atUs }, evidenceUs, errorUs } = event;
  const inputUs = errorUs === undefined ? undefined : atUs + errorUs;
  const [index, setIndex] = useState(() => traceIndex(points, atUs));
  const p = points[index];
  const active = overlays.flatMap(overlay => {
    const reading = fieldReading(overlay, p);
    return reading ? [{ reading, startUs: overlay.span.startUs }] : [];
  });
  const first = points[0].timeUs;
  const span = Math.max(1, points.at(-1)!.timeUs - first);
  const x = 400 * (p.timeUs - first) / span;
  const status = p.forcedUs ? "强制失误" : p.inside ? "区内" : p.linked === false ? "未接入" : "区外";
  const hit = event.target.family === "flick" && p.inputIndex !== undefined && p.inputIndex === event.inputIndex;
  const direction = event.target.family === "flick" && event.target.note.direction === "left" ? "左划" : "右划";
  const label = clockLabel(p.timeUs, 6) + " · 光标 " + percent(p.x) + " · " +
    (hit ? "有效" + direction + "，落点" : "") + status;
  return <>
    <div className="pt-trace-probe" role="slider" tabIndex={0}
      aria-label="检查轨迹采样点" aria-valuemin={0} aria-valuemax={points.length - 1}
      aria-valuenow={index} aria-valuetext={label}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        setIndex(traceIndex(points, first + span * (event.clientX - box.left) / box.width));
      }}
      onKeyDown={(event) => {
        const steps: Record<string, number> = {
          ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: points.length - 1,
          Enter: traceIndex(points, atUs),
        };
        const next = steps[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setIndex(Math.min(points.length - 1, Math.max(0, next)));
      }}>
      <svg viewBox="0 0 400 142" role="img" aria-label="输入轨迹、目标范围和判定时刻">
        {children}
        <path d={"M" + x + " 0v140"} stroke="var(--cyan)" opacity={hit ? .3 : .7} />
        <circle cx={x} cy={project(p.x)} r="4.5" fill="#081419" stroke={hit ? "#ffdb82" : "var(--cyan)"} strokeWidth="2" />
      </svg>
    </div>
    <div className="pt-row"><small>{clockLabel(first)}</small><small>移动鼠标或按 ← → 查看</small>
      <small>{clockLabel(first + span)}</small></div>
    {(evidenceUs !== undefined || inputUs !== undefined) && <div className="pt-trace-jumps">
      <button type="button" onClick={() => setIndex(traceIndex(points, atUs))}>目标时刻</button>
      {inputUs !== undefined && <button type="button" onClick={() => setIndex(traceIndex(points, inputUs, event.inputIndex))}>
        划动 {timeError(errorUs)}</button>}
      {evidenceUs !== undefined && evidenceUs !== inputUs && evidenceUs !== atUs && <button type="button" className="pt-evidence"
        onClick={() => setIndex(traceIndex(points, evidenceUs))}>判档 {timeError(evidenceUs - atUs)}</button>}
    </div>}
    <output className="pt-sample">
      <strong>{label}</strong>
      {hit && sweep && <span className="pt-sweep-readout">贴边划动 · 原始位置 {percent(sweep.raw)} · 判定扫过 {percent(sweep.from)} → {percent(sweep.to)}</span>}
      <span>{!!overlays.length && "Flick "}{emptyFieldBand(p) ? "边界交叉，当前无可接范围" : "范围 " + percent(p.left) + " – " + percent(p.right)}
        {p.safeUs !== undefined && <> · 安全 {(p.safeUs / 1000).toFixed(1)} ms · 强制 {((p.forcedUs ?? 0) / 1000).toFixed(1)} ms</>}
      </span>
      {active.map(({ reading, startUs }, i) => <FieldReadout key={i} reading={reading}
        startUs={active.length > 1 ? startUs : undefined} />)}
      {!!overlays.length && !active.length && <span>所选时刻没有 Field</span>}
    </output>
  </>;
}

export function Trace({ result, event, review }: { result: RoundResult; event: Judgement; review: ReviewIndex }) {
  const { target } = event;
  const points = useMemo(() => traceFor(result.session, target, event.evidenceUs, event.inputIndex),
    [result, target, event.evidenceUs, event.inputIndex]);
  const overlays = useMemo(() => {
    if (!points.length || target.family !== "flick") return [];
    const a = points[0].timeUs, b = points.at(-1)!.timeUs;
    return review.fieldsFor(event, a, b).map(span => ({
      span, samples: fieldUnderFlick(result.session, target, span, a, b),
    })).filter(o => o.samples.length);
  }, [points, review, event, target, result]);
  if (!points.length || event.auto) return null;
  const first = points[0].timeUs;
  const last = points.at(-1)!.timeUs;
  const x = (time: number) => Math.round(4000 * (time - first) / Math.max(1, last - first)) / 10;
  const sweep = displacedSwipe(result.session, event);
  const { bottom, top } = traceAxis(points, overlays, sweep);
  const project = (ratio: number) => overlays.length || sweep
    ? 8 + 100 * (top - Math.max(bottom, Math.min(top, ratio * 100))) / (top - bottom)
    : 108 - 100 * ratio;
  const y = (ratio: number) => Math.round(project(ratio) * 10) / 10;
  const xy = (p: TracePoint, value: number) => x(p.timeUs) + "," + y(value);
  const sky = target.family === "sky";
  const contact = event.inputIndex === undefined || event.errorUs === undefined ? -1 :
    traceIndex(points, target.timeUs + event.errorUs, event.inputIndex);
  const sweepX = contact > 0 ? x(points[contact].timeUs) : 0;
  const band = (samples: TracePoint[]) => [...samples.map((p) => xy(p, visibleBand(p).left)),
    ...samples.slice().reverse().map((p) => xy(p, visibleBand(p).right))].join(" ");
  const safetyLine = (samples: TracePoint[]) =>
    samples.map((p) => x(p.timeUs) + "," + (135 - (p.safeUs ?? 0) / SKY_AREA_SAFE_DURATION_US * 16)).join(" ");
  const outside: { a: number; b: number; broken: boolean }[] = [];
  for (const track of sky ? [points] : overlays.map(o => o.samples)) {
    const base = outside.length;
    for (let i = 0; i < track.length - 1; i++) {
      const p = track[i], b = track[i + 1].timeUs;
      if ((p.inside && !p.forcedUs) || b === p.timeUs) continue;
      const prev = outside.length > base ? outside.at(-1) : undefined;
      if (prev?.b === p.timeUs && prev.broken === !!p.forcedUs) prev.b = b;
      else outside.push({ a: p.timeUs, b, broken: !!p.forcedUs });
    }
  }
  const legend = <>
    <p>青线为输入，紫带为{sky ? "含容差边界" : "目标宽度"}，白线为目标时刻。</p>
    {sweep && <p>光标停在边缘时仍可有相对位移。金色虚线表示该笔位移参与判定的范围。点「划动」看具体数值。</p>}
    {!!overlays.length && <p>绿带包含 Field 两侧容差，绿线为安全值，橙色为越界，红色为强制失误。</p>}
    {sky && <p>绿线为安全值，橙色为越界，红色为强制失误。短暂越界可能小于一个像素，按 Enter 可回到判定点。</p>}
    {!sky && <p>目标方向 {target.family === "flick" && target.note.direction === "left" ? "向左 ←" : "向右 →"} ·
      {event.evidenceUs !== undefined ? " 判档依据 " + timeError(event.evidenceUs - target.timeUs) : " 未获得有效划动"}
      {contact > 0 && "。金圈标记有效划动的落点，扫过目标后可以停在区外。"}</p>}
  </>;
  return <div className="pt-trace">
    <div className="pt-row"><span>鼠标轨迹</span><small>{overlays.length || sweep
      ? "纵轴 SKY " + bottom + "% – " + top + "%" : "横轴为时间，纵轴为 SKY 横坐标"}</small></div>
    <TraceProbe points={points} event={event} overlays={overlays} project={project} sweep={sweep} key={target.index}>
      <rect width="400" height="116" rx="5" fill="#0a111c" />
      {[8, 58, 108].map((v) => <path key={v} d={"M0 " + v + "h400"} stroke="#213149" />)}
      <polygon points={band(points)} fill="#9070ec" fillOpacity=".23" stroke="#c5a2fc" strokeWidth="1.3" />
      {overlays.map(({ samples }, i) => <g key={i} className="pt-field-overlay" stroke="var(--success)">
        <polygon points={band(samples)} fill="var(--success)" fillOpacity=".15" strokeDasharray="5 3" strokeWidth="1.3" />
        <polyline points={safetyLine(samples)} strokeWidth="1.8" fill="none" />
      </g>)}
      {outside.map(({ a, b, broken }, i) => <rect key={i} x={x(a)} y="116" height="19" width={x(b) - x(a)}
        fill={broken ? "var(--danger)" : "var(--warning)"} opacity=".34" />)}
      <polyline points={points.map((p) => xy(p, p.x)).join(" ")} stroke="var(--cyan)" fill="none" strokeWidth="2.5" />
      <path d={"M" + x(target.timeUs) + " 0v140"} stroke="white" strokeDasharray="4 4" />
      {sky && <polyline points={safetyLine(points)}
        stroke="var(--success)" strokeWidth="1.8" fill="none" />}
      {event.errorUs !== undefined && <path d={"M" + x(target.timeUs + event.errorUs) + " 0v112"}
        stroke="var(--cyan)" strokeDasharray="2 2" />}
      {contact > 0 && <g stroke="#ffdb82" strokeWidth="2">
        {sweep
          ? <g transform={"translate(" + sweepX + " 0)"}>
            <path d={`M0 ${y(sweep.from)}V${y(sweep.to)}`} strokeDasharray="4 2" strokeWidth="3" />
            <path d={`M-4 ${y(sweep.from)}h8M-4 ${y(sweep.to)}h8`} />
          </g>
          : <path d={"M" + xy(points[contact - 1], points[contact - 1].x) + "L" + xy(points[contact], points[contact].x)} />}
        <circle cx={sweepX} cy={y(points[contact].x)} r="3" fill="#0a111c" />
      </g>}
      {event.evidenceUs !== undefined && event.evidenceUs !== target.timeUs &&
        event.evidenceUs - target.timeUs !== event.errorUs &&
        <path d={"M" + x(event.evidenceUs) + " 0v112"} stroke="#ffdb82" strokeWidth="1.5" strokeDasharray="5 3" />}
    </TraceProbe>
    {overlays.length ? <details className="pt-field-legend">
      <summary>图例　紫带 Flick · 绿带 Field · 青线 输入 · 绿线 安全值</summary>
      {legend}
    </details> : legend}
  </div>;
}

type Analysis = ReturnType<typeof analyze>;

function Trend({ data, result }: { data: Analysis; result: RoundResult }) {
  const { startUs, endUs } = result.plan.range;
  const span = Math.max(1, endUs - startUs);
  const bins = Array.from({ length: 80 }, () => ({ n: 0, min: Infinity, max: -Infinity, sum: 0 }));
  let limit = 50_000;
  for (const e of data.timed) {
    const i = Math.min(79, Math.floor((e.target.timeUs - startUs) / span * 80));
    const bin = bins[i];
    const v = e.errorUs!;
    limit = Math.max(limit, Math.ceil(Math.abs(v) / 50000) * 50000);
    bin.n++;
    bin.sum += v;
    bin.min = Math.min(bin.min, v);
    bin.max = Math.max(bin.max, v);
  }
  const y = (value: number) => 65 - value / limit * 55;
  return <div className="pt-plot">
    <div className="pt-row"><h3>偏差随谱时变化</h3><small>点为平均 · 线为范围</small></div>
    <svg viewBox="0 0 460 130" role="img" aria-label="时间偏差走势">
      <rect x="42" y="6" width="416" height="118" fill="#0c131e" />
      {[limit, 0, -limit].map((v) => <g key={v}>
        <text x="35" y={y(v) + 4} textAnchor="end">{v / 1000}</text>
        <path d={"M42 " + y(v) + "h416"} stroke="#354359" />
      </g>)}
      {bins.map((b, i) => b.n > 0 && <g key={i}>
        <title>{clockLabel(startUs + i * span / 80)} · {b.n} 次 · {timeError(b.sum / b.n)}</title>
        <path d={"M" + (45 + i * 5.15) + " " + y(b.min) + "V" + y(b.max)} stroke="#b29ee8" strokeWidth="2" />
        <circle cx={45 + i * 5.15} cy={y(b.sum / b.n)} r="2.6" fill="var(--cyan)" />
      </g>)}
    </svg>
    <div className="pt-row"><small>{clockLabel(startUs)}</small><small>{clockLabel(endUs)}</small></div>
  </div>;
}

export function TimingPanel({ data, result }: { data: Analysis; result: RoundResult }) {
  const { stats, histogram, groups, lanes } = data;
  const peak = Math.max(1, ...histogram);
  return <div className="pt-analysis">
    <div className="pt-analysis-head pt-row">
      <h3>手动时差 · {data.timed.length} 次</h3>
      {stats && <span>平均 {timeError(stats.mean)}　 中位 {timeError(stats.median)}　 标准差 {(stats.sd / 1000).toFixed(1)} ms</span>}
      <small>不计辅助、持续采样或 BREAK</small>
    </div>
    {!!stats && <div className="pt-pair">
      <div className="pt-plot">
        <div className="pt-row"><h3>偏差分布</h3><small>每格 10 ms · 两端含超出值</small></div>
        <div className="pt-histogram" role="img" aria-label="时间偏差直方图">{histogram.map((n, i) => {
          const us = (i - ERROR_RADIUS) * ERROR_BIN_US;
          return <span key={i} title={timeError(us, 0) + " · " + n + " 次"}
            style={{ height: 2 + n / peak * 78 + "%", background: us < 0 ? "var(--purple)" : us ? "var(--cyan)" : "var(--success)" }}>
            {n > 0 && <b data-large={n >= 100}>{n}</b>}
          </span>;
        })}</div>
        <div className="pt-axis"><small>≤ −95</small><small>0 ms</small><small>≥ +95</small></div>
      </div>
      <Trend data={data} result={result} />
    </div>}
    {!stats && <p>本轮没有可计算时差的手动命中。可在判定记录中查看自动、持续和失误事件。</p>}
    <div className="pt-pair">
      <table><caption>音符类型 · 按计分点</caption>
        <thead><tr><th>类型</th><th>共计</th><th>Shiny</th><th>Perfect</th><th>NEAR</th><th>BREAK</th><th>中位偏差</th></tr></thead>
        <tbody>{(Object.keys(names) as Family[]).map((key) => {
          const g = groups[key];
          return <tr key={key}><td>{names[key]}</td><td>{g.total}</td><td>{g.counts.exactPlus}</td>
            <td>{g.counts.exact}</td><td>{g.counts.near}</td><td>{g.counts.break}</td><td>{timeError(g.stats?.median)}</td></tr>;
        })}</tbody>
      </table>
      <table><caption>实际按下的轨道 · 仅地面头部</caption>
        <thead><tr><th>轨道</th><th>输入</th><th>Early</th><th>Late</th><th>平均偏差</th><th>标准差</th></tr></thead>
        <tbody>{lanes.map((lane, index) => {
          const s = lane.stats;
          return <tr key={index}><td>{["左侧", 1, 2, 3, 4, "右侧"][index]}</td><td>{lane.total}</td><td>{s?.early ?? 0}</td>
            <td>{s?.late ?? 0}</td><td>{timeError(s?.mean)}</td><td>{s ? (s.sd / 1000).toFixed(1) + " ms" : "—"}</td></tr>;
        })}</tbody>
      </table>
    </div>
  </div>;
}
