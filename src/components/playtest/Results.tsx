import { useMemo, useState } from "react";
import { rationalToNumber, skyAreaBoundsAt, TimingMap } from "../../core";
import {
  analyze, pointerIntervals, ReviewIndex, type Family, type Grade, type Judgement, type Reason, type Target,
} from "../../core/playtest";
import { clockLabel, modeNames, timeError, type PracticeSource } from "../../playtest/practice";
import type { RoundResult } from "../../playtest/runner";
import { Button } from "../../ui/Button";
import { names, TimingPanel, Trace } from "./Analysis";
import { HandoffTrace } from "./OverlapTrace";
import { gradeNames } from "./judgementLabels";
import { Outcome, Overview } from "./Overview";

interface ResultProps {
  priorBest?: number;
  result: RoundResult;
  source: PracticeSource;
  closeReview?: () => void;
  title: string;
  difficulty: string;
  exit: (target?: Target) => void;
  practice: (target: Target) => void;
  reset: () => void;
  again: () => void;
  whole: () => void;
  replay: () => void;
}

const gradeOrder: Grade[] = ["exactPlus", "exact", "near", "break"];
const reasons: Record<Reason, string> = {
  premature: "按下过早，落入提前 BREAK 窗口。",
  unplayed: "窗口内没有分配到新的按下。检查提前按住或重叠候选。",
  released: "采样窗口内没有覆盖该 Hold 的有效按住状态。",
  interrupted: "持续段曾完全松开，本次采样降为 NEAR。",
  "no-motion": "窗口内没有超过最小位移的同向划动。",
  direction: "检测到反方向扫过目标，未检测到有效的正确方向。",
  outside: "检测到移动，扫过范围未与目标相交。",
  unlinked: "有效期内未接入空域。",
  penalty: "安全值已耗尽，目标处于断连惩罚期。",
};

function lane(index: number) { return index === 0 ? "左侧" : index === 5 ? "右侧" : String(index); }
function place(target: Target): string {
  if (target.family === "sky") {
    const { left, right } = skyAreaBoundsAt(target.span.segment, target.timeUs);
    if (left > right) return "边界交叉";
    return Math.round(left * 100) + "–" + Math.round(right * 100) + "%";
  }
  if (target.family === "flick") return (target.note.direction === "left" ? "← " : "→ ") +
    Math.round((target.left + target.right) / 20_000) + "%";
  const { laneStart, laneSpan } = target.note;
  return lane(laneStart) + (laneSpan > 1 ? "–" + lane(laneStart + laneSpan - 1) : "");
}

function beatPosition(timing: TimingMap, timeUs: number) {
  const beats = timing.beatAt(timeUs);
  const length = rationalToNumber(timing.barBeatsAt(timeUs));
  const bar = Math.floor((beats + 1e-7) / length);
  return (bar + 1) + " 小节 · " + Number((beats - bar * length + 1).toFixed(3)) + " 拍";
}

type DetailProps = Pick<ResultProps, "result" | "exit" | "practice">;
function Detail({ event, result, review, exit, practice }: DetailProps & { event: Judgement; review: ReviewIndex }) {
  const { target, grade, reason, errorUs } = event;
  const timing = useMemo(() => new TimingMap(result.session.chart.source), [result]);
  return <aside className="pt-detail">
    <div className="pt-row">
      <strong>{names[target.family]} · {{ head: "头部", tick: "持续采样", tail: "尾部采样" }[target.part]}</strong>
      <b data-grade={grade}>{gradeNames[grade]}</b>
    </div>
    <div className="pt-entry-meta">
      <p>{clockLabel(target.timeUs)} · {beatPosition(timing, target.timeUs)}</p>
      <p>{target.family === "sky" && <>分段 {clockLabel(target.span.segment.startUs)} — {clockLabel(target.span.segment.endUs)} · </>}
        位置 {place(target)}
        {event.lane !== undefined && " · 按下 " + lane(event.lane) + " 轨 / " + event.code}</p>
    </div>
    <div className="pt-entry-meta">
      {errorUs !== undefined && <p>输入偏差 {timeError(errorUs, 3)} · {errorUs < 0 ? "Early" : errorUs ? "Late" : "准时"}</p>}
      <p className={reason ? "pt-warning" : ""}>{reason ? reasons[reason] : event.auto ? "本项由辅助操作完成。" :
        target.family === "sky" && event.evidenceUs !== undefined && event.evidenceUs > target.timeUs
        ? "空域晚接 " + timeError(event.evidenceUs - target.timeUs, 3) + "，不计入手动时差。" :
        target.part === "head" ? "手动命中" : "持续采样不记录敲击时差。"}</p>
    </div>
    <div className="pt-pair">
      <Button compact icon="center" onClick={() => exit(target)}>定位到编辑器</Button>
      <Button compact icon="loop" onClick={() => practice(target)}>练习附近</Button>
    </div>
    {!event.auto && (target.family === "tap" || target.family === "hold"
      ? <HandoffTrace review={review} event={event} bindings={result.recording.settings.bindings} />
      : <Trace result={result} event={event} review={review} />)}
  </aside>;
}

const PAGE_SIZE = 80;
function Records({ result, exit, practice, filter, setFilter }: DetailProps & {
  filter: string; setFilter: (s: string) => void;
}) {
  const [family, setFamily] = useState("all");
  const [selected, setSelected] = useState<Judgement>();
  const [page, setPage] = useState(0);
  const review = useMemo(() => new ReviewIndex(result.session), [result]);
  const records = useMemo(() => result.session.state.events.filter((e) =>
    (family === "all" || family === e.target.family) && (filter === "all" || filter === e.grade ||
      (filter === "early" && e.errorUs !== undefined && e.errorUs < 0) ||
      (filter === "late" && e.errorUs !== undefined && e.errorUs > 0) ||
      (filter === "errors" && (e.grade === "near" || e.grade === "break"))))
    .sort((a, b) => a.target.timeUs - b.target.timeUs || a.target.index - b.target.index),
  [result, filter, family]);
  const pages = Math.ceil(records.length / PAGE_SIZE);
  const number = Math.max(0, Math.min(page, pages - 1));
  const visible = records.slice(number * PAGE_SIZE, (number + 1) * PAGE_SIZE);
  const detail = selected && visible.includes(selected) ? selected : visible[0];

  return <div className="pt-records">
    <div className="pt-record-list">
      <div className="pt-row pt-filters">
        <select aria-label="判定筛选" value={filter} onChange={(e) => { setPage(0); setFilter(e.target.value); }}>
          <option value="all">全部判定</option><option value="errors">NEAR 和 BREAK</option>
          {gradeOrder.map((key) => <option key={key} value={key}>{gradeNames[key]}</option>)}
          <option value="early">Early</option><option value="late">Late</option>
        </select>
        <select aria-label="音符筛选" value={family} onChange={(e) => { setPage(0); setFamily(e.target.value); }}>
          <option value="all">全部类型</option>
          {(Object.keys(names) as Family[]).map((key) => <option key={key} value={key}>{names[key]}</option>)}
        </select>
        <span>{records.length} 条</span>
        {pages > 1 && <><Button compact variant="quiet" icon="left" aria-label="上一页" disabled={number === 0}
          onClick={() => setPage(number - 1)} />{number + 1} / {pages}
          <Button compact variant="quiet" icon="right" aria-label="下一页" disabled={number + 1 >= pages}
            onClick={() => setPage(number + 1)} /></>}
      </div>
      <div className="pt-table-scroll" key={number + family + filter}>
        <table>
          <thead><tr><th>谱面时间</th><th>类型</th><th>轨道</th><th>判定</th><th>时差</th><th>定位</th></tr></thead>
          <tbody>{visible.map((e) => <tr key={e.target.index} data-active={e === detail} data-grade={e.grade}
            onClick={() => setSelected(e)}>
            <td><button type="button" aria-label={"查看 " + clockLabel(e.target.timeUs)}>{clockLabel(e.target.timeUs)}</button></td>
            <td>{names[e.target.family]} {e.target.part === "head" ? "" : e.target.part === "tail" ? "尾" : "·"}</td>
            <td>{place(e.target)}</td>
            <td><b data-grade={e.grade}>{gradeNames[e.grade]}</b></td>
            <td>{e.auto ? "AUTO" : timeError(e.errorUs)}</td>
            <td><Button compact icon="center" variant="quiet" tip="选中音符并返回编辑器"
              aria-label={"定位 " + clockLabel(e.target.timeUs)} onClick={() => exit(e.target)} /></td>
          </tr>)}</tbody>
        </table>
        {!detail && <p>这个筛选条件下没有判定记录。</p>}
      </div>
    </div>
    {detail && <Detail key={detail.target.index} event={detail} result={result} review={review} exit={exit} practice={practice} />}
  </div>;
}

function Rounds({ result }: { result: RoundResult }) {
  const samples = useMemo(() => pointerIntervals(result.recording.inputs, result.plan.rate), [result]);
  const rounds = result.rounds;
  const mean = rounds.reduce((sum, r) => sum + r.accuracy, 0) / rounds.length;
  const best = rounds.reduce((b, r) => b.points >= r.points ? b : r);
  return <div className="pt-rounds">
    <div className="pt-pair">
      <div>
        <h3>共 {rounds.length} 轮 · 平均 {(mean * 100).toFixed(2)}% · 最佳第 {best.round} 轮</h3>
        <table><thead><tr><th>轮次</th><th>得分</th><th>准确率</th><th>最高连击</th><th>BREAK</th></tr></thead>
          <tbody>{rounds.slice(-200).reverse().map((r) => <tr key={r.round}>
            <td>{r.round}</td><td>{r.points}</td><td>{(r.accuracy * 100).toFixed(2)}%</td><td>{r.combo}</td><td>{r.breaks}</td>
          </tr>)}</tbody>
        </table>
        <p>显示最近 200 轮的汇总，详细输入只保留最后一轮。</p>
      </div>
      <div>
        <h3>{result.replaying ? "回放输入" : "本轮输入"}</h3>
        <p>时钟 {result.clockSource} · 指针 {result.pointerSource} · {result.recording.settings.pointerMode}</p>
        <p>最大待处理 {result.maxPending} 条 · 补算 {result.session.revisions} 次</p>
        <p>鼠标事件间隔 · {samples.size} 个活动间隔 · {samples.same} 个同时间戳</p>
        {samples.size > 0 && <>
          <p>P50 {(samples.p50 / 1000).toFixed(2)} ms　P95 {(samples.p95 / 1000).toFixed(2)} ms　P99 {(samples.p99 / 1000).toFixed(2)} ms</p>
          <p>活动最大 {((samples.activeMaxUs ?? 0) / 1000).toFixed(2)} ms · 超过 8 ms {(samples.over8 * 100).toFixed(2)}%</p>
        </>}
        <p>总最大 {(samples.maxUs / 1000).toFixed(2)} ms · 排除 {samples.idle} 段超过 100 ms 的停顿</p>
        <p>以上是页面收到的事件间隔，受移动速度、停顿和系统合并采样影响，不能直接换算为硬件回报率。</p>
      </div>
    </div>
  </div>;
}

export function PracticeRest({ result, title, exit, reset, again, review }:
  Pick<ResultProps, "result" | "title" | "exit" | "reset" | "again"> & { review: () => void }) {
  const { plan, session, rounds, replaying } = result;
  const { score, events } = session.state;
  const miss = events.find((e) => e.grade === "break");
  return <section className="pt-rest" aria-label="练习间歇">
    <header>
      <span className="pt-eyebrow">PRACTICE　/　{replaying ? "练习回放" : "第 " + rounds.length + " 轮"}</span>
      <strong className="truncate">{title}</strong>
      <span>{modeNames[plan.prefs.mode]} · {plan.label} · {plan.rate}×</span>
    </header>
    <div className="pt-rest-bar">
      <div className="pt-row">
        <time>{clockLabel(plan.range.startUs)} — {clockLabel(plan.range.endUs)}</time>
        <span>{score.total ? score.total + " 个计分点" : "区间内无计分点"}</span>
        <b data-grade="near">{score.counts.near} NEAR</b><b data-grade="break">{score.counts.break} BREAK</b>
        {miss && <Button compact icon="center" variant="quiet" onClick={() => exit(miss.target)}>定位首个失误</Button>}
      </div>
      <div className="pt-row">
        <Button icon="left" onClick={() => exit()}>返回编辑器</Button>
        <Button icon="settings" onClick={reset}>调整区间</Button>
        <Button icon="timing" onClick={review}>练习记录</Button>
        <Button variant="primary" icon="reset" aria-label="重试本轮" onClick={again}>
          {plan.repeat ? "继续练习" : "重试本轮"} · F9
        </Button>
      </div>
    </div>
  </section>;
}

export function Results(props: ResultProps) {
  const { result, title, difficulty, exit, practice, reset, again, whole, replay } = props;
  const { plan, session, replaying, rounds } = result;
  const { score, events } = session.state;
  const data = useMemo(() => analyze(events), [events]);
  const [tab, setTab] = useState(props.closeReview ? 0 : -1);
  const [filter, setFilter] = useState(score.counts.break || score.counts.near ? "errors" : "all");
  const practiceLog = !!props.closeReview;
  const delta = props.priorBest === undefined ? undefined : score.resultPoints - props.priorBest;
  const show = (key: string) => { setFilter(key); setTab(0); };
  return <section className="pt-result" aria-label={practiceLog ? "练习记录" : "试玩结算"} data-practice={practiceLog}
    data-failed={score.completion === "Dive Failed"}
    data-overview={tab === -1}>
    <header className="pt-row">
      <div className="pt-result-title">
        <div className="pt-eyebrow">{practiceLog ? "PRACTICE · 练习记录" : replaying ? "REPLAY · 回放结算" : "PLAYTEST · 试玩结算"}　{difficulty}</div>
        <h1 className="truncate" title={title}>{title}</h1>
        <div className="pt-caption">
          <b>{modeNames[plan.prefs.mode]}</b> · {plan.label} · {plan.rate}× · 流速 {plan.chartSpeed.toFixed(1)}
          {plan.prefs.mirror && " · 镜像"}
          {plan.repeat && " · 第 " + rounds.length + " 轮"}
          {tab === -1 && delta !== undefined && <span className="pt-comparison" data-loss={delta < 0}
            title="仅比较本次打开试玩后，相同输入、偏移、倍率、流速和镜像设置下的手动全谱成绩">
            此前最佳 {props.priorBest?.toLocaleString("en-US")}　<strong>{delta > 0 ? "+" : ""}{delta.toLocaleString("en-US")}</strong>
          </span>}
        </div>
      </div>
      {practiceLog ? <Button icon="left" onClick={props.closeReview}>返回练习</Button> :
        tab !== -1 && <Outcome result={result} />}
    </header>
    {tab !== -1 && <div className="pt-totals">
      {gradeOrder.map((key) => <button key={key} type="button" data-grade={key} aria-pressed={tab === 0 && filter === key}
        onClick={() => { setTab(0); setFilter(key); }}>
        <span>{gradeNames[key]}</span><b>{score.counts[key]}</b>
      </button>)}
      {(["early", "late"] as const).map((key) => <button key={key} type="button" aria-pressed={tab === 0 && filter === key}
        onClick={() => { setTab(0); setFilter(key); }}>
        <span>{key === "early" ? "Early" : "Late"}</span><b>{data.stats?.[key] ?? 0}</b>
      </button>)}
    </div>}
    <div className="pt-tabs" role="group" aria-label="结算分析">
      {!practiceLog && <button type="button" aria-pressed={tab === -1} onClick={() => setTab(-1)}>全谱总览</button>}
      {["判定记录", "时间分析", "轮次与设备"].map((name, i) => <button type="button" key={name}
        onClick={() => setTab(i)} aria-pressed={tab === i}>{name}</button>)}
      <small>{clockLabel(plan.range.startUs)} — {clockLabel(plan.range.endUs)}</small>
    </div>
    <div className="pt-tab-content" key={tab}>
      {tab === -1 && <Overview result={result} source={props.source} data={data} show={show} />}
      {tab === 0 && <Records result={result} exit={exit} practice={practice} filter={filter} setFilter={setFilter} />}
      {tab === 1 && <TimingPanel data={data} result={result} />}
      {tab === 2 && <Rounds result={result} />}
    </div>
    <footer className="pt-row">
      <Button icon="left" onClick={() => exit()}>返回编辑器</Button>
      <Button icon="settings" variant="quiet" onClick={reset}>重新准备</Button>
      <Button icon="preview" variant="quiet" onClick={replay}>回放本轮</Button>
      {practiceLog && <Button icon="previous" onClick={whole}>从头重试</Button>}
      <Button icon="reset" variant="primary" onClick={again}>{practiceLog ? "重新练习" : "重新试玩"}</Button>
    </footer>
  </section>;
}
