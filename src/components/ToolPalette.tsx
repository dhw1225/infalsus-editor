import type { Tool } from "../core";
import { zhCN } from "../i18n/zh-CN";
import { useEditorStore } from "../store/editorStore";
import { Icon, type IconName } from "../ui/Icon";

const TOOLS: Array<{ tool: Tool; icon: IconName; shortcut: string }> = [
  { tool: "select", icon: "select", shortcut: "V" },
  { tool: "time-range", icon: "time-range", shortcut: "R" },
  { tool: "tap", icon: "tap", shortcut: "1" },
  { tool: "hold", icon: "hold", shortcut: "2" },
  { tool: "flick-left", icon: "flick-left", shortcut: "3" },
  { tool: "flick-right", icon: "flick-right", shortcut: "4" },
  { tool: "sky-area", icon: "sky-area", shortcut: "5" },
  { tool: "tempo", icon: "tempo", shortcut: "6" },
  { tool: "scroll", icon: "scroll", shortcut: "7" },
  { tool: "lane", icon: "lane", shortcut: "8" },
];

export function ToolPalette() {
  const tool = useEditorStore((state) => state.tool);
  const setTool = useEditorStore((state) => state.setTool);
  return (
    <aside className="tool-palette" aria-label="制谱工具" role="toolbar" aria-orientation="vertical">
      <div className="panel-kicker">TOOLS</div>
      {TOOLS.map((item) => (
        <button
          className={`tool-button ${tool === item.tool ? "active" : ""}`}
          key={item.tool}
          aria-label={`${zhCN.tools[item.tool]}（${item.shortcut}）`}
          aria-pressed={tool === item.tool}
          onClick={() => setTool(item.tool)}
          title={`${zhCN.tools[item.tool]} (${item.shortcut})`}
          type="button"
        >
          <span className="tool-glyph"><Icon name={item.icon} /></span>
          <span>{zhCN.tools[item.tool]}</span>
          <kbd>{item.shortcut}</kbd>
        </button>
      ))}
    </aside>
  );
}
