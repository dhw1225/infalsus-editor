import { useShallow } from "zustand/react/shallow";
import { canMergeSkyAreas, isSkyAreaNote, TimingMap, type ChartV1, type ControlEvent, type NoteV1, type Tool } from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";

function objectTool(item: NoteV1 | ControlEvent): Tool {
  if (isSkyAreaNote(item)) return "sky-area";
  switch (item.type) {
    case "flick": return item.direction === "left" ? "flick-left" : "flick-right";
    case "scroll-speed": return "scroll";
    case "lane-visibility": return "lane";
    default: return item.type;
  }
}

export function SelectionActions({ chart, notes, events, count }: {
  chart: ChartV1; notes: NoteV1[]; events: ControlEvent[]; count: number;
}) {
  const state = useEditorStore(useShallow((s) => ({
    playing: s.playing, editing: Boolean(s.noteEditGesture),
    setSelection: s.setSelection, copy: s.copySelected, cut: s.cutSelected,
    mirror: s.mirrorSelected, remove: s.deleteSelected, merge: s.mergeSelectedSkyAreas,
  })));
  const item = count === 1 ? notes.at(0) ?? events.at(0) : undefined;
  const tool = item ? objectTool(item) : "select";
  const label = !item ? "多选" : isSkyAreaNote(item) ? "SKYAREA"
    : item.type === "lane-visibility" ? "轨道显示" : item.type === "scroll-speed" ? "TRACK" : item.type.toUpperCase();
  const skyAreas = notes.filter(isSkyAreaNote);
  const allAreas = count > 1 && skyAreas.length === count;
  const canMerge = allAreas && canMergeSkyAreas(skyAreas, new TimingMap(chart));
  const canMirror = !state.playing && notes.length === count && events.length === 0;

  return (
    <>
      <div className="inspector-title selection-title">
        <Button compact icon="left" variant="quiet" aria-label="返回谱面设置" tip="取消选择并返回谱面设置"
          onClick={() => state.setSelection([])} />
        <strong className={`note-chip ${events.length ? "event" : item?.type ?? "multiple"}`} data-tool={tool}>
          <Icon name={tool} />{label}
        </strong>
        <div className="selection-actions" role="group" aria-label="对象操作">
          <Button compact variant="quiet" aria-label="复制" icon="copy" tip="复制" shortcut="Ctrl+C" onClick={state.copy} />
          <Button compact variant="quiet" aria-label="剪切" icon="cut" tip="剪切" shortcut="Ctrl+X"
            disabled={state.playing} onClick={state.cut} />
          <Button compact variant="quiet" aria-label="左右镜像" icon="mirror" tip="左右镜像" shortcut="M"
            disabled={!canMirror} onClick={state.mirror} />
          <Button compact variant="quiet" aria-label="删除" icon="remove" tip="删除所选对象" shortcut="Del"
            onClick={state.remove} />
        </div>
      </div>
      {allAreas && (
        <Button className="merge-areas" icon="sky-area" onClick={state.merge}
          disabled={state.playing || state.editing || !canMerge}
          tip={canMerge ? "合并相邻的 SkyArea" : "需在当前 BPM 连接容差内相邻，且水平范围相交"}>
          合并 SkyArea
        </Button>
      )}
    </>
  );
}
