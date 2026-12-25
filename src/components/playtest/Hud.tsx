import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { groundLanePoint, type PerspectiveLayout } from "../../core";
import { PACE_LIMIT } from "../../core/playtest";
import { recordPerformance } from "../../performance/performanceProbe";
import { clockLabel, modeNames, timeError } from "../../playtest/practice";
import { keyName } from "../../playtest/preferences";
import type { PlayRunner } from "../../playtest/runner";
import { BrandMark } from "../../ui/BrandMark";
import { Button } from "../../ui/Button";

import { createJudgementPainter, timedHint } from "./judgementLabels";

export type HudPainter = (run: PlayRunner) => void;

function write(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

function createPainter(host: HTMLDivElement, layout: PerspectiveLayout): HudPainter {
  const get = (name: string) => host.querySelector<HTMLElement>(".pt-" + name)!;
  const points = get("points");
  const accuracy = get("accuracy");
  const pace = get("pace");
  const paceValue = get("pace-value");
  const fill = get("pace-fill");
  const combo = get("combo");
  const keyHints = get("key-hints");
  const delta = get("delta");
  const time = get("time");
  const bar = get("progress-fill");
  const countdown = get("count-number");
  const keys = Array.from(host.querySelectorAll<HTMLElement>("kbd"));
  const paintLabels = createJudgementPainter(host, layout);
  let lastHeld = -1;
  let lastWide = -1;
  let lastCount = -1;
  let previous: PlayRunner["session"] | undefined;
  let lastScore = -1;
  let revision = -1;
  return (run) => {
    const begin = performance.now();
    const { session, plan, positionUs } = run;
    const { events, score } = session.state;
    const { startUs, endUs } = plan.range;
    write(countdown, run.remaining ? String(run.remaining) : "");
    if (lastCount !== score.judged || previous !== session || lastScore !== score.points || revision !== session.revisions) {
      previous = session;
      revision = session.revisions;
      lastCount = score.judged;
      lastScore = score.points;
      write(points, String(score.points).padStart(9, "0").replace(/(\d{3})(?=\d)/g, "$1′"));
      write(accuracy, score.judged ? (score.accuracy * 100).toFixed(2) + "%" : "—");
      const value = score.paceValue;
      pace.setAttribute("aria-valuenow", String(value));
      pace.dataset.state = !score.counts.break ? "perfect" : value < 0 ? "failing" : "safe";
      const reading = Math.floor(value);
      write(paceValue, !score.counts.break ? "" : (reading > 0 ? "+" : "") + reading);
      fill.style.transform = "scaleX(" + Math.abs(value / PACE_LIMIT) + ")";
      write(combo, score.combo ? String(score.combo) : "");
      host.dataset.judged = String(score.judged);
      host.dataset.breaks = String(score.counts.break);
      host.dataset.combo = String(score.combo);
      host.dataset.score = String(score.points);
    }
    if (plan.prefs.hud !== "off") paintLabels(run);
    const { earlyLate, exactEarlyLate, keyHints: hintMode } = plan.prefs;
    let timing = "";
    if (earlyLate) for (let i = events.length - 1; i >= Math.max(0, events.length - 24); i--) {
      const event = events[i];
      if (run.feedbackUs - event.decidedUs > plan.rate * 410_000 || event.grade === "break") break;
      const hint = timedHint(event, exactEarlyLate);
      if (hint) {
        timing = (plan.prefs.earlyLatePosition === "default" ? "" : hint + "  ") + timeError(event.errorUs);
        if (delta.dataset.hint !== hint) delta.dataset.hint = hint;
        break;
      }
      if (event.errorUs !== undefined && event.grade === "exactPlus") break;
    }
    write(delta, timing);
    const hide = hintMode === "off" || (hintMode === "start" && positionUs - startUs >= plan.rate * 4_000_000 &&
      run.phase !== "resuming");
    if (keyHints.hidden !== hide) keyHints.hidden = hide;
    const progress = Math.min(1, Math.max(0, (positionUs - startUs) / (endUs - startUs)));
    bar.style.transform = "scaleX(" + progress + ")";
    write(time, clockLabel(Math.min(endUs, positionUs), 1) + "  /  " + clockLabel(endUs, 1));
    const held = Number(run.controls.host.dataset.lanes);
    const wide = Number(run.controls.host.dataset.wideLanes);
    if (lastHeld !== held || lastWide !== wide) {
      keys.forEach((key, lane) => {
        key.dataset.active = String(!!(held & 1 << lane));
        key.dataset.wide = String(!!(wide & 1 << lane));
      });
      lastHeld = held;
      lastWide = wide;
    }
    recordPerformance("playtest-hud-ms", performance.now() - begin);
  };
}

interface HudProps {
  runner: PlayRunner;
  title: string;
  artist?: string;
  jacket?: File;
  painter: RefObject<HudPainter>;
  layout: PerspectiveLayout;
  stopAfterRound: () => void;
}

function JacketThumb({ file }: { file?: File }) {
  const [url, set] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return url ? <img src={url} alt="" onError={() => set(undefined)} /> : <BrandMark />;
}

const chartLabels = { minimal: "MIN", evolved: "EVO", ultimate: "ULT", forbidden: "FBD" };

export function Hud({ runner, title, artist, jacket, painter, layout, stopAfterRound }: HudProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { plan, phase, replaying, controls, repeat } = runner;
  const { prefs } = plan;
  const { source } = runner.chart;
  const { viewport } = layout;
  const previous = runner.rounds.at(-1);
  useLayoutEffect(() => {
    painter.current = createPainter(ref.current!, layout);
    painter.current(runner);
    return () => { painter.current = () => {}; };
  }, [runner, painter, layout]);

  return <div ref={ref} className="pt-hud" data-hud={prefs.hud}
    style={{ left: viewport.x, top: viewport.y, width: viewport.width, height: viewport.height }}>
    <div className="pt-scope">
      <div className="pt-now">
        <JacketThumb file={jacket} />
        <div>
          <strong className="truncate">{title}</strong>
          <span className="truncate">{artist || (source.notes.length + " 个音符")}</span>
          <div className="pt-progress"><div className="pt-progress-fill" /></div>
          <span className="pt-speed"><b>{chartLabels[source.difficulty]}　{source.level}</b>
            SPEED {plan.chartSpeed.toFixed(2)}　{plan.rate}×</span>
        </div>
      </div>
      <div className="pt-total">
        <span className="pt-eyebrow">SCORE</span><strong className="pt-points" />
        <span className="pt-accuracy" /><span className="pt-time" />
      </div>
      <div className="pt-pace" role="meter" aria-label="通关状态" aria-valuemin={-PACE_LIMIT} aria-valuemax={PACE_LIMIT}>
        <i><i className="pt-pace-fill" /></i><span className="pt-pace-value" />
      </div>
      <strong className="pt-combo" />
      <span className="pt-delta" data-position={prefs.earlyLatePosition} />
      <div className="pt-verdicts" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) =>
          <span className="pt-verdict" hidden key={i}><b /><small /></span>)}
      </div>
      <div className="pt-key-hints">
        {prefs.bindings.map(([code], lane) => {
          const p = groundLanePoint(layout, lane, 0.5, .0065);
          const label = code === "ShiftLeft" ? "Shift" : code === "Space" ? "Space" : keyName(code);
          return <kbd key={lane} data-side={lane === 0 ? "left" : lane === 5 ? "right" : undefined}
            data-long={label.length > 6} style={{ left: p.x - viewport.x, top: p.y - viewport.y }}>
            {label}
          </kbd>;
        })}
      </div>
    </div>
    <div className="pt-run-badge" data-assisted={prefs.mode !== "manual" || replaying}>
      {replaying && "回放 · "}{modeNames[prefs.mode]}{!replaying && " · " + plan.label}
      {prefs.mirror && " · 镜像"}{plan.repeat && " · 第 " + runner.round + " 轮"}
    </div>
    <div className="pt-hud-actions">
      {repeat && <Button compact variant="quiet" icon="loop" onClick={stopAfterRound}
        aria-label="本轮后停止" shortcut="F8">本轮后停止 · F8</Button>}
      <Button compact icon="reset" variant="quiet" aria-label="重试本轮" tip="重试本轮" shortcut="F9" onClick={runner.retry} />
      <Button compact icon="pause" variant="quiet" aria-label="暂停试玩" tip="暂停试玩" shortcut="Esc" onClick={() => runner.pause()} />
      <small>Esc 暂停　F9 重试</small>
    </div>
    {controls.absoluteFallback && <span className="pt-lock-hint">无法锁定鼠标，已切换绝对位置</span>}
    <div className="pt-count" hidden={phase !== "loading" && phase !== "countdown" && phase !== "resuming"}>
      <span className="pt-eyebrow">{phase === "loading" ? "载入音频" : phase === "resuming" ? "准备继续" : "准备"}</span>
      <strong className="pt-count-number" />
      {previous && <span>上轮 {(previous.accuracy * 100).toFixed(2)}% · {previous.breaks} BREAK</span>}
    </div>
  </div>;
}
