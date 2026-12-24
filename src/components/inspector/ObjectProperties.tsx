import {
  formatBeatCount,
  isSkyAreaNote,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  rationalToNumber,
  type ChartV1, type ControlEvent, type NoteV1,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Panel } from "../../ui/Panel";
import { BeatCountField, DurationFields, NumberField, RationalField } from "./Fields";
import { SkyAreaProperties } from "./SkyAreaProperties";

export function NoteProperties({ note, chart }: { note: NoteV1; chart: ChartV1 }) {
  const updateNote = useEditorStore((state) => state.updateNote);
  const update = (recipe: (target: NoteV1) => void) => updateNote(note.id, recipe);
  if (isSkyAreaNote(note)) return <SkyAreaProperties note={note} chart={chart} />;

  return (
    <>
      <Panel className="property-group" title="时间">
        <NumberField label="时间 (ms)" value={microsecondsToMilliseconds(note.timeUs)}
          onCommit={(value) => update((target) => {
            if (!isSkyAreaNote(target)) target.timeUs = millisecondsToMicroseconds(value);
          })} />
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
      </Panel>
      {note.type === "flick" ? (
        <Panel className="property-group" title="SKY 位置与方向">
          <RationalField label="中心" value={note.center} min={0} max={1} onCommit={(value) => update((target) => {
            if (target.type === "flick") target.center = value;
          })} />
          <RationalField label="宽度" value={note.width} min={0.01} max={1} onCommit={(value) => update((target) => {
            if (target.type === "flick") target.width = value;
          })} />
          <label className="field-row">
            <span>方向</span>
            <select value={note.direction} onChange={(event) => update((target) => {
              if (target.type === "flick") target.direction = event.target.value as "left" | "right";
            })}>
              <option value="left">向左</option>
              <option value="right">向右</option>
            </select>
          </label>
        </Panel>
      ) : (
        <Panel className="property-group" title="GROUND 轨道">
          <NumberField label="起始轨道" value={note.laneStart} min={0} max={5} integer onCommit={(value) => update((target) => {
            if (target.type === "tap" || target.type === "hold") target.laneStart = value;
          })} />
          <NumberField label="跨度" value={note.laneSpan} min={1} max={4} integer onCommit={(value) => update((target) => {
            if (target.type === "tap" || target.type === "hold") target.laneSpan = value;
          })} />
          <ol className="lane-readout" aria-label="占用轨道">
            {Array.from({ length: 6 }, (_, lane) => (
              <li key={lane} data-active={lane >= note.laneStart && lane < note.laneStart + note.laneSpan}>
                {lane}
              </li>
            ))}
          </ol>
        </Panel>
      )}
    </>
  );
}

export function EventProperties({ event }: { event: ControlEvent }) {
  const difficulty = useEditorStore((state) => state.activeDifficulty);
  const execute = useEditorStore((state) => state.execute);
  const update = (recipe: (target: ControlEvent) => void) => execute("修改控制事件", (draft) => {
    if (!difficulty) return;
    const target = draft.charts[difficulty]?.events.find((item) => item.id === event.id);
    if (target) recipe(target);
  });

  return (
    <>
      <Panel className="property-group" title="生效时间">
        <NumberField label="时间 (ms)" value={microsecondsToMilliseconds(event.timeUs)}
          onCommit={(value) => update((target) => { target.timeUs = millisecondsToMicroseconds(value); })} />
      </Panel>
      {event.type === "tempo" && (
        <Panel className="property-group" title="节奏变化">
          <NumberField label="BPM" value={event.bpmMicro / 1_000_000} step={0.001} min={1}
            onCommit={(value) => update((target) => {
              if (target.type === "tempo") target.bpmMicro = Math.round(value * 1_000_000);
            })} />
          <BeatCountField label="每小节拍数" value={formatBeatCount(rationalToNumber(event.beats))}
            onCommit={(beats) => update((target) => { if (target.type === "tempo") target.beats = beats; })} />
        </Panel>
      )}
      {event.type === "scroll-speed" && (
        <Panel className="property-group" title="Track 事件">
          <NumberField positive label="流速倍率" value={event.multiplierMicro / 1_000_000} step={0.05}
            invalidTitle="无法设置流速倍率" invalidMessage="流速倍率必须是大于 0 的数字。本次修改已被拒绝。"
            onCommit={(value) => update((target) => {
              if (target.type === "scroll-speed") target.multiplierMicro = Math.round(value * 1_000_000);
            })} />
          <p className="help-text">此倍率写入谱面。顶部的谱面流速只影响编辑器预览。</p>
        </Panel>
      )}
      {event.type === "lane-visibility" && (
        <Panel className="property-group" title="Lane 事件">
          <NumberField label="轨道" value={event.lane} min={0} max={5} integer
            onCommit={(value) => update((target) => { if (target.type === "lane-visibility") target.lane = value; })} />
          <label className="field-row">
            <span>显示</span>
            <input type="checkbox" checked={event.enabled} onChange={(change) => update((target) => {
              if (target.type === "lane-visibility") target.enabled = change.target.checked;
            })} />
          </label>
          <p className="help-text">写入原生 lane(...)；仅控制编辑器中的轨道视觉，不限制放键。</p>
        </Panel>
      )}
    </>
  );
}
