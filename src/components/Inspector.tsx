import { useEffect, useState } from "react";
import {
  canMergeSkyAreas,
  compareRational,
  formatRationalDisplay,
  formatBeatCount,
  formatBeatDuration,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  parseBeatCount,
  parseRationalInput,
  rationalEquals,
  rationalFromFloat,
  rationalToNumber,
  selectionHorizontalMode,
  isSkyAreaNote,
  TimingMap,
  type ValidationIssue,
  type ChartV1,
  type ControlEvent,
  type NoteV1,
  type Rational,
  type SkyAreaNote,
} from "../core";
import {
  activeChart,
  useEditorStore,
  type SelectionInspectorUpdate,
} from "../store/editorStore";

function rationalInRange(value: Rational, min?: number, max?: number): boolean {
  return (min === undefined || compareRational(value, rationalFromFloat(min)) >= 0)
    && (max === undefined || compareRational(value, rationalFromFloat(max)) <= 0);
}

function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  disabled = false,
  integer = false,
  invalidTitle = "无法修改数值",
  invalidMessage = "请输入有效的数值。",
  onCommit,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  integer?: boolean;
  invalidTitle?: string;
  invalidMessage?: string;
  onCommit: (value: number) => void;
}) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const canonical = Number.isFinite(value) ? String(value) : "";
  const [draft, setDraft] = useState(canonical);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDraft(canonical);
    setDirty(false);
  }, [canonical]);

  const reset = (input = canonical) => {
    setDraft(input);
    setDirty(false);
  };
  const commit = () => {
    if (!dirty) return;
    const raw = draft.trim();
    const parsed = Number(raw);
    const next = integer ? Math.round(parsed) : parsed;
    if (!raw || !Number.isFinite(parsed) || !Number.isFinite(next)
      || (min !== undefined && next < min)
      || (max !== undefined && next > max)) {
      reset();
      showAlert(invalidTitle, invalidMessage);
      return;
    }
    onCommit(next);
    reset();
  };

  return (
    <label className="field-row">
      <span>{label}</span>
      <input
        type="number"
        value={draft}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(true);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            reset();
          }
        }}
      />
    </label>
  );
}

function RationalField({
  label,
  value,
  min,
  max,
  invalidTitle = "无法修改坐标",
  invalidMessage = "请输入有效范围内的整数、小数或分数，例如 0、0.5、3/8。",
  onCommit,
}: {
  label: string;
  value: Rational;
  min?: number;
  max?: number;
  invalidTitle?: string;
  invalidMessage?: string;
  onCommit: (value: Rational) => void;
}) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const display = formatRationalDisplay(value);
  const canonical = display.text;
  const [draft, setDraft] = useState(canonical);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDraft(canonical);
    setDirty(false);
  }, [canonical, display.exactText]);

  const reset = () => {
    setDraft(canonical);
    setDirty(false);
  };
  const commit = () => {
    if (!dirty) return;
    const raw = draft.trim();
    try {
      const parsed = parseRationalInput(raw);
      if (!rationalInRange(parsed, min, max)) {
        throw new Error("Rational value is outside the accepted range");
      }
      if (raw !== canonical && !rationalEquals(parsed, value)) onCommit(parsed);
      reset();
    } catch {
      reset();
      showAlert(invalidTitle, invalidMessage);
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
        title={display.approximated ? `显示近似值；精确值为 ${display.exactText}` : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(true);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            reset();
          }
        }}
      />
    </label>
  );
}

function TextField({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDraft(value);
    setDirty(false);
  }, [value]);

  const reset = () => {
    setDraft(value);
    setDirty(false);
  };
  const commit = () => {
    if (!dirty) return;
    if (draft !== value) onCommit(draft);
    reset();
  };

  return (
    <label className="field-row">
      <span>{label}</span>
      <input
        type="text"
        value={draft}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value);
          setDirty(true);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            reset();
          }
        }}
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
    setDraft(String(value));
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
      setDraft(value);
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
        <span className={`note-chip ${note.type}`}>{isSkyAreaNote(note) ? "SKYAREA" : note.type.toUpperCase()}</span>
        <code>{note.id.slice(0, 8)}</code>
      </div>
      {!isSkyAreaNote(note) && (
        <NumberField label="时间 (ms)" value={microsecondsToMilliseconds(note.timeUs)} step={1} onCommit={(value) => update((target) => {
          if (!isSkyAreaNote(target)) target.timeUs = millisecondsToMicroseconds(value);
        })} />
      )}
      {(note.type === "tap" || note.type === "hold") && (
        <>
          <NumberField label="起始轨道" value={note.laneStart} min={0} max={5} integer onCommit={(value) => update((target) => {
            if (target.type === "tap" || target.type === "hold") target.laneStart = Math.round(value);
          })} />
          <NumberField label="跨度" value={note.laneSpan} min={1} max={4} integer onCommit={(value) => update((target) => {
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
          <RationalField label="中心" value={note.center} min={0} max={1} onCommit={(value) => update((target) => {
            if (target.type === "flick") target.center = value;
          })} />
          <RationalField label="宽度" value={note.width} min={0.01} max={1} onCommit={(value) => update((target) => {
            if (target.type === "flick") target.width = value;
          })} />
          <label className="field-row"><span>方向</span><select value={note.direction} onChange={(event) => update((target) => {
            if (target.type === "flick") target.direction = event.target.value as "left" | "right";
          })}><option value="left">向左</option><option value="right">向右</option></select></label>
        </>
      )}
      {isSkyAreaNote(note) && note.segments[0] && (
        <SkyAreaSegmentInspector note={note} chart={chart} />
      )}
    </>
  );
}

function SkyAreaSegmentInspector({
  note,
  chart,
}: {
  note: SkyAreaNote;
  chart: ChartV1;
}) {
  const updateNote = useEditorStore((state) => state.updateNote);
  const appendSkyAreaSegment = useEditorStore((state) => state.appendSkyAreaSegment);
  const removeSkyAreaSegment = useEditorStore((state) => state.removeSkyAreaSegment);
  const splitSelectedSkyArea = useEditorStore((state) => state.splitSelectedSkyArea);
  const moveSkyAreaStart = useEditorStore((state) => state.moveSkyAreaStart);
  const setSkyAreaSegmentDuration = useEditorStore((state) => state.setSkyAreaSegmentDuration);
  const activeSkyAreaSegmentId = useEditorStore((state) => state.activeSkyAreaSegmentId);
  const setActiveSkyAreaSegment = useEditorStore((state) => state.setActiveSkyAreaSegment);
  const segmentScoped = useEditorStore((state) => state.skyAreaSegmentScopeId === note.id);
  const playing = useEditorStore((state) => state.playing);
  const noteEditGesture = useEditorStore((state) => state.noteEditGesture);
  const requestedIndex = note.segments.findIndex((item) => item.id === activeSkyAreaSegmentId);
  const safeIndex = requestedIndex >= 0 ? requestedIndex : 0;
  const segment = note.segments[safeIndex];
  useEffect(() => {
    if (segment && activeSkyAreaSegmentId !== segment.id) setActiveSkyAreaSegment(segment.id);
  }, [activeSkyAreaSegmentId, segment, setActiveSkyAreaSegment]);
  if (!segment) return null;
  const canSplit = note.segments.length > 1 && safeIndex > 0 && !playing && !noteEditGesture;
  const updateSegment = (recipe: (target: typeof segment) => void) => updateNote(note.id, (target) => {
    if (!isSkyAreaNote(target) || !target.segments[safeIndex]) return;
    const current = target.segments[safeIndex] as typeof segment;
    recipe(current);
  });
  const appendSegment = () => {
    const segmentId = appendSkyAreaSegment(note.id);
    if (segmentId) setActiveSkyAreaSegment(segmentId);
  };
  const removeSegment = () => {
    if (note.segments.length <= 1) return;
    removeSkyAreaSegment(note.id, segment.id);
    setActiveSkyAreaSegment(note.segments[Math.max(0, safeIndex - 1)]?.id);
  };
  return (
    <>
      <div className="subsection-heading skyarea-chain-heading">
        <span>分段链 · 共 {note.segments.length} 段</span>
        <span className="skyarea-chain-actions">
          <button type="button" onClick={appendSegment} title="从当前末端连续追加">＋</button>
          <button
            type="button"
            aria-label="拆分 SkyArea"
            onClick={splitSelectedSkyArea}
            disabled={!canSplit}
            title={canSplit ? "从当前分段起点拆分 SkyArea" : "请选择第二段或之后的分段再拆分"}
          >拆</button>
          <button type="button" onClick={removeSegment} disabled={note.segments.length <= 1} title="删除当前分段">－</button>
        </span>
      </div>
      <div className="segment-tabs" aria-label="SkyArea 分段">
        {note.segments.map((item, index) => (
          <button
            type="button"
            className={index === safeIndex ? "active" : ""}
            key={item.id}
            onClick={() => setActiveSkyAreaSegment(item.id)}
          >
            {index + 1}
          </button>
        ))}
      </div>
      {note.segments.length > 1 && (
        <p className="skyarea-scope-note" data-scope={segmentScoped ? "segment" : "whole"}>
          {segmentScoped
            ? `拖动或左右键只水平移动第 ${safeIndex + 1} 段；双击 SkyArea 选中整体`
            : "已选中整体：拖动整体平移；单击某段只编辑该段"}
        </p>
      )}
      <NumberField
        key={`${note.id}:${segment.id}:start`}
        label={safeIndex === 0 ? "整链开始 (ms)" : "分段开始 (ms)"}
        value={microsecondsToMilliseconds(segment.startUs)}
        disabled={safeIndex !== 0}
        onCommit={(value) => moveSkyAreaStart(note.id, millisecondsToMicroseconds(value))}
      />
      <DurationFields
        key={`${note.id}:${segment.id}:duration`}
        chart={chart}
        startUs={segment.startUs}
        endUs={segment.endUs}
        onDurationUsChange={(durationUs) => setSkyAreaSegmentDuration(note.id, segment.id, durationUs)}
      />
      <RationalField key={`${note.id}:${segment.id}:start-center`} label="起点中心" value={segment.start.center} min={0} max={1} onCommit={(value) => updateSegment((target) => { target.start.center = value; })} />
      <RationalField key={`${note.id}:${segment.id}:start-width`} label="起点宽度" value={segment.start.width} min={0.01} max={1} onCommit={(value) => updateSegment((target) => { target.start.width = value; })} />
      <RationalField key={`${note.id}:${segment.id}:end-center`} label="终点中心" value={segment.end.center} min={0} max={1} onCommit={(value) => updateSegment((target) => { target.end.center = value; })} />
      <RationalField key={`${note.id}:${segment.id}:end-width`} label="终点宽度" value={segment.end.width} min={0.01} max={1} onCommit={(value) => updateSegment((target) => { target.end.width = value; })} />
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
      <NumberField label="时间 (ms)" value={microsecondsToMilliseconds(event.timeUs)} step={1} onCommit={(value) => update((target) => { target.timeUs = millisecondsToMicroseconds(value); })} />
      {event.type === "tempo" && <><NumberField label="BPM" value={event.bpmMicro / 1_000_000} step={0.001} min={1} onCommit={(value) => update((target) => { if (target.type === "tempo") target.bpmMicro = Math.round(value * 1_000_000); })} /><BeatCountField label="每小节拍数" value={formatBeatCount(rationalToNumber(event.beats))} onCommit={(beats) => update((target) => { if (target.type === "tempo") target.beats = beats; })} /></>}
      {event.type === "scroll-speed" && <PositiveNumberField label="流速倍率" value={event.multiplierMicro / 1_000_000} step={0.05} onCommit={(value) => update((target) => { if (target.type === "scroll-speed") target.multiplierMicro = Math.round(value * 1_000_000); })} />}
      {event.type === "lane-visibility" && <><NumberField label="轨道" value={event.lane} min={0} max={5} integer onCommit={(value) => update((target) => { if (target.type === "lane-visibility") target.lane = Math.round(value); })} /><label className="field-row"><span>显示</span><input type="checkbox" checked={event.enabled} onChange={(change) => update((target) => { if (target.type === "lane-visibility") target.enabled = change.target.checked; })} /></label><p className="control-event-note">写入原生 lane(...)；仅控制编辑器中的轨道视觉，不限制放键。</p></>}
    </>
  );
}

function BatchNumberField({
  label,
  value,
  step = 1,
  min,
  max,
  integer = false,
  placeholder = "多个值",
  invalidTitle = "无法应用批量修改",
  invalidMessage = "请输入有效的数值。",
  onApply,
}: {
  label: string;
  value?: number;
  step?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  placeholder?: string;
  invalidTitle?: string;
  invalidMessage?: string;
  onApply: (value: number) => boolean;
}) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const canonical = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(canonical);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDraft(canonical);
    setDirty(false);
  }, [canonical]);

  const reset = () => {
    setDraft(canonical);
    setDirty(false);
  };
  const apply = () => {
    if (!dirty) return;
    const raw = draft.trim();
    const parsed = Number(raw);
    const next = integer ? Math.round(parsed) : parsed;
    if (!raw || !Number.isFinite(parsed) || !Number.isFinite(next)
      || (min !== undefined && next < min)
      || (max !== undefined && next > max)) {
      reset();
      showAlert(invalidTitle, invalidMessage);
      return;
    }
    onApply(next);
    reset();
  };

  return (
    <div className="batch-field">
      <label className="field-row">
        <span>{label}</span>
        <input
          type="number"
          value={draft}
          step={step}
          min={min}
          max={max}
          placeholder={placeholder}
          onChange={(event) => {
            setDraft(event.target.value);
            setDirty(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              reset();
            }
          }}
        />
      </label>
      <button type="button" onClick={apply} disabled={!dirty}>应用</button>
    </div>
  );
}

function BatchRationalField({
  label,
  value,
  min,
  max,
  placeholder = "多个值",
  onApply,
}: {
  label: string;
  value?: Rational;
  min?: number;
  max?: number;
  placeholder?: string;
  onApply: (value: Rational) => boolean;
}) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const display = value === undefined ? undefined : formatRationalDisplay(value);
  const canonical = display?.text ?? "";
  const [draft, setDraft] = useState(canonical);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDraft(canonical);
    setDirty(false);
  }, [canonical, display?.exactText]);

  const reset = () => {
    setDraft(canonical);
    setDirty(false);
  };
  const apply = () => {
    if (!dirty) return;
    const raw = draft.trim();
    try {
      const parsed = parseRationalInput(raw);
      if (!rationalInRange(parsed, min, max)) {
        throw new Error("Rational value is outside the accepted range");
      }
      if (value === undefined || (raw !== canonical && !rationalEquals(parsed, value))) {
        onApply(parsed);
      }
      reset();
    } catch {
      reset();
      showAlert(
        "无法应用批量修改",
        "请输入有效范围内的整数、小数或分数，例如 0、0.5、3/8。",
      );
    }
  };

  return (
    <div className="batch-field">
      <label className="field-row">
        <span>{label}</span>
        <input
          type="text"
          inputMode="decimal"
          value={draft}
          placeholder={placeholder}
          spellCheck={false}
          title={display?.approximated ? `显示近似值；精确值为 ${display.exactText}` : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setDirty(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              reset();
            }
          }}
        />
      </label>
      <button type="button" onClick={apply} disabled={!dirty}>应用</button>
    </div>
  );
}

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

function MultiSelectionInspector({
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
        <div>按键 {selectedNotes.length}</div>
        <div>控制事件 {selectedEvents.length}</div>
      </div>
      <div className="subsection-heading">整体变换</div>
      <BatchNumberField
        label="时间偏移 (ms)"
        value={0}
        step={1}
        onApply={(value) => apply({ kind: "time-offset", deltaUs: millisecondsToMicroseconds(value) })}
      />
      {horizontalMode !== "none" && (
        <BatchNumberField
          label={horizontalMode === "ground" ? "轨道偏移" : "横向偏移"}
          value={0}
          step={horizontalMode === "ground" ? 1 : 0.01}
          integer={horizontalMode === "ground"}
          onApply={(value) => apply({ kind: "horizontal-offset", delta: value })}
        />
      )}
      {allGround && (
        <>
          <div className="subsection-heading">GROUND 公共属性</div>
          <BatchNumberField
            label="起始轨道"
            value={commonNumber(selectedNotes, (note) => (note.type === "tap" || note.type === "hold" ? note.laneStart : 0))}
            min={0}
            max={5}
            integer
            onApply={(value) => apply({ kind: "ground-shape", laneStart: value })}
          />
          <BatchNumberField
            label="跨度"
            value={commonNumber(selectedNotes, (note) => (note.type === "tap" || note.type === "hold" ? note.laneSpan : 0))}
            min={1}
            max={4}
            integer
            onApply={(value) => apply({ kind: "ground-shape", laneSpan: value })}
          />
        </>
      )}
      {allHold && (
        <>
          <div className="subsection-heading">HOLD 公共属性</div>
          <BatchNumberField
            label="持续时间 (ms)"
            value={commonNumber(holdNotes, (note) => microsecondsToMilliseconds(note.durationUs))}
            min={0.001}
            step={1}
            invalidTitle="无法设置持续时间"
            invalidMessage="持续时间必须是大于 0 的数字。"
            onApply={(value) => apply({ kind: "hold-duration", durationUs: millisecondsToMicroseconds(value) })}
          />
        </>
      )}
      {allFlick && (
        <>
          <div className="subsection-heading">FLICK 公共属性</div>
          <BatchRationalField
            label="宽度"
            value={commonRational(flickNotes, (note) => note.width)}
            min={0.01}
            max={1}
            onApply={(value) => apply({ kind: "flick-properties", width: value })}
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
      <p className="multi-selection-note">SkyArea 几何和控制事件参数暂不支持批量修改；符合条件的相邻 SkyArea 可在上方合并。</p>
    </div>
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

export function Inspector({ issues }: { issues: ValidationIssue[] }) {
  const bundle = useEditorStore((state) => state.bundle);
  const difficulty = useEditorStore((state) => state.activeDifficulty);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const execute = useEditorStore((state) => state.execute);
  const setSelection = useEditorStore((state) => state.setSelection);
  const mirrorSelected = useEditorStore((state) => state.mirrorSelected);
  const copySelected = useEditorStore((state) => state.copySelected);
  const cutSelected = useEditorStore((state) => state.cutSelected);
  const mergeSelectedSkyAreas = useEditorStore((state) => state.mergeSelectedSkyAreas);
  const deleteSelected = useEditorStore((state) => state.deleteSelected);
  const playing = useEditorStore((state) => state.playing);
  const noteEditGesture = useEditorStore((state) => state.noteEditGesture);
  const tool = useEditorStore((state) => state.tool);
  if (!bundle || !difficulty) return null;
  const chart = activeChart({ bundle, activeDifficulty: difficulty });
  if (!chart) return null;
  const selectedNotes = chart.notes.filter((note) => selectedIds.includes(note.id));
  const selectedEvents = chart.events.filter((event) => selectedIds.includes(event.id));
  const selectedNote = selectedIds.length === 1 ? selectedNotes[0] : undefined;
  const selectedEvent = selectedIds.length === 1 ? selectedEvents[0] : undefined;
  const multipleSelected = selectedIds.length > 1;
  const selectedSkyAreas = selectedNotes.filter((note): note is SkyAreaNote => isSkyAreaNote(note));
  const allSelectedSkyAreas = selectedIds.length > 1 && selectedSkyAreas.length === selectedIds.length;
  const timing = new TimingMap(chart);
  const canMerge = allSelectedSkyAreas && canMergeSkyAreas(selectedSkyAreas, timing);
  const canMirror = !playing && selectedNotes.length > 0 && selectedEvents.length === 0
    && selectedNotes.length === selectedIds.length;

  return (
    <aside className="inspector-panel">
      <div className="panel-kicker">INSPECTOR</div>
      {tool === "time-range" && <TimeRangeSelectionPanel />}
      {selectedIds.length > 0 && (
        <div className="selection-actions">
          <button type="button" onClick={copySelected} title="Ctrl+C">复制</button>
          <button type="button" onClick={cutSelected} disabled={playing} title="Ctrl+X">剪切</button>
          <button type="button" onClick={mirrorSelected} disabled={!canMirror} title="左右镜像 (M)">左右镜像</button>
          {allSelectedSkyAreas && (
            <button
              type="button"
              onClick={mergeSelectedSkyAreas}
              disabled={playing || Boolean(noteEditGesture) || !canMerge}
              title={canMerge ? "合并时间在当前 BPM 连接容差内且水平相接的 SkyArea" : "只能合并时间在当前 BPM 连接容差内且水平范围相交的 SkyArea"}
            >合并 SkyArea</button>
          )}
          <button type="button" onClick={deleteSelected}>删除</button>
        </div>
      )}
      {multipleSelected ? (
        <MultiSelectionInspector
          key={selectedIds.join("|")}
          selectedIds={selectedIds}
          selectedNotes={selectedNotes}
          selectedEvents={selectedEvents}
        />
      ) : selectedNote ? <NoteInspector key={selectedNote.id} note={selectedNote} chart={chart} /> : selectedEvent ? <EventInspector key={selectedEvent.id} event={selectedEvent} /> : (
        <>
          <div className="inspector-title"><strong>谱面设置</strong><span>{difficulty.toUpperCase()}</span></div>
          <TextField label="曲名" value={bundle.manifest.metadata.title} onCommit={(value) => execute("修改曲名", (draft) => { draft.manifest.metadata.title = value; })} />
          <TextField label="艺术家" value={bundle.manifest.metadata.artist} onCommit={(value) => execute("修改艺术家", (draft) => { draft.manifest.metadata.artist = value; })} />
          <TextField label="谱师" value={bundle.manifest.metadata.charter} onCommit={(value) => execute("修改谱师", (draft) => { draft.manifest.metadata.charter = value; })} />
          <TextField label="定数" value={chart.level} placeholder="可留空" onCommit={(value) => execute("修改定数", (draft) => { const target = draft.charts[difficulty]; if (target) target.level = value; })} />
          <NumberField label="基础 BPM" value={chart.baseTiming.bpmMicro / 1_000_000} step={0.001} min={1} onCommit={(value) => execute("修改基础 BPM", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.bpmMicro = Math.round(value * 1_000_000); })} />
          <BeatCountField label="每小节拍数" value={formatBeatCount(rationalToNumber(chart.baseTiming.beats))} onCommit={(beats) => execute("修改基础 beats", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.beats = beats; })} />
          <NumberField label="音频偏移 (ms)" value={microsecondsToMilliseconds(chart.baseTiming.offsetUs)} step={1} onCommit={(value) => execute("修改音频偏移", (draft) => { const target = draft.charts[difficulty]; if (target) target.baseTiming.offsetUs = millisecondsToMicroseconds(value); })} />
        </>
      )}
      <div className="subsection-heading validation-heading" tabIndex={-1}><span>校验</span><span className={`issue-count ${issues.some((item) => item.severity === "error") ? "has-error" : ""}`}>{issues.length}</span></div>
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
