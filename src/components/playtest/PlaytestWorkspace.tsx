import { Component, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { audioTransport } from "../../audio/AudioTransport";
import { DIFFICULTY_LABELS } from "../../core";
import { playWarnings, SKY_SCALE, type InputRecording, type Target } from "../../core/playtest";
import { measurePerformance, ProfileBoundary } from "../../performance/performanceProbe";
import { PlayAudio } from "../../playtest/audio";
import { clockLabel, modeNames, practiceChart, type PracticePlan, type PracticeSource } from "../../playtest/practice";
import type { PlaytestPreferences } from "../../playtest/preferences";
import { PlayRunner } from "../../playtest/runner";
import { BrandMark } from "../../ui/BrandMark";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Hud, type HudPainter } from "./Hud";
import { PracticeRest, Results } from "./Results";
import { PlaytestSettings } from "./Settings";
import { PracticeTimeline } from "./PracticeTimeline";
import { SkyCursor } from "./SkyCursor";
import { SetupPanel, usePracticePlan } from "./Setup";
import { usePlayfield } from "./usePlayfield";
import { usePlaytestFullscreen } from "./usePlaytestFullscreen";

interface Props {
  source: PracticeSource;
  interrupted: boolean;
  preferences: PlaytestPreferences;
  onPreferences: (prefs: PlaytestPreferences) => void;
  onExit: (target?: Target) => void;
}

class PlayBoundary extends Component<{ children: ReactNode; exit: () => void }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="pt-failure" role="alert">
      <h2>无法继续试玩</h2><p>{this.state.error}</p>
      <Button variant="primary" onClick={this.props.exit}>返回编辑器</Button>
    </div>;
  }
}

function Workspace({ source: original, interrupted, preferences, onPreferences, onExit }: Props) {
  const source = useMemo(() => ({ ...original, chart: practiceChart(original.chart, preferences.mirror) }),
    [original, preferences.mirror]);
  const [audio] = useState(() => new PlayAudio(audioTransport.playtestResources()));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fullscreen = usePlaytestFullscreen(settingsOpen || interrupted);
  const [reviewing, setReviewing] = useState(false);
  // Only scalar scores survive a retry. The snapshot and this map share a
  // lifetime, so switching difficulty, editing or leaving clears comparisons.
  const bests = useRef(new Map<string, number>());
  const [priorBest, setPriorBest] = useState<number>();
  const [error, setError] = useState("");
  const [, notify] = useReducer((x: number) => x + 1, 0);
  const current = useRef<PlayRunner | undefined>(undefined);
  const painter = useRef<HudPainter>(() => {});
  const draft = usePracticePlan(source, preferences);
  const { plan, ranges } = draft;
  const { chart } = source;
  const warnings = useMemo(() => measurePerformance("playtest-warnings-ms", () => playWarnings(original.chart, plan.range)),
    [original, plan.range.startUs, plan.range.endUs]);
  const field = usePlayfield(chart, draft.preview ?? plan.range, plan.chartSpeed, current);
  const run = current.current;
  const phase = run?.phase ?? "setup";
  const result = phase === "results" || phase === "practice" ? run?.result : undefined;
  const difficulty = (DIFFICULTY_LABELS[chart.difficulty] + " " + chart.level).trim();
  const title = source.title || "未命名谱面";
  const ready = field.rendererReady && !!field.sceneSize.width;
  useLayoutEffect(() => {
    if (phase !== "results" || !result || result.replaying || result.plan.prefs.mode !== "manual") return;
    const { score } = result.session.state;
    if (!score.total) return;
    // The actual gesture mode may differ if pointer lock was unavailable.
    const key = JSON.stringify(result.recording.settings);
    const previous = bests.current.get(key);
    setPriorBest(previous);
    bests.current.set(key, Math.max(previous ?? 0, score.resultPoints));
  }, [phase, result]);
  useLayoutEffect(() => {
    if (interrupted) current.current?.pause("工程提示，试玩已暂停");
  }, [interrupted]);
  useLayoutEffect(() => {
    if (phase === "practice") field.draw.current();
  }, [phase, field.draw]);

  useEffect(() => {
    let disposed = false;
    void audio.preload().then(() => { if (!disposed && audio.missing.length) notify(); });
    return () => {
      disposed = true;
      current.current?.dispose();
      audio.stop();
    };
  }, [audio]);

  const reset = () => {
    current.current?.dispose();
    current.current = undefined;
    setReviewing(false);
    setError("");
    field.draw.current();
    notify();
  };
  const exit = (target?: Target) => {
    current.current?.dispose();
    onExit(target);
  };

  const launch = (next: PracticePlan, recording?: InputRecording) => {
    const host = field.hostRef.current;
    if (!ready || !host) return;
    setReviewing(false);
    setPriorBest(undefined);
    const fail = (message: string) => {
      current.current?.dispose();
      current.current = undefined;
      setError("试玩已停止。" + message);
      notify();
    };
    setError("");
    current.current?.dispose();
    try {
      const nextRun = new PlayRunner(source, next, audio, host, {
        notify,
        bounds: () => field.bounds.current,
        cursor: (x) => field.cursor.current?.move(x / SKY_SCALE),
        paint: (active) => {
          field.draw.current(active);
          painter.current(active);
        },
        error: fail,
      }, recording);
      current.current = nextRun;
      notify();
      void nextRun.start();
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  };
  const whole = () => launch({ ...(run?.plan ?? plan), whole: true, repeat: false, range: ranges.whole, label: "从头" });
  const practice = (target: Target) => {
    const range = {
      startUs: Math.max(ranges.whole.startUs, target.timeUs - 2_000_000),
      endUs: Math.min(ranges.whole.endUs, target.timeUs + 2_500_000),
    };
    draft.choose("custom", range);
    draft.setRepeat(true);
    launch({ ...(run?.plan ?? plan), label: "失误附近", range, whole: false, repeat: true });
  };
  const again = () => {
    if (!result) return;
    setReviewing(false);
    if (phase === "practice" && !result.replaying) run?.retry();
    else launch(result.plan);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ["KeyS", "KeyO"].includes(e.code)) e.preventDefault();
      if (interrupted || draft.preview || e.defaultPrevented || e.isComposing || settingsOpen || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (current.current && !["results", "practice", "paused"].includes(current.current.phase)) return;
      if (e.code === "F9") {
        e.preventDefault();
        if (run?.phase === "paused" || (phase === "practice" && run && !run.replaying)) {
          setReviewing(false);
          run?.retry();
        }
        else if (run) launch(run.plan);
        else if (draft.valid) launch(plan);
      } else if (e.code === "Escape" && phase !== "paused") {
        e.preventDefault();
        if (reviewing) setReviewing(false);
        else exit();
      } else if (e.code === "Enter" && phase === "setup" && draft.valid &&
        !(e.target instanceof HTMLElement && e.target.closest("button, input, select"))) {
        e.preventDefault();
        launch(plan);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return <main className="pt-shell" data-phase={phase} data-backend={field.rendererKind} aria-label="谱面试玩">
    {phase === "setup" && <header className="pt-top">
      <Button icon="left" variant="quiet" onClick={() => exit()}>返回编辑器</Button>
      <div><BrandMark /><strong>In Falsus</strong><span>CHART STUDIO</span></div>
      {fullscreen.available ? <Button variant="quiet" icon={fullscreen.active ? "exit" : "view"}
        onClick={fullscreen.toggle} shortcut="F11">{fullscreen.active ? "退出全屏" : "全屏试玩"} · F11</Button>
        : <span className="pt-eyebrow">PLAYTEST</span>}
    </header>}
    <div className="pt-stage">
      {phase === "setup" && <header className="pt-song">
        <div className="pt-row"><span className="pt-difficulty">{difficulty}</span>
          <span>{chart.notes.length} 个音符</span>
          <span>{clockLabel(ranges.whole.endUs - ranges.whole.startUs, 0)}</span>
          {preferences.mirror && <span className="pt-mirror-tag">镜像练习</span>}
        </div>
        <h1 className="truncate" title={title}>{title}</h1>
      </header>}
      <div className="pt-camera">
        <div ref={field.hostRef} className="pt-field" aria-label="试玩轨道" tabIndex={-1}>
          {field.rendererReady && <SkyCursor ref={field.cursor} layout={field.layout} />}
        </div>
        {run && !result && <Hud runner={run} painter={painter} title={title} artist={source.artist} jacket={source.jacket} layout={field.layout}
          stopAfterRound={run.stopAfterRound} />}
      </div>
      {phase === "setup" && <PracticeTimeline chart={chart} data={draft} />}
    </div>

    {phase === "setup" && <>
      <SetupPanel data={draft} preferences={onPreferences} openSettings={() => setSettingsOpen(true)}
        error={error || field.rendererError} ready={ready} start={() => launch(plan)}>
        {!source.durationUs && <p className="pt-note" data-tip="静默时钟" data-detail="未载入音乐时，试玩仍会按谱面时间播放命中音。">{source.missingAudio
          ? "工程音频缺失，可回编辑器重新关联。" : "未添加音乐，仍可试玩。"}</p>}
        {warnings.map((warning) => <p className="pt-warning" key={warning}>{warning}</p>)}
        {fullscreen.problem && <p role="alert" className="pt-warning">{fullscreen.problem}</p>}
        {!!audio.missing.length && <p className="pt-warning">未载入反馈音 · {audio.missing.join("、")}</p>}
      </SetupPanel>
      {settingsOpen && <PlaytestSettings audio={audio} preferences={preferences}
        onClose={() => setSettingsOpen(false)} save={onPreferences} />}
    </>}

    {run && phase === "paused" && !interrupted && <Dialog open className="pt-pause" title={run.pauseReason} eyebrow="PLAYTEST  /  PAUSE"
      onClose={run.resume}>
      <div className="pt-paused-info">
        <span className="truncate">{title}</span>
        <span>{modeNames[run.plan.prefs.mode]} · {run.plan.rate}× · {clockLabel(run.positionUs)}</span>
      </div>
      <Button variant="primary" data-initial-focus icon="play" onClick={run.resume}>继续试玩</Button>
      <div className="pt-pair">
        <Button icon="reset" onClick={run.retry}>重试本轮</Button>
        <Button icon="previous" onClick={whole}>从头重试</Button>
      </div>
      {run.result && <Button icon="timing" onClick={() => run.lastResult()}>查看已完成的 {run.rounds.length} 轮</Button>}
      <div className="pt-pair">
        <Button icon="settings" onClick={reset}>重新准备</Button>
        <Button icon="left" onClick={() => exit()}>返回编辑器</Button>
      </div>
    </Dialog>}

    {result && phase === "practice" && !reviewing && <PracticeRest result={result} title={title}
      reset={reset} exit={exit} again={again} review={() => setReviewing(true)} />}
    {result && (phase === "results" || reviewing) && <Results result={result} title={title} difficulty={difficulty} priorBest={priorBest}
      source={source} closeReview={reviewing ? () => setReviewing(false) : undefined}
      exit={exit} reset={reset} practice={practice} again={again} whole={whole}
      replay={() => launch(result.plan, result.recording)} />}
  </main>;
}

export function PlaytestWorkspace(props: Props) {
  return <PlayBoundary exit={() => props.onExit()}>
    <ProfileBoundary id="playtest-react"><Workspace {...props} /></ProfileBoundary>
  </PlayBoundary>;
}
