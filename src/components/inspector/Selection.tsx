import { useEffect, useState } from "react";
import {
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  rationalEquals,
  selectionHorizontalMode,
  type ControlEvent,
  type NoteV1,
  type Rational,
} from "../../core";
import { useEditorStore, type SelectionInspectorUpdate } from "../../store/editorStore";
import { Button } from "../../ui/Button";
import { NumberField, RationalField } from "./Fields";

function commonNumber<T>(items: readonly T[], read: (item: T) => number): number | undefined {
  if (items.length === 0) return undefined;
  const first = read(items[0]);
  return items.every((item) => read(item) === first) ? first : undefined;
}

function commonRational<T>(items: readonly T[], read: (item: T) => Rational): Rational | undefined {
  if (items.length === 0) return undefined;
  const first = read(items[0]);
  return items.every((item) => rationalEquals(read(item), first)) ? first : undefined;
}

export function MultiSelectionInspector({
  selectedIds,
  selectedNotes,
  selectedEvents,
}: {
  selectedIds: string[];
  selectedNotes: NoteV1[];
  selectedEvents: ControlEvent[];
}) {
  const applySelectionInspectorUpdate = useEditorStore((state) => state.applySelectionInspectorUpdate);
  const horizontalMode = selectionHorizontalMode(selectedNotes, selectedEvents);
  const allValid = selectedNotes.length + selectedEvents.length === selectedIds.length;
  const allGround = allValid && selectedEvents.length === 0 && selectedNotes.length > 0
    && selectedNotes.every((note) => note.type === "tap" || note.type === "hold");
  const allHold = allValid && selectedEvents.length === 0 && selectedNotes.length > 0
    && selectedNotes.every((note) => note.type === "hold");
  const allFlick = allValid && selectedEvents.length === 0 && selectedNotes.length > 0
    && selectedNotes.every((note) => note.type === "flick");
  const holdNotes = selectedNotes.filter((note): note is Extract<NoteV1, { type: "hold" }> => note.type === "hold");
  const flickNotes = selectedNotes.filter((note): note is Extract<NoteV1, { type: "flick" }> => note.type === "flick");
  const commonDirection = allFlick && flickNotes.every((note) => note.direction === flickNotes[0]?.direction)
    ? flickNotes[0]?.direction
    : undefined;

  const apply = (update: SelectionInspectorUpdate) => applySelectionInspectorUpdate(update);

  return (
    <div className="multi-selection-inspector">
      <div className="multi-selection-summary">
        <div className="inspector-title"><strong>已选择 {selectedIds.length} 个对象</strong></div>
        <span>按键 {selectedNotes.length}</span>
        <span>控制事件 {selectedEvents.length}</span>
      </div>
      <h2 className="subsection-heading">整体变换</h2>
      <NumberField batch
        label="时间偏移 (ms)"
        value={0}
        step={1}
        onCommit={(value) => apply({ kind: "time-offset", deltaUs: millisecondsToMicroseconds(value) })}
      />
      {horizontalMode !== "none" && (
        <NumberField batch
          label={horizontalMode === "ground" ? "轨道偏移" : "横向偏移"}
          value={0}
          step={horizontalMode === "ground" ? 1 : 0.01}
          integer={horizontalMode === "ground"}
          onCommit={(value) => apply({ kind: "horizontal-offset", delta: value })}
        />
      )}
      {allGround && (
        <>
          <h2 className="subsection-heading">GROUND 公共属性</h2>
          <NumberField batch
            label="起始轨道"
            value={commonNumber(selectedNotes, (note) => (note.type === "tap" || note.type === "hold" ? note.laneStart : 0))}
            min={0}
            max={5}
            integer
            onCommit={(value) => apply({ kind: "ground-shape", laneStart: value })}
          />
          <NumberField batch
            label="跨度"
            value={commonNumber(selectedNotes, (note) => (note.type === "tap" || note.type === "hold" ? note.laneSpan : 0))}
            min={1}
            max={4}
            integer
            onCommit={(value) => apply({ kind: "ground-shape", laneSpan: value })}
          />
        </>
      )}
      {allHold && (
        <>
          <h2 className="subsection-heading">HOLD 公共属性</h2>
          <NumberField batch
            label="持续时间 (ms)"
            value={commonNumber(holdNotes, (note) => microsecondsToMilliseconds(note.durationUs))}
            min={0.001}
            step={1}
            invalidTitle="无法设置持续时间"
            invalidMessage="持续时间必须是大于 0 的数字。"
            onCommit={(value) => apply({ kind: "hold-duration", durationUs: millisecondsToMicroseconds(value) })}
          />
        </>
      )}
      {allFlick && (
        <>
          <h2 className="subsection-heading">FLICK 公共属性</h2>
          <RationalField batch
            label="宽度"
            value={commonRational(flickNotes, (note) => note.width)}
            min={0.01}
            max={1}
            onCommit={(value) => apply({ kind: "flick-properties", width: value })}
          />
          <label className="field-row">
            <span>方向</span>
            <select
              value={commonDirection ?? ""}
              onChange={(event) => {
                const direction = event.target.value as "left" | "right";
                if (direction === "left" || direction === "right") apply({ kind: "flick-properties", direction });
              }}
            >
              <option value="">多个值</option>
              <option value="left">向左</option>
              <option value="right">向右</option>
            </select>
          </label>
        </>
      )}
      {(!allGround && !allFlick) && (
        <p className="help-text">这里只显示选中对象共有的操作。请单选后调整分段几何或控制事件参数。</p>
      )}
    </div>
  );
}

export function TimeRangeSelectionPanel() {
  const startUs = useEditorStore((state) => state.timeRangeStartUs);
  const endUs = useEditorStore((state) => state.timeRangeEndUs);
  const phase = useEditorStore((state) => state.timeRangePhase);
  const selectedCount = useEditorStore((state) => state.selectedIds.length);
  const applyTimeRangeSelection = useEditorStore((state) => state.applyTimeRangeSelection);
  const clearTimeRangeSelection = useEditorStore((state) => state.clearTimeRangeSelection);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [startDraft, setStartDraft] = useState("");
  const [endDraft, setEndDraft] = useState("");

  const startValue = startUs === undefined ? "" : String(microsecondsToMilliseconds(startUs));
  const endValue = endUs === undefined ? "" : String(microsecondsToMilliseconds(endUs));
  useEffect(() => setStartDraft(startValue), [startValue]);
  useEffect(() => setEndDraft(endValue), [endValue]);

  const apply = () => {
    const startMs = Number(startDraft);
    const endMs = Number(endDraft);
    if (!startDraft.trim() || !endDraft.trim() || !Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      setStatusMessage("请输入有效的范围起点和终点");
      return;
    }
    applyTimeRangeSelection(
      millisecondsToMicroseconds(startMs),
      millisecondsToMicroseconds(endMs),
    );
  };

  return (
    <div className="time-range-panel">
      <div className="subsection-heading time-range-heading"><span>时间范围选择</span><span>{selectedCount} 个对象</span></div>
      <p className="help-text time-range-hint">
        {phase === "end" ? "请点击画布设置终点" : "可点击画布，或在下方输入完整范围"}
      </p>
      <label className="field-row">
        <span>起点 (ms)</span>
        <input
          aria-label="范围起点 (ms)"
          type="number"
          step="1"
          value={startDraft}
          onChange={(event) => setStartDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") apply();
            if (event.key === "Escape" && startDraft !== startValue) {
              event.preventDefault();
              setStartDraft(startValue);
            }
          }}
        />
      </label>
      <label className="field-row">
        <span>终点 (ms)</span>
        <input
          aria-label="范围终点 (ms)"
          type="number"
          step="1"
          value={endDraft}
          onChange={(event) => setEndDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") apply();
            if (event.key === "Escape" && endDraft !== endValue) {
              event.preventDefault();
              setEndDraft(endValue);
            }
          }}
        />
      </label>
      <div className="time-range-actions">
        <Button compact onClick={apply}>应用范围</Button>
        <Button compact variant="quiet" onClick={clearTimeRangeSelection}>清除范围</Button>
      </div>
    </div>
  );
}
