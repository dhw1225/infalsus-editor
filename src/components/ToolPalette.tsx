import type { Tool } from "../core";
import { zhCN } from "../i18n/zh-CN";
import { useEditorStore } from "../store/editorStore";
import { Icon } from "../ui/Icon";

interface ToolGroup {
  label: string;
  items: { tool: Tool; shortcut: string; detail: string }[];
}

export const TOOL_GROUPS: ToolGroup[] = [
  { label: "选择工具", items: [
    { tool: "select", shortcut: "V", detail: "点击选择，拖动空白处框选。按住 Ctrl 可增选。" },
    { tool: "time-range", shortcut: "R", detail: "依次点击起点与终点，选中该时间范围内的音符和事件。" },
  ] },
  { label: "GROUND", items: [
    { tool: "tap", shortcut: "1", detail: "在地面轨道放置单击音符，选中后拖动侧边调整跨度。" },
    { tool: "hold", shortcut: "2", detail: "在地面轨道放置长按音符，拖动尾部菱形调整持续时间。" },
  ] },
  { label: "SKY", items: [
    { tool: "flick-left", shortcut: "3", detail: "在 SKY 放置向左滑动音符。右键可重叠放置。" },
    { tool: "flick-right", shortcut: "4", detail: "在 SKY 放置向右滑动音符。右键可重叠放置。" },
    { tool: "sky-area", shortcut: "5", detail: "放置 SKY 区域。单击选择分段，双击选择整条链。" },
  ] },
  { label: "控制事件", items: [
    { tool: "tempo", shortcut: "6", detail: "在当前拍线位置添加 BPM 与拍号变化。" },
    { tool: "scroll", shortcut: "7", detail: "写入 Track 流速倍率事件，不改变音频播放倍率。" },
    { tool: "lane", shortcut: "8", detail: "切换目标轨道的显示状态，隐藏后仍可放置音符。" },
  ] },
];

export function ToolPalette({ onChoose }: { onChoose?: () => void }) {
  const tool = useEditorStore((state) => state.tool);
  const setTool = useEditorStore((state) => state.setTool);
  return (
    <aside className="tool-palette" aria-label="制谱工具" role="toolbar" aria-orientation="vertical">
      {TOOL_GROUPS.map((group) => (
        <div className="tool-group" role="group" aria-label={group.label} key={group.label}>
          {group.items.map((item) => (
            <button
              className={`tool-button ${item.tool === tool ? "active" : ""}`}
              data-tool={item.tool}
              key={item.tool}
              aria-label={`${zhCN.tools[item.tool]}（${item.shortcut}）`}
              aria-pressed={item.tool === tool}
              aria-keyshortcuts={item.shortcut}
              aria-description={item.detail}
              data-tip={zhCN.tools[item.tool]}
              data-shortcut={item.shortcut}
              data-detail={item.detail}
              onClick={() => { setTool(item.tool); onChoose?.(); }}
              type="button"
            >
              <Icon name={item.tool} />
              <span>{zhCN.tools[item.tool]}</span>
              <kbd>{item.shortcut}</kbd>
            </button>
          ))}
        </div>
      ))}
    </aside>
  );
}
