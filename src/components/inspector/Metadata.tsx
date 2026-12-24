import {
  formatBeatCount, microsecondsToMilliseconds, millisecondsToMicroseconds, rationalToNumber,
  type ChartV1, type ProjectMetadata,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Panel } from "../../ui/Panel";
import { BeatCountField, NumberField, TextField } from "./Fields";

const credits = [
  ["title", "曲名"], ["artist", "艺术家"], ["charter", "谱师"], ["illustrator", "画师"],
] as const;

export function Metadata({ chart, metadata }: { chart: ChartV1; metadata: ProjectMetadata }) {
  const execute = useEditorStore((state) => state.execute);
  const updateChart = (label: string, recipe: (chart: ChartV1) => void) => execute(label, (draft) => {
    const target = draft.charts[chart.difficulty];
    if (target) recipe(target);
  });
  return (
    <>
      <Panel className="property-group" title="工程信息">
        {credits.map(([key, label]) => (
          <TextField key={key} label={label} value={metadata[key]}
            onCommit={(value) => execute(`修改${label}`, (draft) => { draft.manifest.metadata[key] = value; })} />
        ))}
      </Panel>
      <Panel className="property-group chart-settings" data-difficulty={chart.difficulty}>
        <div className="inspector-title">
          <h2>谱面设置</h2>
          <span className="difficulty-caption">{chart.difficulty.toUpperCase()}</span>
        </div>
        <TextField label="定数" value={chart.level} placeholder="可留空"
          onCommit={(value) => updateChart("修改定数", (target) => { target.level = value; })} />
        <NumberField label="基础 BPM" value={chart.baseTiming.bpmMicro / 1_000_000} step={0.001} min={1}
          onCommit={(value) => updateChart("修改基础 BPM", (target) => {
            target.baseTiming.bpmMicro = Math.round(value * 1_000_000);
          })} />
        <BeatCountField label="每小节拍数" value={formatBeatCount(rationalToNumber(chart.baseTiming.beats))}
          onCommit={(beats) => updateChart("修改基础拍数", (target) => { target.baseTiming.beats = beats; })} />
        <NumberField label="音频偏移 (ms)" value={microsecondsToMilliseconds(chart.baseTiming.offsetUs)}
          onCommit={(value) => updateChart("修改音频偏移", (target) => {
            target.baseTiming.offsetUs = millisecondsToMicroseconds(value);
          })} />
      </Panel>
    </>
  );
}
