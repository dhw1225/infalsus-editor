import { useMemo, useState, type ReactNode } from "react";
import { MODES, type PlayRange } from "../../core/playtest";
import { modeHint, modeNames, practiceRanges, type PracticePlan, type PracticeSource } from "../../playtest/practice";
import { keyName, type PlaytestPreferences } from "../../playtest/preferences";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { AudioOffset } from "./AudioOffset";

export const presetNames = { whole: "从头", current: "编辑光标", selection: "选区", loop: "循环区间", custom: "自定义" };
export type Preset = keyof typeof presetNames;

type Times = [string, string];

function validRange({ startUs, endUs }: PlayRange) {
  return Number.isSafeInteger(startUs) && Number.isSafeInteger(endUs) &&
    endUs > startUs && Math.max(Math.abs(startUs), Math.abs(endUs)) < Number.MAX_SAFE_INTEGER - 100_000_000;
}

function preciseRange(range: PlayRange) {
  const fields: Times = [String(range.startUs / 1000), String(range.endUs / 1000)];
  return { fields, range, valid: true };
}

export function usePracticePlan(source: PracticeSource, prefs: PlaytestPreferences) {
  const ranges = useMemo(() => practiceRanges(source), [source]);
  const [preset, setPreset] = useState<Preset>("whole");
  const [repeat, setRepeat] = useState(false);
  const [preview, setPreview] = useState<PlayRange>();
  const [manual, setManual] = useState(() => preciseRange(ranges.whole));
  const [rate, setRate] = useState(Math.min(2, Math.max(0.25, source.rate)));
  const [chartSpeed, setSpeed] = useState(source.chartSpeed);
  const range = preset === "custom" ? manual.range : ranges[preset]!;
  const valid = (preset !== "custom" || manual.valid) && validRange(range);
  const plan: PracticePlan = { range: validRange(range) ? range : ranges.whole, whole: preset === "whole",
    repeat, rate, chartSpeed, prefs, label: presetNames[preset] };

  const setCustom = (fields: Times) => {
    const range = { startUs: Math.round(+fields[0] * 1_000), endUs: Math.round(+fields[1] * 1_000) };
    const valid = fields.every(t => !!t.trim()) && validRange(range);
    // Do not jump to the first frame while a number is half-typed.
    setManual(previous => ({ fields, valid, range: valid ? range : previous.range }));
  };
  const choose = (key: Preset, next?: PlayRange) => {
    if (key === "custom") setManual(preciseRange(next ?? plan.range));
    if (key === "loop" || key === "whole") setRepeat(key === "loop");
    setPreset(key);
  };
  return { ranges, choose, plan, preview, setPreview, valid, preset, custom: manual.fields, setCustom, setRepeat, setRate, setSpeed };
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
  const { plan, valid } = data;
  const { prefs, rate, chartSpeed, repeat } = plan;
  const action = repeat ? "开始循环练习" : plan.whole ? "开始全谱试玩"
    : plan.range.endUs === data.ranges.whole.endUs ? "从这里练到结尾" : "开始区间练习";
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
      <InstrumentGuide prefs={prefs} />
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
        <AudioOffset compact value={prefs.audioOffsetUs} commit={(audioOffsetUs) => preferences({ ...prefs, audioOffsetUs })} />
        <label className="pt-slider">预备时间
          <input aria-label="开始预滚" type="range" min="0" max="10" step="0.5" value={prefs.prerollUs / 1e6}
            onChange={(e) => preferences({ ...prefs, prerollUs: Math.round(e.target.valueAsNumber * 1e6) })} />
          <output>{prefs.prerollUs / 1e6} 秒</output>
        </label>
      </div>
      {children}
      {(!valid || error) && <div role="alert" className="pt-warning">{valid ? error : "请填好起止时间，终点需晚于起点。"}</div>}
    </div>
    <Button icon="play" variant="primary" className="pt-start" disabled={!valid || !ready || !!data.preview} onClick={start}>
      {ready ? action : "准备画面…"}<kbd>Enter</kbd>
    </Button>
  </section>;
}

function InstrumentGuide({ prefs }: { prefs: PlaytestPreferences }) {
  return <aside className="pt-guide">
    <div className="pt-row">
      <Icon name="keys" />
      <span>地面</span>
      <div className="pt-guide-keys">{prefs.bindings.map(([code]) => <kbd key={code}>{keyName(code)}</kbd>)}</div>
    </div>
    <div className="pt-row">
      <Icon name="sky-area" />
      <span>SKY</span>
      <span>{prefs.pointerMode === "relative" ? "锁定鼠标" : "跟随指针"} · 沿箭头划动，无需点击</span>
    </div>
  </aside>;
}
