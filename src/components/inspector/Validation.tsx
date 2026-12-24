import { useMemo, useRef, useState } from "react";
import { microsecondsToMilliseconds, noteStartUs, type ChartV1, type ValidationIssue } from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";

const PAGE_SIZE = 20;

export function Validation({ issues, chart, onSelect }: {
  issues: ValidationIssue[]; chart: ChartV1; onSelect: () => void;
}) {
  const setSelection = useEditorStore((state) => state.setSelection);
  const heading = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState(0);
  const pages = Math.ceil(issues.length / PAGE_SIZE);
  const current = Math.max(0, Math.min(page, pages - 1));
  const changePage = (next: number) => {
    setPage(next);
    heading.current?.scrollIntoView({ block: "start" });
  };
  const times = useMemo(() => {
    const map = new Map<string, number>();
    if (!issues.length) return map;
    for (const note of chart.notes) map.set(note.id, noteStartUs(note));
    for (const event of chart.events) map.set(event.id, event.timeUs);
    return map;
  }, [chart, issues]);
  const errors = issues.filter((issue) => issue.severity === "error").length;

  return (
    <section className="validation-panel">
      <h2 className="subsection-heading validation-heading" tabIndex={-1} ref={heading}>
        <span>校验</span>
        <span className={`issue-count ${errors ? "has-error" : ""}`}>{issues.length}</span>
        {issues.length > 0 && <span className="issue-summary">{errors} 错误 · {issues.length - errors} 警告</span>}
      </h2>
      <div className="validation-list">
        {issues.length === 0 && <div className="empty-state"><Icon name="valid" />当前谱面没有发现问题。</div>}
        {issues.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(({ code, severity, message, objectId }, i) => {
          const time = objectId ? times.get(objectId) : undefined;
          return (
            <button
              type="button" key={`${code}-${i}`} className={`validation-item ${severity}`}
              disabled={!objectId} data-tip={objectId ? "在属性面板中选择对应对象" : undefined}
              onClick={() => {
                if (objectId) setSelection([objectId]);
                onSelect();
              }}
            >
              <Icon name={severity} />
              <span>
                <strong>{severity === "error" ? "错误" : "警告"}{time !== undefined && ` · ${microsecondsToMilliseconds(time)} ms`}</strong>
                {message}
              </span>
            </button>
          );
        })}
        {pages > 1 && (
          <div className="issue-pages">
            <Button compact icon="left" aria-label="上一页校验结果" disabled={current === 0} onClick={() => changePage(current - 1)} />
            {current + 1} / {pages}
            <Button compact icon="right" aria-label="下一页校验结果" disabled={current === pages - 1} onClick={() => changePage(current + 1)} />
          </div>
        )}
      </div>
    </section>
  );
}
