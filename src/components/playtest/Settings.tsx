import { useEffect, useRef, useState } from "react";
import { calibrate } from "../../core/playtest";
import type { PlayAudio } from "../../playtest/audio";
import { OutputClock } from "../../playtest/clock";
import { timeError } from "../../playtest/practice";
import {
  assignKey, DEFAULT_PLAYTEST, HIT_SOUND_MUTE_US, hitSoundsMuted, keyName, MAX_OFFSET_US, playtestPreferencesSchema, type PlaytestPreferences,
} from "../../playtest/preferences";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { AudioOffset } from "./AudioOffset";
import { InputCheck } from "./InputCheck";

type Update = (change: Partial<PlaytestPreferences>) => void;
interface SettingsProps {
  audio: PlayAudio;
  preferences: PlaytestPreferences;
  onClose: () => void;
  save: (prefs: PlaytestPreferences) => void;
}

function Bindings({ prefs, update }: { prefs: PlaytestPreferences; update: Update }) {
  const [editing, setEditing] = useState<[number, number]>();
  const [problem, setProblem] = useState("");
  const { bindings } = prefs;
  useEffect(() => {
    if (!editing) return;
    const handle = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const [lane, slot] = editing;
      if (event.code === "Escape") { setEditing(undefined); return; }
      try {
        const next = assignKey(bindings, lane, slot, slot === 1 && event.code === "Backspace" ? undefined : event.code);
        update({ bindings: next });
        setProblem("");
        setEditing(undefined);
      } catch (error) {
        setProblem(error instanceof Error ? error.message : String(error));
      }
    };
    const cancel = () => setEditing(undefined);
    window.addEventListener("keydown", handle, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", handle, true);
      window.removeEventListener("blur", cancel);
    };
  }, [editing, bindings, update]);

  return <>
    <h3>地面键位</h3>
    <div className="pt-bind-grid">
      {bindings.map((keys, lane) => <div key={lane}>
        <span>{lane === 0 ? "左侧" : lane === 5 ? "右侧" : "轨道 " + lane}</span>
        {[0, 1].map((slot) => {
          const active = editing?.[0] === lane && editing[1] === slot;
          return <button key={slot} type="button" aria-pressed={active}
            aria-label={"第 " + (lane + 1) + " 轨" + (slot ? "备用键" : "主键")}
            onClick={() => { setProblem(""); setEditing(active ? undefined : [lane, slot]); }}>
            {active ? "请按键" : keys[slot] ? keyName(keys[slot]) : "＋ 备用"}
          </button>;
        })}
      </div>)}
    </div>
    <p className={problem ? "pt-warning" : ""} role="status">
      {problem || "点选键位后按新键。Esc 取消，Backspace 清除备用键。"}
    </p>
    <h3>鼠标控制</h3>
    <div className="pt-choice" role="group" aria-label="鼠标模式">
      <button type="button" aria-pressed={prefs.pointerMode === "relative"}
        onClick={() => update({ pointerMode: "relative" })}>相对移动 · 锁定鼠标</button>
      <button type="button" aria-pressed={prefs.pointerMode === "absolute"}
        onClick={() => update({ pointerMode: "absolute" })}>绝对位置 · 跟随指针</button>
    </div>
    {prefs.pointerMode === "relative" ? <>
      <label className="pt-slider">灵敏度
        <input type="range" min="0.01" max="5" step="0.01" value={prefs.sensitivity}
          onChange={(e) => update({ sensitivity: e.target.valueAsNumber })} />
        <output>{prefs.sensitivity.toFixed(2)}×</output>
      </label>
      <div className="pt-options">
        <label><input type="checkbox" checked={prefs.unadjustedMovement}
          onChange={(e) => update({ unadjustedMovement: e.target.checked })} />原始鼠标输入</label>
        <small>绕过系统加速。设备不支持时沿用系统设置。</small>
      </div>
      <p>按 Esc 暂停并释放鼠标。无法锁定时，光标会跟随指针。</p>
    </> : <p>左右移动鼠标就能控制 SKY 光标，无需点击。</p>}
  </>;
}

const beatSeconds = 0.5;
const beatCount = 16;

function Calibration({ audio, update, volume }: { audio: PlayAudio; update: Update; volume: number }) {
  const [active, setActive] = useState(false);
  const [beats, setBeats] = useState(0);
  const [samples, setSamples] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  const epoch = useRef(0);
  const stats = calibrate(samples);
  const stop = () => {
    epoch.current++;
    audio.stop();
    setActive(false);
  };
  useEffect(() => () => { epoch.current++; audio.stop(); }, [audio]);
  useEffect(() => {
    if (!active) return;
    const token = ++epoch.current;
    const clock = new OutputClock(audio.resources.context);
    const used = new Set<number>();
    let first: number | undefined;
    let raf = 0;
    const key = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      if (event.repeat || first === undefined) return;
      const seconds = clock.eventTime(event.timeStamp) - first;
      const i = Math.round(seconds / beatSeconds);
      if (i < 0 || i >= beatCount || used.has(i)) return;
      used.add(i);
      setSamples((s) => [...s, Math.round((seconds - i * beatSeconds) * 1e6)]);
    };
    const tick = () => {
      if (first === undefined || token !== epoch.current) return;
      const t = clock.sync() - first;
      setBeats(Math.max(0, Math.min(beatCount, Math.floor(t / beatSeconds) + 1)));
      if (t >= beatCount * beatSeconds) stop();
      else raf = requestAnimationFrame(tick);
    };
    void audio.prepare().then(() => {
      if (epoch.current !== token) return;
      first = audio.calibration(beatCount, beatSeconds, volume);
      tick();
    }).catch((error) => {
      if (epoch.current !== token) return;
      setMessage(String(error));
      stop();
    });
    const interrupt = () => {
      setMessage("校准中断。请检查音频输出后重试。");
      stop();
    };
    const suspend = () => { if (audio.resources.context.state !== "running") interrupt(); };
    const visibility = () => { if (document.hidden) interrupt(); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", interrupt);
    document.addEventListener("visibilitychange", visibility);
    audio.resources.context.addEventListener("statechange", suspend);
    return () => {
      epoch.current++;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", interrupt);
      document.removeEventListener("visibilitychange", visibility);
      audio.resources.context.removeEventListener("statechange", suspend);
      audio.stop();
    };
  }, [active, audio, volume]);

  return <div className="pt-calibration">
    <div className="pt-row">
      <strong>听音校准</strong>
      <span>120 BPM · {beats} / {beatCount}</span>
      <Button compact icon={active ? "pause" : "timing"} onClick={() => {
        if (active) stop();
        else { setSamples([]); setMessage(""); setBeats(0); setActive(true); }
      }}>{active ? "停止" : "开始校准"}</Button>
    </div>
    <p>跟着节拍按空格，至少 5 次。应用建议值会将另一项偏移归零。</p>
    <div className="pt-samples" aria-label="校准进度">
      {Array.from({ length: beatCount }, (_, i) => <i key={i} data-done={i < beats} />)}
    </div>
    {stats && <div className="pt-row pt-cal-result">
      <span>有效 {stats.size} · 排除 {stats.rejected}</span>
      <span>中位 {timeError(stats.median)} · σ {(stats.sd / 1000).toFixed(1)} ms</span>
      <Button compact disabled={active || stats.recommendedUs === undefined} onClick={() => {
        if (stats.recommendedUs === undefined) return;
        update({ audioOffsetUs: Math.round(stats.recommendedUs / 1000) * 1000, inputOffsetUs: 0 });
        setMessage("已填入音频偏移，输入补偿已归零。保存后生效。");
      }}>用于音频</Button>
      <Button compact disabled={active || stats.recommendedUs === undefined} onClick={() => {
        if (stats.recommendedUs === undefined) return;
        update({ audioOffsetUs: 0, inputOffsetUs: stats.recommendedUs });
        setMessage("已填入输入补偿，音频偏移已归零。保存后生效。");
      }}>用于判定</Button>
    </div>}
    {message && <p role="status">{message}</p>}
  </div>;
}

const offsets = [
  ["inputOffsetUs", "输入补偿", "正值让按键和划动判得更早。"],
  ["visualOffsetUs", "画面提前", "正值让音符提前到达判定线。"],
] as const;

function OffsetField({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value / 1000));
  useEffect(() => setText(String(value / 1000)), [value]);
  return <input type="number" aria-label={label} min={-MAX_OFFSET_US / 1000} max={MAX_OFFSET_US / 1000} step={0.001}
    value={text} onChange={(e) => setText(e.target.value)} onBlur={() => {
      const next = Math.max(-MAX_OFFSET_US, Math.min(MAX_OFFSET_US, Math.round(Number(text) * 1000)));
      if (Number.isFinite(next)) onChange(next);
      setText(String((Number.isFinite(next) ? next : value) / 1000));
    }} />;
}

const mix = [
  ["masterVolume", "总音量"], ["musicVolume", "谱面音乐"], ["feedbackVolume", "命中反馈"],
  ["tapVolume", "Tap"], ["holdVolume", "Hold"], ["skyVolume", "Field"], ["flickVolume", "Flick"],
] as const;

export function PlaytestSettings({ preferences, audio, onClose, save }: SettingsProps) {
  const [prefs, setPrefs] = useState(preferences);
  const [tab, setTab] = useState(0);
  const update: Update = (change) => setPrefs((previous) => ({ ...previous, ...change }));
  const [reset, setReset] = useState(0);
  return <Dialog open title="试玩设置" eyebrow="PLAYTEST  /  PREFERENCES" className="pt-settings" onClose={onClose}>
    <div className="pt-choice" role="group" aria-label="设置页面">
      {["键盘与鼠标", "偏移与校准", "画面与判定", "音量与节拍器", "输入检查"].map((name, i) =>
        <button type="button" key={name} aria-pressed={tab === i} onClick={() => setTab(i)}>{name}</button>)}
    </div>
    <div className="pt-settings-content" key={reset}>
      {tab === 0 && <Bindings prefs={prefs} update={update} />}
      {tab === 1 && <>
        <AudioOffset value={prefs.audioOffsetUs} commit={(audioOffsetUs) => update({ audioOffsetUs })} />
        {offsets.map(([key, label, hint]) => <label className="pt-offset" key={key}>
          <span>{label}</span><OffsetField label={label} value={prefs[key]} onChange={(v) => update({ [key]: v })} />
          <span>ms</span><small>{hint}</small>
        </label>)}
        <Calibration audio={audio} update={update} volume={prefs.masterVolume} />
      </>}
      {tab === 2 && <>
        <h3>游玩信息</h3>
        <div className="pt-choice" role="group" aria-label="HUD">
          {(["full", "compact", "off"] as const).map((mode, i) =>
            <button key={mode} type="button" aria-pressed={prefs.hud === mode}
              onClick={() => update({ hud: mode })}>{["标准", "精简", "隐藏 HUD"][i]}</button>)}
        </div>
        <h3>轨道按键提示</h3>
        <div className="pt-choice" role="group" aria-label="按键提示时机">
          {(["always", "start", "off"] as const).map((key, i) =>
            <button key={key} type="button" aria-pressed={prefs.keyHints === key}
              onClick={() => update({ keyHints: key })}>{["一直显示", "仅开场", "关闭提示"][i]}</button>)}
        </div>
        <h3>Early / Late 位置</h3>
        <div className="pt-choice" role="group" aria-label="Early / Late 位置">
          {(["default", "high", "center", "off"] as const).map((key, i) =>
            <button key={key} type="button" aria-pressed={key === "off" ? !prefs.earlyLate : prefs.earlyLate && prefs.earlyLatePosition === key}
              onClick={() => update(key === "off" ? { earlyLate: false } : { earlyLate: true, earlyLatePosition: key })}>
              {["跟随判定", "上方", "中央", "关闭偏差"][i]}</button>)}
        </div>
        <div className="pt-options">
          <label><input type="checkbox" disabled={!prefs.earlyLate} checked={prefs.exactEarlyLate}
            onChange={(e) => update({ exactEarlyLate: e.target.checked })} />显示 EXACT 的 Early / Late</label>
          <label><input type="checkbox" checked={prefs.reducedMotion}
            onChange={(e) => update({ reducedMotion: e.target.checked })} />减少动态效果</label>
          <label><input type="checkbox" checked={prefs.mirror}
            onChange={(e) => update({ mirror: e.target.checked })} />镜像练习</label>
        </div>
        <p>镜像只翻转谱面和划动方向，键位不变。</p>
      </>}
      {tab === 3 && <>
        <h3>音量</h3>
        <div className="pt-mix">
          {mix.map(([key, name]) => <label key={key} className="pt-slider">
            {name}<input type="range" aria-label={key === "masterVolume" ? name : name + "音量"} min="0" max="1" step="0.01" value={prefs[key]}
              onChange={(e) => update({ [key]: e.target.valueAsNumber })} />
            <output>{Math.round(prefs[key] * 100)}%</output>
          </label>)}
        </div>
        <label><input type="checkbox" checked={prefs.metronome}
          onChange={(e) => update({ metronome: e.target.checked })} />练习节拍器</label>
        <p>“命中反馈”一起调节按键音和节拍器。</p>
        {hitSoundsMuted(prefs.audioOffsetUs) && <p className="pt-warning">音频偏移达到 ±{HIT_SOUND_MUTE_US / 1000} ms，命中音和持续音已静音。</p>}
      </>}
      {tab === 4 && <InputCheck prefs={prefs} />}
    </div>
    <footer className="pt-row">
      <Button icon="reset" variant="quiet" onClick={() => { setPrefs(DEFAULT_PLAYTEST); setReset(reset + 1); }}>恢复默认</Button>
      <Button onClick={onClose}>取消</Button>
      <Button variant="primary" onClick={() => { save(playtestPreferencesSchema.parse(prefs)); onClose(); }}>保存设置</Button>
    </footer>
  </Dialog>;
}
