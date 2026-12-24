import { useMemo } from "react";
import { formatBeatPosition, TimingMap, type ChartV1, type ValidationIssue } from "../../core";
import { zhCN } from "../../i18n/zh-CN";
import { ProfileBoundary } from "../../performance/performanceProbe";
import { useEditorStore } from "../../store/editorStore";
import { usePlaybackPositionStore } from "../../store/playbackPositionStore";
import { Icon } from "../../ui/Icon";
import { useWorkspace } from "./useWorkspace";

function BeatStatus({ timing }: { timing: TimingMap }) {
  const currentTimeUs = usePlaybackPositionStore((state) => state.currentTimeUs);
  return <span className="beat-status">Beat {formatBeatPosition(timing, currentTimeUs)}</span>;
}

function StatusMessage() {
  const message = useEditorStore((state) => state.statusMessage);
  return (
    <span role="status" className="status-message truncate" aria-live="polite" aria-atomic="true" data-tip={message}>
      {message}
    </span>
  );
}

export function StatusBar({ chart, issues }: { chart: ChartV1; issues: ValidationIssue[] }) {
  const { mode, drawer, activatePanel } = useWorkspace();
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  const selected = useEditorStore((state) => state.selectedIds.length);
  const tool = useEditorStore((state) => state.tool);
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const showIssues = () => {
    activatePanel(false);
    requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>(".validation-heading");
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: "start" });
    });
  };

  return (
    <footer className="statusbar" inert={!!drawer}>
      <span className="status-mode"><Icon name={tool} />{mode === "focus" ? "沉浸编辑 · " : "工具 · "}{zhCN.tools[tool]}</span>
      <StatusMessage />
      {selected > 0 && <span className="status-selection">已选 {selected}</span>}
      <ProfileBoundary id="time-readout">
        <BeatStatus timing={timing} />
      </ProfileBoundary>
      <span>{chart.notes.length} notes</span>
      <span>{chart.events.length} events</span>
      <button
        type="button"
        className={`status-validation ${errors ? "error" : issues.length ? "warning" : "valid"}`}
        data-tip={`${errors} 个错误，${issues.length - errors} 个警告`}
        aria-label="查看谱面校验"
        disabled={mode === "focus"}
        onClick={showIssues}
      >
        <Icon name={errors ? "error" : issues.length ? "warning" : "valid"} />
        {issues.length ? `校验 ${issues.length}` : "校验通过"}
      </button>
    </footer>
  );
}
