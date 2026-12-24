import { useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  applyEasing,
  isSkyAreaNote,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  type ChartV1, type Easing, type SkyAreaNote, type SkyAreaSegment,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Button } from "../../ui/Button";
import { Panel } from "../../ui/Panel";
import { DurationFields, NumberField, RationalField } from "./Fields";

function curvePoints(easing: Easing) {
  return Array.from({ length: 25 }, (_, x) => `${x},${16 - 16 * applyEasing(easing, x / 24)}`).join(" ");
}

function EasingField({ label, value, onChange }: {
  label: string; value: Easing; onChange: (value: Easing) => void;
}) {
  return (
    <label className="field-row easing-field">
      <span>{label}</span>
      <svg viewBox="-1 -1 26 18" width="26" height="18" aria-hidden="true" fill="none" stroke="currentColor">
        <path d="M0 0V16H24" opacity=".35" />
        <polyline points={curvePoints(value)} strokeWidth="1.6" />
      </svg>
      <select value={value} onChange={(event) => onChange(event.target.value as Easing)}>
        <option value="linear">Linear</option>
        <option value="ease-in">Ease in</option>
        <option value="ease-out">Ease out</option>
      </select>
    </label>
  );
}

function SegmentNavigator({ segments, active, onChange }: {
  segments: SkyAreaSegment[]; active: number; onChange: (segmentId: string) => void;
}) {
  const tabs = useRef<HTMLDivElement>(null);
  const long = segments.length > 5;
  const last = segments.length - 1;
  const move = (index: number) => onChange(segments[index].id);
  useEffect(() => {
    const rail = tabs.current;
    const tab = rail?.children[active] as HTMLElement | undefined;
    if (!rail || !tab || !long) return;
    const center = () => {
      rail.scrollLeft = tab.offsetLeft - (rail.clientWidth - tab.offsetWidth) / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [active, long, segments[active].id]);
  return (
    <div className="segment-navigator">
      {long && <Button compact icon="left" variant="quiet" aria-label="上一分段" disabled={active === 0}
        onClick={() => move(active - 1)} />}
      <div className="segment-tabs" role="group" aria-label="SkyArea 分段" ref={tabs}
        onKeyDown={(event) => {
          const target = event.key === "Home" ? 0 : event.key === "End" ? last
            : event.key === "ArrowLeft" ? Math.max(0, active - 1)
            : event.key === "ArrowRight" ? Math.min(last, active + 1) : undefined;
          if (target === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          move(target);
          (tabs.current?.children[target] as HTMLElement)?.focus({ preventScroll: true });
        }}>
        {segments.map((item, index) => (
          <Button compact variant="quiet" key={item.id}
            className={index === active ? "active" : ""} aria-pressed={index === active}
            aria-label={`编辑第 ${index + 1} 段`} tabIndex={index === active ? 0 : -1}
            tip={`第 ${index + 1} 段`}
            data-detail={`${microsecondsToMilliseconds(item.startUs)} – ${microsecondsToMilliseconds(item.endUs)} ms`}
            onClick={() => move(index)}>
            {index + 1}
          </Button>
        ))}
      </div>
      {long && <Button compact icon="right" variant="quiet" aria-label="下一分段" disabled={active === last}
        onClick={() => move(active + 1)} />}
      <span className="segment-count">{active + 1} / {segments.length} 段</span>
    </div>
  );
}

export function SkyAreaProperties({ note, chart }: { note: SkyAreaNote; chart: ChartV1 }) {
  const state = useEditorStore(useShallow((s) => ({
    updateNote: s.updateNote,
    appendSkyAreaSegment: s.appendSkyAreaSegment,
    removeSkyAreaSegment: s.removeSkyAreaSegment,
    splitSelectedSkyArea: s.splitSelectedSkyArea,
    moveSkyAreaStart: s.moveSkyAreaStart,
    setSkyAreaSegmentDuration: s.setSkyAreaSegmentDuration,
    activeId: s.activeSkyAreaSegmentId,
    setActive: s.setActiveSkyAreaSegment,
    selectWhole: s.selectWholeSkyArea,
    selectSegment: s.selectSkyAreaSegment,
    segmentScoped: s.skyAreaSegmentScopeId === note.id,
    busy: s.playing || Boolean(s.noteEditGesture),
  })));
  const index = Math.max(0, note.segments.findIndex((item) => item.id === state.activeId));
  const segment = note.segments[index];
  const { activeId, setActive, segmentScoped } = state;
  useEffect(() => {
    if (segment && activeId !== segment.id) setActive(segment.id);
  }, [activeId, segment, setActive]);
  if (!segment) return null;
  const canSplit = index > 0 && !state.busy;
  const updateSegment = (recipe: (target: SkyAreaSegment) => void) => state.updateNote(note.id, (target) => {
    if (isSkyAreaNote(target) && target.segments[index]?.id === segment.id) recipe(target.segments[index]);
  });
  const removeSegment = () => {
    state.removeSkyAreaSegment(note.id, segment.id);
    setActive(note.segments[index === 0 ? 1 : index - 1]?.id);
  };

  return (
    <div className="skyarea-properties">
      {note.segments.length > 1 && (
        <div className="skyarea-scope-note" data-scope={segmentScoped ? "segment" : "whole"}>
          <span>移动范围</span>
          <div className="scope-options" role="group" aria-label="SkyArea 移动范围">
            <Button compact variant="quiet" aria-pressed={!segmentScoped} disabled={state.busy}
              tip="移动整个 SkyArea" data-detail="双击画布中的 SkyArea 选中整体，可同时移动时间与位置"
              onClick={() => state.selectWhole(note.id, segment.id)}>整体</Button>
            <Button compact variant="quiet" aria-pressed={segmentScoped} disabled={state.busy}
              tip="只移动当前分段" data-detail="单击画布中的分段，只沿水平方向移动该段"
              onClick={() => state.selectSegment(note.id, segment.id)}>当前段</Button>
          </div>
        </div>
      )}
      <SegmentNavigator segments={note.segments} active={index} onChange={setActive} />
      <div className="skyarea-chain-actions" role="group" aria-label="分段操作">
        <Button compact icon="new" onClick={() => state.appendSkyAreaSegment(note.id)}
          disabled={state.busy} title="从当前末端连续追加">追加</Button>
        <Button compact icon="split" aria-label="拆分 SkyArea"
          onClick={state.splitSelectedSkyArea} disabled={!canSplit}
          tip={canSplit ? "从本段起点拆分为两个 SkyArea" : "从第二段起可拆分 SkyArea"}>拆分</Button>
        <Button compact icon="remove" variant="quiet" aria-label="删除当前分段" tip="删除当前分段"
          onClick={removeSegment} disabled={state.busy || note.segments.length <= 1}>删段</Button>
      </div>
      <Panel className="property-group" title={`第 ${index + 1} 段 · 时间`} key={segment.id}>
        <NumberField
          label={index === 0 ? "整链开始 (ms)" : "分段开始 (ms)"}
          value={microsecondsToMilliseconds(segment.startUs)}
          disabled={index !== 0}
          onCommit={(value) => state.moveSkyAreaStart(note.id, millisecondsToMicroseconds(value))}
        />
        <DurationFields
          chart={chart}
          startUs={segment.startUs}
          endUs={segment.endUs}
          onDurationUsChange={(durationUs) => state.setSkyAreaSegmentDuration(note.id, segment.id, durationUs)}
        />
      </Panel>
      <Panel className="property-group" title={`第 ${index + 1} 段 · 几何`} key={`${segment.id}:shape`}>
        <div className="endpoint-grid">
          {(["start", "end"] as const).map((endpoint) => (
            <div className="endpoint" key={endpoint}>
              <RationalField label={endpoint === "start" ? "起点中心" : "终点中心"}
                value={segment[endpoint].center} min={0} max={1}
                onCommit={(value) => updateSegment((target) => { target[endpoint].center = value; })} />
              <RationalField label={endpoint === "start" ? "起点宽度" : "终点宽度"}
                value={segment[endpoint].width} min={0.01} max={1}
                onCommit={(value) => updateSegment((target) => { target[endpoint].width = value; })} />
            </div>
          ))}
        </div>
        <EasingField label="左边界曲线" value={segment.leftEasing}
          onChange={(value) => updateSegment((target) => { target.leftEasing = value; })} />
        <EasingField label="右边界曲线" value={segment.rightEasing}
          onChange={(value) => updateSegment((target) => { target.rightEasing = value; })} />
      </Panel>
    </div>
  );
}
