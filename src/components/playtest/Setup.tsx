import { useMemo, useState, type ReactNode } from "react";
import { MODES, type PlayRange } from "../../core/playtest";
import { clockLabel, modeHint, modeNames, practiceRanges, type PracticePlan, type PracticeSource } from "../../playtest/practice";
import { keyName, type PlaytestPreferences } from "../../playtest/preferences";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { AudioOffset } from "./AudioOffset";

const names = { whole: "从头", current: "当前位置", selection: "选区", loop: "循环区间", custom: "自定义" };
type Preset = keyof typeof names;

export function usePracticePlan(source: PracticeSource, prefs: PlaytestPreferences) {
  const ranges = useMemo(() => practiceRanges(source), [source]);
  const [preset, setPreset] = useState<Preset>("whole");
  const [repeat, setRepeat] = useState(false);
  const [custom, setCustom] = useState<[string, string]>(["0", "0"]);
  const [rate, setRate] = useState(Math.min(2, Math.max(0.25, source.rate)));
  const [chartSpeed, setSpeed] = useState(source.chartSpeed);
  const manual = { startUs: Math.round(+custom[0] * 1_000), endUs: Math.round(+custom[1] * 1_000) };
  const range = preset === "custom" ? manual : ranges[preset]!;
  const valid = (preset !== "custom" || custom.every((t) => !!t.trim())) &&
    Number.isSafeInteger(range.startUs) && Number.isSafeInteger(range.endUs) &&
    range.endUs > range.startUs && Math.max(Math.abs(range.startUs), Math.abs(range.endUs)) < Number.MAX_SAFE_INTEGER - 100_000_000;
  const plan: PracticePlan = { range: valid ? range : ranges.whole, whole: preset === "whole",
    repeat, rate, chartSpeed, prefs, label: names[preset] };

  const choose = (key: Preset, next?: PlayRange) => {
    if (key === "custom") {
      const value = next ?? plan.range;
      setCustom([String(value.startUs / 1000), String(value.endUs / 1000)]);
    }
    setRepeat(key === "loop");
    setPreset(key);
  };
  return { ranges, choose, plan, valid, preset, custom, setCustom, setRepeat, setRate, setSpeed };
}

export type PlanEditor = ReturnType<typeof usePracticePlan>;

export function SetupPanel({
  data, preferences, start, ready, openSettings, error, children,
}: {
  data: PlanEditor;
  preferences: (p: PlaytestPreferences) => void;
  start: () => void;
  ready: boolean;
  openSettings: () => void;
  error?: string;
  children?: ReactNode;
}) {
  const { plan, preset, valid, choose, ranges, custom, setCustom } = data;
  const { prefs, range, rate, chartSpeed, repeat } = plan;
  return <section className="pt-config" aria-label="试玩准备">
    <div className="pt-row pt-config-title">
      <h2>试玩准备</h2>
      <Button icon="settings" onClick={openSettings}>试玩设置</Button>
    </div>
    <div className="pt-config-scroll">
      <h3>操作模式</h3>
      <div className="pt-choice pt-modes" role="group" aria-label="操作模式">
        {MODES.map((mode) => <button key={mode} type="button" aria-pressed={mode === prefs.mode}
          onClick={() => preferences({ ...prefs, mode })}>
          <strong>{modeNames[mode]}</strong><span>{modeHint[mode]}</span>
        </button>)}
      </div>
      <h3>练习区间</h3>
      <div className="pt-choice pt-presets" role="group" aria-label="练习区间">
        {(Object.keys(names) as Preset[]).map((name) =>
          <button type="button" key={name} disabled={name !== "custom" && !ranges[name]} aria-pressed={name === preset}
            onClick={() => choose(name)}>{names[name]}</button>)}
      </div>
      <div className="pt-row pt-range">
        {preset === "custom" ? <div className="pt-custom">
          <input type="number" step="0.001" aria-label="练习起点毫秒" value={custom[0]}
            onChange={(e) => setCustom([e.target.value, custom[1]])} />
          <span>—</span>
          <input type="number" step="0.001" aria-label="练习终点毫秒" value={custom[1]}
            onChange={(e) => setCustom([custom[0], e.target.value])} /> ms
        </div> : <time>{clockLabel(range.startUs)} — {clockLabel(range.endUs)}</time>}
        <label><input type="checkbox" checked={repeat} onChange={(e) => data.setRepeat(e.target.checked)} />循环练习</label>
      </div>
      <div className="pt-adjust">
        <label className="pt-slider">播放倍率
          <input aria-label="试玩播放倍率" type="range" min="0.25" max="2" value={rate}
            step="0.01" onChange={(e) => data.setRate(e.target.valueAsNumber)} />
          <output>{rate.toFixed(2)}×</output>
        </label>
        <label className="pt-slider">谱面流速
          <input aria-label="试玩谱面流速" type="range" min="0.5" max="10" value={chartSpeed}
            step="0.1" onChange={(e) => data.setSpeed(e.target.valueAsNumber)} />
          <output>{chartSpeed.toFixed(1)}</output>
        </label>
        <AudioOffset value={prefs.audioOffsetUs} commit={(audioOffsetUs) => preferences({ ...prefs, audioOffsetUs })} />
        <label className="pt-slider">开始预滚
          <input aria-label="开始预滚" type="range" min="0" max="10" step="0.5" value={prefs.prerollUs / 1e6}
            onChange={(e) => preferences({ ...prefs, prerollUs: Math.round(e.target.valueAsNumber * 1e6) })} />
          <output>{prefs.prerollUs / 1e6} 秒</output>
        </label>
      </div>
      {children}
      {(!valid || error) && <div role="alert" className="pt-warning">{valid ? error : "请输入有效的起点和更晚的终点。终点时刻的音符不计入本轮。"}</div>}
    </div>
    <Button icon="play" variant="primary" className="pt-start" disabled={!valid || !ready} onClick={start}>
      {ready ? repeat ? "开始循环练习" : plan.whole ? "开始全谱试玩" : "开始区间练习" : "准备画面…"}<kbd>Enter</kbd>
    </Button>
  </section>;
}

export function InstrumentGuide({ prefs }: { prefs: PlaytestPreferences }) {
  return <aside className="pt-guide">
    <div className="pt-row">
      <Icon name="keys" />
      <span>地面</span>
      <div className="pt-guide-keys">{prefs.bindings.map(([code]) => <kbd key={code}>{keyName(code)}</kbd>)}</div>
    </div>
    <div className="pt-row">
      <Icon name="sky-area" />
      <span>SKY</span>
      <span>{prefs.pointerMode === "relative" ? "锁定鼠标" : "绝对位置"} · 左右移动跟随，沿箭头划过，无需点击</span>
    </div>
  </aside>;
}
