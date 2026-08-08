import { useEffect, useState } from "react";
import {
  rationalFromFloat,
  rationalToNumber,
  formatBeatCount,
  formatBeatDuration,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  parseBeatCount,
  TimingMap,
  validateChart,
  type ChartV1,
  type ControlEvent,
  type NoteV1,
  type Rational,
} from "../core";
import { activeChart, useEditorStore } from "../store/editorStore";

function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field-row">
      <span>{label}</span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function PositiveNumberField({
  label,
  value,
  step,
  invalidTitle = "无法设置流速倍率",
  invalidMessage = "流速倍率必须是大于 0 的数字；本次修改已被拒绝。",
  onCommit,
}: {
  label: string;
  value: number;
  step: number;
  invalidTitle?: string;
  invalidMessage?: string;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [dirty, setDirty] = useState(false);
  const showAlert = useEditorStore((state) => state.showAlert);
  useEffect(() => {
    setDraft(String(value));
    setDirty(false);
  }, [value]);

  const commit = () => {
    if (!dirty) return;
    const next = Number(draft);
    if (!Number.isFinite(next) || next <= 0) {
      setDraft(String(value));
      setDirty(false);
      showAlert(invalidTitle, invalidMessage);
      return;
    }
    onCommit(next);
    setDirty(false);
  };

  return (
    <label className="field-row">
      <span>{label}</span>
      <input
        type="number"
        value={draft}
        step={step}
        min={0.000001}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(true);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setDraft(String(value));
            setDirty(false);
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function BeatCountField({
  value,
  label = "持续拍数",
  onCommit,
}: {
  value: string;
  label?: string;
  onCommit: (value: Rational) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [dirty, setDirty] = useState(false);
  const showAlert = useEditorStore((state) => state.showAlert);
  useEffect(() => {
    setDraft(value);
    setDirty(false);
  }, [value]);

  const commit = () => {
    if (!dirty) return;
    try {
      onCommit(parseBeatCount(draft));
      setDirty(false);
    } catch {
      setDraft(value);
      setDirty(false);
      showAlert(
        "无法设置持续拍数",
        "请输入大于 0 的整数、小数或分数，例如 1、0.25、11/4。",
      );
    }
  };

  return (
    <label className="field-row">
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={draft}
        spellCheck={false}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(true);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setDraft(value);
            setDirty(false);
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function DurationFields({
  chart,
  startUs,
  endUs,
  onDurationUsChange,
}: {
  chart: ChartV1;
  startUs: number;
  endUs: number;
  onDurationUsChange: (durationUs: number) => void;
}) {
  const timing = new TimingMap(chart);
  return (
    <>
      <BeatCountField
        value={formatBeatDuration(timing, startUs, endUs)}
        onCommit={(beats) => onDurationUsChange(timing.durationUsForBeats(startUs, beats))}
      />
      <PositiveNumberField
        label="持续时间 (ms)"
        value={microsecondsToMilliseconds(endUs - startUs)}
        step={1}
        invalidTitle="无法设置持续时间"
        invalidMessage="持续时间必须是大于 0 的数字；本次修改已被拒绝。"
        onCommit={(milliseconds) => onDurationUsChange(
          Math.max(1, millisecondsToMicroseconds(milliseconds)),
        )}
      />
    </>
  );
}

function NoteInspector({ note, chart }: { note: NoteV1; chart: ChartV1 }) {
  const updateNote = useEditorStore((state) => state.updateNote);
  const update = (recipe: (target: NoteV1) => void) => updateNote(note.id, recipe);

  return (
    <>
      <div className="inspector-title">
        <span className={`note-chip ${note.type}`}>{note.type.toUpperCase()}</span>
        <code>{note.id.slice(0, 8)}</code>
      </div>
      {note.type !== "field" && (
        <NumberField label="时间 (ms)" value={microsecondsToMilliseconds(note.timeUs)} step={1} onChange={(value) => update((target) => {
          if (target.type !== "field") target.timeUs = millisecondsToMicroseconds(value);
        })} />
      )}
      {(note.type === "tap" || note.type === "hold") && (
        <>
          <NumberField label="起始轨道" value={note.laneStart} min={0} max={5} onChange={(value) => update((target) => {
            if (target.type === "tap" || target.type === "hold") target.laneStart = Math.round(value);
          })} />
          <NumberField label="跨度" value={note.laneSpan} min={1} max={4} onChange={(value) => update((target) => {
            if (target.type === "tap" || target.type === "hold") target.laneSpan = Math.round(value);
          })} />
        </>
      )}
      {note.type === "hold" && (
        <DurationFields
          chart={chart}
          startUs={note.timeUs}
          endUs={note.timeUs + note.durationUs}
          onDurationUsChange={(durationUs) => update((target) => {
            if (target.type === "hold") target.durationUs = durationUs;
          })}
        />
      )}
      {note.type === "flick" && (
        <>
          <NumberField label="中心" value={rationalToNumber(note.center)} step={0.01} min={0} max={1} onChange={(value) => update((target) => {
            if (target.type === "flick") target.center = rationalFromFloat(value);
          })} />
          <NumberField label="宽度" value={rationalToNumber(note.width)} step={0.01} min={0.01} max={1} onChange={(value) => update((target) => {
            if (target.type === "flick") target.width = rationalFromFloat(value);
          })} />
          <label className="field-row"><span>方向</span><select value={note.direction} onChange={(event) => update((target) => {
            if (target.type === "flick") target.direction = event.target.value as "left" | "right";
          })}><option value="left">向左</option><option value="right">向右</option></select></label>
        </>
      )}
      {note.type === "field" && note.segments[0] && (
        <FieldSegmentInspector note={note} chart={chart} />
      )}
    </>
  );
}

function FieldSegmentInspector({
  note,
  chart,
}: {
  note: Extract<NoteV1, { type: "field" }>;
  chart: ChartV1;
}) {
  const updateNote = useEditorStore((state) => state.updateNote);
  const appendFieldSegment = useEditorStore((state) => state.appendFieldSegment);
  const removeFieldSegment = useEditorStore((state) => state.removeFieldSegment);
  const moveFieldStart = useEditorStore((state) => state.moveFieldStart);
  const setFieldSegmentDuration = useEditorStore((state) => state.setFieldSegmentDuration);
  const activeFieldSegmentId = useEditorStore((state) => state.activeFieldSegmentId);
  const setActiveFieldSegment = useEditorStore((state) => state.setActiveFieldSegment);
  const requestedIndex = note.segments.findIndex((item) => item.id === activeFieldSegmentId);
  const safeIndex = requestedIndex >= 0 ? requestedIndex : 0;
  const segment = note.segments[safeIndex];
  useEffect(() => {
    if (segment && activeFieldSegmentId !== segment.id) setActiveFieldSegment(segment.id);
  }, [activeFieldSegmentId, segment, setActiveFieldSegment]);
  if (!segment) return null;
  const updateSegment = (recipe: (target: typeof segment) => void) => updateNote(note.id, (target) => {
    if (target.type !== "field" || !target.segments[safeIndex]) return;
    const current = target.segments[safeIndex] as typeof segment;
    recipe(current);
  });
  const appendSegment = () => {
    const segmentId = appendFieldSegment(note.id);
    if (segmentId) setActiveFieldSegment(segmentId);
  };
  const removeSegment = () => {
    if (note.segments.length <= 1) return;
    removeFieldSegment(note.id, segment.id);
    setActiveFieldSegment(note.segments[Math.max(0, safeIndex - 1)]?.id);
  };
  return (
    <>
      <div className="subsection-heading field-chain-heading">
        <span>分段链 · 共 {note.segments.length} 段</span>
        <span className="field-chain-actions">
          <button type="button" onClick={appendSegment} title="从当前末端连续追加">＋</button>
          <button type="button" onClick={removeSegment} disabled={note.segments.length <= 1} title="删除当前分段">－</button>
        </span>
      </div>
      <div className="segment-tabs" aria-label="Field 分段">
        {note.segments.map((item, index) => (
          <button
            type="button"
            className={index === safeIndex ? "active" : ""}
            key={item.id}
            onClick={() => setActiveFieldSegment(item.id)}
          >
            {index + 1}
          </button>
        ))}
      </div>
      <NumberField
        label={safeIndex === 0 ? "整链开始 (ms)" : "分段开始 (ms)"}
        value={microsecondsToMilliseconds(segment.startUs)}
        disabled={safeIndex !== 0}
        onChange={(value) => moveFieldStart(note.id, millisecondsToMicroseconds(value))}
      />
      <DurationFields
        chart={chart}
        startUs={segment.startUs}
        endUs={segment.endUs}
        onDurationUsChange={(durationUs) => setFieldSegmentDuration(note.id, segment.id, durationUs)}
      />
      <NumberField label="起点中心" value={rationalToNumber(segment.start.center)} step={0.01} min={0} max={1} onChange={(value) => updateSegment((target) => { target.start.center = rationalFromFloat(value); })} />
      <NumberField label="起点宽度" value={rationalToNumber(segment.start.width)} step={0.01} min={0.01} max={1} onChange={(value) => updateSegment((target) => { target.start.width = rationalFromFloat(value); })} />
      <NumberField label="终点中心" value={rationalToNumber(segment.end.center)} step={0.01} min={0} max={1} onChange={(value) => updateSegment((target) => { target.end.center = rationalFromFloat(value); })} />
      <NumberField label="终点宽度" value={rationalToNumber(segment.end.width)} step={0.01} min={0.01} max={1} onChange={(value) => updateSegment((target) => { target.end.width = rationalFromFloat(value); })} />
      <label className="field-row"><span>左边界曲线</span><select value={segment.leftEasing} onChange={(event) => updateSegment((target) => { target.leftEasing = event.target.value as typeof target.leftEasing; })}><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option></select></label>
      <label className="field-row"><span>右边界曲线</span><select value={segment.rightEasing} onChange={(event) => updateSegment((target) => { target.rightEasing = event.target.value as typeof target.rightEasing; })}><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option></select></label>
    </>
  );
}

function EventInspector({ event }: { event: ControlEvent }) {
  const difficulty = useEditorStore((state) => state.activeDifficulty);
  const execute = useEditorStore((state) => state.execute);
  const update = (recipe: (target: ControlEvent) => void) => execute("修改控制事件", (draft) => {
    if (!difficulty) return;
    const target = draft.charts[difficulty]?.events.find((item) => item.id === event.id);
    if (target) recipe(target as ControlEvent);
  });
  return (
    <>
      <div className="inspector-title"><span className="note-chip event">{event.type === "lane-visibility" ? "轨道显示" : event.type.toUpperCase()}</span></div>
      <NumberField label="时间 (ms)" value={microsecondsToMilliseconds(event.timeUs)} step={1} onChange={(value) => update((target) => { target.timeUs = millisecondsToMicroseconds(value); })} />
      {event.type === "tempo" && <><NumberField label="BPM" value={event.bpmMicro / 1_000_000} step={0.001} min={1} onChange={(value) => update((target) => { if (target.type === "tempo") target.bpmMicro = Math.round(value * 1_000_000); })} /><BeatCountField label="每小节拍数" value={formatBeatCount(rationalToNumber(event.beats))} onCommit={(beats) => update((target) => { if (target.type === "tempo") target.beats = beats; })} /></>}
      {event.type === "scroll-speed" && <PositiveNumberField label="流速倍率" value={event.multiplierMicro / 1_000_000} step={0.05} onCommit={(value) => update((target) => { if (target.type === "scroll-speed") target.multiplierMicro = Math.round(value * 1_000_000); })} />}
      {event.type === "lane-visibility" && <><NumberField label="轨道" value={event.lane} min={0} max={5} onChange={(value) => update((target) => { if (target.type === "lane-visibility") target.lane = Math.round(value); })} /><label className="field-row"><span>显示</span><input type="checkbox" checked={event.enabled} onChange={(change) => update((target) => { if (target.type === "lane-visibility") target.enabled = change.target.checked; })} /></label><p className="control-event-note">写入原生 lane(...)；仅控制编辑器中的轨道视觉，不限制放键。</p></>}
    </>
  );
}

function TimeRangeSelectionPanel() {
  const startUs = useEditorStore((state) => state.timeRangeStartUs);
  const endUs = useEditorStore((state) => state.timeRangeEndUs);
  const phase = useEditorStore((state) => state.timeRangePhase);
  const selectedCount = useEditorStore((state) => state.selectedIds.length);
  const applyTimeRangeSelection = useEditorStore((state) => state.applyTimeRangeSelection);
  const clearTimeRangeSelection = useEditorStore((state) => state.clearTimeRangeSelection);
  const setStatusMessage = useEditorStore((state) => state.setStatusMessage);
  const [startDraft, setStartDraft] = useState("");
  const [endDraft, setEndDraft] = useState("");

  useEffect(() => {
    setStartDraft(startUs === undefined ? "" : String(microsecondsToMilliseconds(startUs)));
  }, [startUs]);

  useEffect(() => {
    setEndDraft(endUs === undefined ? "" : String(microsecondsToMilliseconds(endUs)));
  }, [endUs]);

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
      <p className="time-range-hint">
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
          onKeyDown={(event) => { if (event.key === "Enter") apply(); }}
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
          onKeyDown={(event) => { if (event.key === "Enter") apply(); }}
        />
      </label>
      <div className="time-range-actions">
        <button type="button" onClick={apply}>应用范围</button>
        <button type="button" onClick={clearTimeRangeSelection}>清除范围</button>
      </div>
    </div>
  );
}

export function Inspector() {
  const bundle = useEditorStore((state) => state.bundle);
  const difficulty = useEditorStore((state) => state.activeDifficulty);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const execute = useEditorStore((state) => state.execute);
  const setSelection = useEditorStore((state) => state.setSelection);
  const mirrorSelected = useEditorStore((state) => state.mirrorSelected);
  const copySelected = useEditorStore((state) => state.copySelected);
  const cutSelected = useEditorStore((state) => state.cutSelected);
  const deleteSelected = useEditorStore((state) => state.deleteSelected);
  const playing = useEditorStore((state) => state.playing);
  const tool = useEditorStore((state) => state.tool);
  if (!bundle || !difficulty) return null;
  const chart = activeChart({ bundle, activeDifficulty: difficulty });
  if (!chart) return null;
  const selectedNotes = chart.notes.filter((note) => selectedIds.includes(note.id));
  const selectedEvents = chart.events.filter((event) => selectedIds.includes(event.id));
  const selectedNote = selectedIds.length === 1 ? selectedNotes[0] : undefined;
  const selectedEvent = selectedIds.length === 1 ? selectedEvents[0] : undefined;
  const multipleSelected = selectedIds.length > 1;
  const canMirror = !playing && selectedNotes.length > 0 && selectedEvents.length === 0
    && selectedNotes.length === selectedIds.length;
  const issues = validateChart(chart);

  return (
    <aside className="inspector-panel">
      <div className="panel-kicker">INSPECTOR</div>
      {tool === "time-range" && <TimeRangeSelectionPanel />}
      {selectedIds.length > 0 && (
        <div className="selection-actions">
          <button type="button" onClick={copySelected} title="Ctrl+C">复制</button>
          <button type="button" onClick={cutSelected} disabled={playing} title="Ctrl+X">剪切</button>
          <button type="button" onClick={mirrorSelected} disabled={!canMirror} title="左右镜像 (M)">左右镜像</button>
          <button type="button" onClick={deleteSelected}>删除</button>
        </div>
      )}
      {multipleSelected ? (
        <div className="multi-selection-summary">
          <div className="inspector-title"><strong>已选择 {selectedIds.length} 个对象</strong></div>
          <div>按键 {selectedNotes.length}</div>
          <div>控制事件 {selectedEvents.length}</div>
        </div>
      ) : selectedNote ? <NoteInspector note={selectedNote} chart={chart} /> : selectedEvent ? <EventInspector event={selectedEvent} /> : (
        <>
          <div className="inspector-title"><strong>谱面设置</strong><span>{difficulty.toUpperCase()}</span></div>
          <label className="field-row"><span>曲名</span><input value={bundle.manifest.metadata.title} onChange={(event) => execute("修改曲名", (draft) => { draft.manifest.metadata.title = event.target.value; })} /></label>
          <label className="field-row"><span>艺术家</span><input value={bundle.manifest.metadata.artist} onChange={(event) => execute("修改艺术家", (draft) => { draft.manifest.metadata.artist = event.target.value; })} /></label>
          <label className="field-row"><span>谱师</span><input value={bundle.manifest.metadata.charter} onChange={(event) => execute("修改谱师", (draft) => { draft.manifest.metadata.charter = event.target.value; })} /></label>
          <label className="field-row"><span>定数</span><input value={chart.level} placeholder="可留空" onChange={(event) => execute("修改定数", (draft) => { const target = draft.charts[difficulty]; if (target) target.level = event.target.value; })} /></label>
          <NumberField label="基础 BPM" value={chart.baseTiming.bpmMicro / 1_000_000} step={0.001} min={1} onChange={(value) => execute("修改基础 BPM", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.bpmMicro = Math.round(value * 1_000_000); })} />
          <BeatCountField label="每小节拍数" value={formatBeatCount(rationalToNumber(chart.baseTiming.beats))} onCommit={(beats) => execute("修改基础 beats", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.beats = beats; })} />
          <NumberField label="音频偏移 (ms)" value={microsecondsToMilliseconds(chart.baseTiming.offsetUs)} step={1} onChange={(value) => execute("修改音频偏移", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.offsetUs = millisecondsToMicroseconds(value); })} />
        </>
      )}
      <div className="subsection-heading validation-heading"><span>校验</span><span className={`issue-count ${issues.some((item) => item.severity === "error") ? "has-error" : ""}`}>{issues.length}</span></div>
      <div className="validation-list">
        {issues.length === 0 ? <div className="empty-state">当前谱面没有发现问题。</div> : issues.slice(0, 20).map((issue, index) => (
          <button type="button" className={`validation-item ${issue.severity}`} key={`${issue.code}-${index}`} onClick={() => issue.objectId && setSelection([issue.objectId])}>
            <span>{issue.severity === "error" ? "!" : "△"}</span><span>{issue.message}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
