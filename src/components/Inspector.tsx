import { useEffect, useState } from "react";
import { createId, rationalFromFloat, rationalToNumber, validateChart, type ControlEvent, type NoteV1 } from "../core";
import { activeChart, useEditorStore } from "../store/editorStore";

function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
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
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function PositiveNumberField({
  label,
  value,
  step,
  onCommit,
}: {
  label: string;
  value: number;
  step: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const showAlert = useEditorStore((state) => state.showAlert);
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const next = Number(draft);
    if (!Number.isFinite(next) || next <= 0) {
      setDraft(String(value));
      showAlert("无法设置流速倍率", "流速倍率必须是大于 0 的数字；本次修改已被拒绝。");
      return;
    }
    onCommit(next);
  };

  return (
    <label className="field-row">
      <span>{label}</span>
      <input
        type="number"
        value={draft}
        step={step}
        min={0.000001}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setDraft(String(value));
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function NoteInspector({ note }: { note: NoteV1 }) {
  const updateNote = useEditorStore((state) => state.updateNote);
  const update = (recipe: (target: NoteV1) => void) => updateNote(note.id, recipe);

  return (
    <>
      <div className="inspector-title">
        <span className={`note-chip ${note.type}`}>{note.type.toUpperCase()}</span>
        <code>{note.id.slice(0, 8)}</code>
      </div>
      {note.type !== "field" && (
        <NumberField label="时间 (ms)" value={note.timeUs / 1_000} step={1} onChange={(value) => update((target) => {
          if (target.type !== "field") target.timeUs = Math.round(value * 1_000);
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
        <NumberField label="时长 (ms)" value={note.durationUs / 1_000} step={1} min={1} onChange={(value) => update((target) => {
          if (target.type === "hold") target.durationUs = Math.round(value * 1_000);
        })} />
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
        <FieldSegmentInspector note={note} />
      )}
    </>
  );
}

function FieldSegmentInspector({ note }: { note: Extract<NoteV1, { type: "field" }> }) {
  const updateNote = useEditorStore((state) => state.updateNote);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeIndex = Math.min(selectedIndex, Math.max(0, note.segments.length - 1));
  const segment = note.segments[safeIndex];
  if (!segment) return null;
  const updateSegment = (recipe: (target: typeof segment) => void) => updateNote(note.id, (target) => {
    if (target.type !== "field" || !target.segments[safeIndex]) return;
    const current = target.segments[safeIndex] as typeof segment;
    recipe(current);
    const previous = target.segments[safeIndex - 1];
    if (previous) {
      previous.endUs = current.startUs;
      previous.end = {
        center: { ...current.start.center },
        width: { ...current.start.width },
      };
    }
    const next = target.segments[safeIndex + 1];
    if (next) {
      next.startUs = current.endUs;
      next.start = {
        center: { ...current.end.center },
        width: { ...current.end.width },
      };
    }
  });
  const appendSegment = () => {
    updateNote(note.id, (target) => {
      if (target.type !== "field") return;
      const last = target.segments.at(-1);
      if (!last) return;
      target.segments.push({
        id: createId(),
        startUs: last.endUs,
        endUs: last.endUs + 1_500_000,
        start: {
          center: { ...last.end.center },
          width: { ...last.end.width },
        },
        end: {
          center: { ...last.end.center },
          width: { ...last.end.width },
        },
        centerEasing: "linear",
        widthEasing: "linear",
      });
    });
    setSelectedIndex(note.segments.length);
  };
  const removeSegment = () => {
    if (note.segments.length <= 1) return;
    updateNote(note.id, (target) => {
      if (target.type !== "field") return;
      target.segments.splice(safeIndex, 1);
      const previous = target.segments[safeIndex - 1];
      const next = target.segments[safeIndex];
      if (previous && next) {
        next.startUs = previous.endUs;
        next.start = {
          center: { ...previous.end.center },
          width: { ...previous.end.width },
        };
      }
    });
    setSelectedIndex(Math.max(0, safeIndex - 1));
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
            onClick={() => setSelectedIndex(index)}
          >
            {index + 1}
          </button>
        ))}
      </div>
      <NumberField label="开始 (ms)" value={segment.startUs / 1_000} onChange={(value) => updateSegment((target) => { target.startUs = Math.round(value * 1_000); })} />
      <NumberField label="结束 (ms)" value={segment.endUs / 1_000} onChange={(value) => updateSegment((target) => { target.endUs = Math.round(value * 1_000); })} />
      <NumberField label="起点中心" value={rationalToNumber(segment.start.center)} step={0.01} min={0} max={1} onChange={(value) => updateSegment((target) => { target.start.center = rationalFromFloat(value); })} />
      <NumberField label="起点宽度" value={rationalToNumber(segment.start.width)} step={0.01} min={0.01} max={1} onChange={(value) => updateSegment((target) => { target.start.width = rationalFromFloat(value); })} />
      <NumberField label="终点中心" value={rationalToNumber(segment.end.center)} step={0.01} min={0} max={1} onChange={(value) => updateSegment((target) => { target.end.center = rationalFromFloat(value); })} />
      <NumberField label="终点宽度" value={rationalToNumber(segment.end.width)} step={0.01} min={0.01} max={1} onChange={(value) => updateSegment((target) => { target.end.width = rationalFromFloat(value); })} />
      <label className="field-row"><span>中心曲线</span><select value={segment.centerEasing} onChange={(event) => updateSegment((target) => { target.centerEasing = event.target.value as typeof target.centerEasing; })}><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option></select></label>
      <label className="field-row"><span>宽度曲线</span><select value={segment.widthEasing} onChange={(event) => updateSegment((target) => { target.widthEasing = event.target.value as typeof target.widthEasing; })}><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option></select></label>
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
      <div className="inspector-title"><span className="note-chip event">{event.type.toUpperCase()}</span></div>
      <NumberField label="时间 (ms)" value={event.timeUs / 1_000} onChange={(value) => update((target) => { target.timeUs = Math.round(value * 1_000); })} />
      {event.type === "tempo" && <NumberField label="BPM" value={event.bpmMicro / 1_000_000} step={0.001} min={1} onChange={(value) => update((target) => { if (target.type === "tempo") target.bpmMicro = Math.round(value * 1_000_000); })} />}
      {event.type === "scroll-speed" && <PositiveNumberField label="流速倍率" value={event.multiplierMicro / 1_000_000} step={0.05} onCommit={(value) => update((target) => { if (target.type === "scroll-speed") target.multiplierMicro = Math.round(value * 1_000_000); })} />}
      {event.type === "lane-visibility" && <><NumberField label="轨道" value={event.lane} min={0} max={5} onChange={(value) => update((target) => { if (target.type === "lane-visibility") target.lane = Math.round(value); })} /><label className="field-row"><span>启用</span><input type="checkbox" checked={event.enabled} onChange={(change) => update((target) => { if (target.type === "lane-visibility") target.enabled = change.target.checked; })} /></label></>}
    </>
  );
}

export function Inspector() {
  const bundle = useEditorStore((state) => state.bundle);
  const difficulty = useEditorStore((state) => state.activeDifficulty);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const execute = useEditorStore((state) => state.execute);
  const setSelection = useEditorStore((state) => state.setSelection);
  if (!bundle || !difficulty) return null;
  const chart = activeChart({ bundle, activeDifficulty: difficulty });
  if (!chart) return null;
  const selectedNote = chart.notes.find((note) => selectedIds.includes(note.id));
  const selectedEvent = chart.events.find((event) => selectedIds.includes(event.id));
  const issues = validateChart(chart);

  return (
    <aside className="inspector-panel">
      <div className="panel-kicker">INSPECTOR</div>
      {selectedNote ? <NoteInspector note={selectedNote} /> : selectedEvent ? <EventInspector event={selectedEvent} /> : (
        <>
          <div className="inspector-title"><strong>谱面设置</strong><span>{difficulty.toUpperCase()}</span></div>
          <label className="field-row"><span>曲名</span><input value={bundle.manifest.metadata.title} onChange={(event) => execute("修改曲名", (draft) => { draft.manifest.metadata.title = event.target.value; })} /></label>
          <label className="field-row"><span>艺术家</span><input value={bundle.manifest.metadata.artist} onChange={(event) => execute("修改艺术家", (draft) => { draft.manifest.metadata.artist = event.target.value; })} /></label>
          <label className="field-row"><span>谱师</span><input value={bundle.manifest.metadata.charter} onChange={(event) => execute("修改谱师", (draft) => { draft.manifest.metadata.charter = event.target.value; })} /></label>
          <label className="field-row"><span>定数</span><input value={chart.level} placeholder="可留空" onChange={(event) => execute("修改定数", (draft) => { const target = draft.charts[difficulty]; if (target) target.level = event.target.value; })} /></label>
          <NumberField label="基础 BPM" value={chart.baseTiming.bpmMicro / 1_000_000} step={0.001} min={1} onChange={(value) => execute("修改基础 BPM", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.bpmMicro = Math.round(value * 1_000_000); })} />
          <NumberField label="音频偏移 (ms)" value={chart.baseTiming.offsetUs / 1_000} step={1} onChange={(value) => execute("修改音频偏移", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.offsetUs = Math.round(value * 1_000); })} />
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
