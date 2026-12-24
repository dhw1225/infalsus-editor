import { useEffect, useRef, type PointerEvent } from "react";
import { clampPanelSize } from "./layout";
import { useWorkspace } from "./useWorkspace";

interface Drag {
  pointerId: number;
  origin: number;
  size: number;
  host: HTMLElement;
  handle: HTMLDivElement;
  previous: string;
}

// Live drag changes only the grid track. Persist once when the gesture finishes.
// Both panels grow towards the upper left of the window.
export function ResizeHandle({ panel }: { panel: "inspector" | "timeline" }) {
  const { layout, resizePanel } = useWorkspace();
  const { size, min, max } = layout[panel];
  const drag = useRef<Drag | undefined>(undefined);
  const vertical = panel === "inspector";
  const name = vertical ? "检查器宽度" : "时间轴高度";
  const control = vertical ? "inspectorWidth" : "timelineHeight";
  const property = vertical ? "--inspector-width" : "--timeline-height";
  const position = (event: PointerEvent) => vertical ? event.clientX : event.clientY;
  const clamp = (value: number) => clampPanelSize(value, min, max);
  const restore = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    current.host.style.setProperty(property, current.previous);
    delete current.host.dataset.resizing;
    if (current.handle.hasPointerCapture(current.pointerId)) current.handle.releasePointerCapture(current.pointerId);
  };
  useEffect(() => {
    window.addEventListener("blur", restore);
    window.addEventListener("resize", restore);
    return () => {
      window.removeEventListener("blur", restore);
      window.removeEventListener("resize", restore);
      restore();
    };
  }, [property]);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    const handle = event.currentTarget;
    const host = handle.closest<HTMLElement>(".app-shell");
    if (!host) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    host.dataset.resizing = panel;
    drag.current = {
      pointerId: event.pointerId, origin: position(event), size, host, handle,
      previous: host.style.getPropertyValue(property),
    };
  };
  const update = (event: PointerEvent<HTMLDivElement>, commit: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const next = clamp(current.size + current.origin - position(event));
    if (commit) {
      restore();
      if (next !== size) resizePanel(control, next);
    } else {
      current.host.style.setProperty(property, `${next}px`);
    }
  };

  return (
    <div
      className={`resize-handle resize-${panel}`}
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={name}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      aria-controls={vertical ? "workspace-inspector-panel" : "timeline-workspace"}
      data-tip={name}
      data-detail="拖动或按方向键调整，双击恢复默认尺寸"
      tabIndex={0}
      onDoubleClick={() => resizePanel(control)}
      onPointerDown={start}
      onPointerMove={(event) => update(event, false)}
      onPointerUp={(event) => update(event, true)}
      onPointerCancel={restore}
      onLostPointerCapture={restore}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          restore();
          return;
        }
        const step = event.shiftKey ? 32 : 8;
        const values: Record<string, number> = {
          [vertical ? "ArrowLeft" : "ArrowUp"]: size + step,
          [vertical ? "ArrowRight" : "ArrowDown"]: size - step,
          Home: min, End: max,
        };
        if (!(event.key in values) && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (!drag.current) resizePanel(control, event.key === "Enter" ? undefined : clamp(values[event.key]));
      }}
    />
  );
}
