import { useEffect, useMemo, useState } from "react";
import { PACE_LIMIT, rank, type Grade, type analyze } from "../../core/playtest";
import { modeHint, timeError, type PracticeSource } from "../../playtest/practice";
import type { RoundResult } from "../../playtest/runner";
import { displayNames, gradeNames } from "./judgementLabels";

interface OverviewProps {
  source: PracticeSource;
  result: RoundResult;
  data: ReturnType<typeof analyze>;
  show: (filter: string) => void;
}
const families = { tap: "Tap", hold: "Hold", sky: "Field", flick: "Flick" } as const;
const grades: Grade[] = ["exactPlus", "exact", "near", "break"];

/** A small print made from this run's note density for charts without jacket art. */
function ChartPrint({ result }: Pick<OverviewProps, "result">) {
  const bars = useMemo(() => {
    const { startUs, endUs } = result.plan.range;
    const bins = new Uint32Array(70);
    for (const { target } of result.session.state.events) {
      bins[Math.floor((target.timeUs - startUs) / (endUs - startUs) * bins.length)]++;
    }
    const peak = Math.max(1, ...bins);
    return Array.from(bins, (n) => Math.sqrt(n / peak));
  }, [result]);
  return <svg viewBox="0 0 320 320" aria-hidden="true" className="pt-print">
    <defs>
      <linearGradient id="print-ribbon" x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#c9fffa" /><stop offset=".36" stopColor="#54dde5" /><stop offset="1" stopColor="#9972f8" />
      </linearGradient>
    </defs>
    <g fill="none" stroke="url(#print-ribbon)" transform="translate(160 145) rotate(-32)">
      {Array.from({ length: 27 }, (_, i) => <ellipse key={i} ry={44 + i * 2.55} rx={134 - i * 2.9}
        transform={"rotate(" + i * 3.1 + ")"} strokeWidth={i % 9 ? 0.75 : 1.7} opacity={1 - i / 42} />)}
      <path d="M-230 0H230 M0 -240V240" opacity=".38" />
      <path d="M-40 -37L52 0L-40 37L-16 0Z" fill="url(#print-ribbon)" />
      <path d="M-40 -37L52 0L-16 0Z" fill="#f0ffff" />
    </g>
    <g fill="#95f4ff">
      {bars.map((v, i) => <rect key={i} x={21 + i * 4} y={295 - v * 23} width={2} height={2 + v * 23} />)}
    </g>
  </svg>;
}

function Jacket({ source, result }: Pick<OverviewProps, "source" | "result">) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!source.jacket) return;
    const next = URL.createObjectURL(source.jacket);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [source.jacket]);
  return <figure className="pt-jacket">
    {url ? <img src={url} alt="工程曲绘" onError={() => setUrl(undefined)} /> : <ChartPrint result={result} />}
    <figcaption>
      {source.artist && <strong className="truncate" title={source.artist}>{source.artist}</strong>}
      <span>{source.chart.notes.length} 个音符　·　{result.session.state.score.total} 个计分点</span>
    </figcaption>
  </figure>;
}

export function Outcome({ result }: Pick<OverviewProps, "result">) {
  const { score } = result.session.state;
  const level = score.total ? rank(score.resultPoints) : "—";
  return <>
    <div className="pt-rank" aria-label="评级" data-level={level}>{level}</div>
    <div className="pt-metric pt-final-score">
      <b>{score.resultPoints.toLocaleString("en-US")}</b>
      <span>{score.total ? score.completion : "区间内无计分点"}</span>
    </div>
    <div className="pt-metric">
      <b>{score.total ? (score.accuracy * 100).toFixed(2) + "%" : "—"}</b><span>准确率</span>
    </div>
    <div className="pt-metric"><b>{score.maxCombo}</b><span>最高连击 / {score.total}</span></div>
  </>;
}

function Gauge({ result }: Pick<OverviewProps, "result">) {
  const { total, paceValue, counts } = result.session.state.score;
  if (!total) return null;
  const label = paceValue && Math.abs(paceValue) < .005 ? (paceValue < 0 ? "略低于 0" : "略高于 0")
    : (paceValue > 0 ? "+" : "") + paceValue.toFixed(2);
  return <div className="pt-clear" data-sign={paceValue < 0 ? "loss" : counts.break ? "gain" : "linked"}
    title="通关槽初始值 +15，每次 BREAK 扣 1。结算时低于 0 则未通过。">
    <span>通关槽</span>
    <div role="meter" aria-label="通关槽" aria-valuemin={-PACE_LIMIT} aria-valuemax={PACE_LIMIT}
      aria-valuenow={paceValue} className="pt-gauge">
      <i style={{ transform: "scaleX(" + paceValue / PACE_LIMIT + ")" }} />
    </div>
    <strong>{label}</strong>
  </div>;
}

export function Overview({ result, data, source, show }: OverviewProps) {
  const { score } = result.session.state;
  const { stats, groups } = data;
  return <div className="pt-overview">
    <div className="pt-overview-data">
      <div className="pt-achievement"><Outcome result={result} /></div>
      <Gauge result={result} />
      <div className="pt-distribution">
        <div className="pt-grade-heading">
          <h3>判定分布</h3>
          <span>占比</span>
          {Object.values(families).map((name) => <span key={name}>{name}</span>)}
          <span>合计</span>
        </div>
        {grades.map((grade) => {
          const count = score.counts[grade];
          const percent = score.total ? 100 * count / score.total : 0;
          return <button type="button" key={grade} data-grade={grade} onClick={() => show(grade)}
            aria-label={gradeNames[grade] + " " + count + " 条记录"}>
            <span>{displayNames[grade]}{grade.startsWith("exact") && <small>{gradeNames[grade]}</small>}</span>
            <span className="pt-ratio">
              {score.total ? percent.toFixed(1) + "%" : "—"}
              <i><i style={{ width: percent + "%" }} /></i>
            </span>
            {(Object.keys(families) as (keyof typeof families)[]).map((key) =>
              <span key={key} data-empty={!groups[key].counts[grade]}>{groups[key].counts[grade]}</span>)}
            <b>{count}</b>
          </button>;
        })}
      </div>
      <div className="pt-overview-bias">
        <button type="button" onClick={() => show("early")}>Early <b>{stats?.early ?? "—"}</b></button>
        <button type="button" onClick={() => show("late")}>Late <b>{stats?.late ?? "—"}</b></button>
        <span>{stats ? "手动时差中位数 " + timeError(stats.median) : "无可计时的手动命中"}</span>
      </div>
    </div>
    <div className="pt-art">
      <Jacket result={result} source={source} />
      <span>{modeHint[result.plan.prefs.mode]}{data.total.assisted > 0 && " · 辅助 " + data.total.assisted + " 项"}</span>
    </div>
  </div>;
}
