import type { Tool } from "../core";
import { zhCN } from "../i18n/zh-CN";
import { useEditorStore } from "../store/editorStore";

const TOOLS: Array<{ tool: Tool; glyph: string; shortcut: string }> = [
  { tool: "select", glyph: "⌁", shortcut: "V" },
  { tool: "time-range", glyph: "⇥", shortcut: "R" },
  { tool: "tap", glyph: "◆", shortcut: "1" },
  { tool: "hold", glyph: "▮", shortcut: "2" },
  { tool: "flick-left", glyph: "←", shortcut: "3" },
  { tool: "flick-right", glyph: "→", shortcut: "4" },
  { tool: "sky-area", glyph: "〰", shortcut: "5" },
  { tool: "tempo", glyph: "♩", shortcut: "6" },
  { tool: "scroll", glyph: "⇅", shortcut: "7" },
  { tool: "lane", glyph: "⊘", shortcut: "8" },
];

export function ToolPalette() {
  const tool = useEditorStore((state) => state.tool);
  const setTool = useEditorStore((state) => state.setTool);
  return (
    <aside className="tool-palette" aria-label="制谱工具">
      <div className="panel-kicker">TOOLS</div>
      {TOOLS.map((item) => (
        <button
          className={`tool-button ${tool === item.tool ? "active" : ""}`}
          key={item.tool}
          onClick={() => setTool(item.tool)}
          title={`${zhCN.tools[item.tool]} (${item.shortcut})`}
          type="button"
        >
          <span className="tool-glyph">{item.glyph}</span>
          <span>{zhCN.tools[item.tool]}</span>
          <kbd>{item.shortcut}</kbd>
        </button>
      ))}
    </aside>
  );
}
