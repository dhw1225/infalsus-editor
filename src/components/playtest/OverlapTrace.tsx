import { useMemo } from "react";
import type { Coverage, Judgement, ReviewIndex } from "../../core/playtest";
import { keyName } from "../../playtest/preferences";
import { clockLabel } from "../../playtest/practice";

const duration = (us: number) => +(us / 1000).toFixed(3) + " ms";

function KeyStrip({ coverage, event, bindings }: {
  coverage: Coverage; event: Judgement; bindings: readonly (readonly string[])[];
}) {
  const { startUs, endUs, runs, instantGaps, overlapsUs, uncoveredUs, hold } = coverage;
  if (startUs >= endUs) return null;
  const tracks = Array.from({ length: hold.laneSpan }, (_, i) => hold.laneStart + i);
  const x = (t: number) => 52 + 344 * (t - startUs) / (endUs - startUs);
  const height = 8 + tracks.length * 30;
  const press = event.target.part === "head" ? event.evidenceUs : undefined;
  return <section className="pt-trace pt-handoff">
    <div className="pt-row"><span>宽 Hold · 按键覆盖</span><small>{clockLabel(startUs)} — {clockLabel(endUs)}</small></div>
    <svg viewBox={`0 0 400 ${height}`} role="img" aria-label="按轨道显示按住时段、全松间隙与目标时刻">
      <rect width="400" height={height} rx="5" fill="#0a111c" />
      {tracks.map((lane, i) => {
        const name = bindings[lane]?.map(keyName).join("/") ?? "";
        return <g key={lane} transform={`translate(0 ${i * 30 + 8})`}>
          <title>{name}</title>
          <text x="7" y="16" fill="#c6d7e9" fontSize="14">
            {name.length > 3 ? lane + " 轨" : lane + " " + name}
          </text>
          <rect x="52" width="344" height="22" rx="3" fill="#1e3046" />
          {runs.map(({ from, to, mask }) => !!(mask & (1 << lane)) &&
            <rect key={from} x={x(from)} width={x(to) - x(from)} height="22" rx="2"
              fill={mask & (mask - 1) ? "#80f8c2" : "#49cee3"} opacity=".85" />)}
        </g>;
      })}
      {runs.filter(r => !r.mask).map(({ from, to }) => <rect key={from} x={x(from)}
        width={Math.max(.7, x(to) - x(from))} height={height} fill="var(--danger)" opacity=".55" />)}
      <path d={`M${x(event.target.timeUs)} 0v${height}`} stroke="white" strokeWidth="2" strokeDasharray="4 4" />
      {press !== undefined && press >= startUs && press <= endUs &&
        <path d={`M${x(press)} 0v${height}`} stroke="#ffdb82" strokeWidth="2" />}
      {instantGaps.map((at, i) => <path key={i} d={`M${x(at)} 0v${height}`} stroke="var(--danger)" strokeWidth="2" />)}
    </svg>
    <output className="pt-sample">
      <strong>图内多轨同时按住 {duration(overlapsUs)} · 全松 {duration(uncoveredUs)}</strong>
      {!!instantGaps.length && <span className="pt-warning">同一时刻先全松再按下 {instantGaps.length} 次</span>}
      {event.interruptedUs !== undefined &&
        <span className="pt-warning">引起本次降档的全松时刻 {clockLabel(event.interruptedUs, 6)}</span>}
    </output>
    <p>青色为按住，绿色为多轨重叠，红色为全松。{press === event.target.timeUs ? "金线处按下与目标重合" :
      "白线是目标时刻" + (press !== undefined && press >= startUs && press <= endUs ? "，金线是按下时刻" : "")}。</p>
  </section>;
}

export function HandoffTrace({ review, event, bindings }: {
  review: ReviewIndex; event: Judgement; bindings: readonly (readonly string[])[];
}) {
  const traces = useMemo(() => review.handoffs(event), [review, event]);
  return traces.map(coverage => <KeyStrip key={coverage.hold.id} coverage={coverage} event={event} bindings={bindings} />);
}
