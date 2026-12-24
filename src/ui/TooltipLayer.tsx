import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Tip = { anchor: HTMLElement; label: string; shortcut?: string; detail?: string };

// One overlay for the entire editor. Fixed positioning keeps tips outside
// panel clipping regions, including the scrollable inspector and tool drawer.
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip>();
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    let target: HTMLElement | undefined;
    const clear = () => {
      if (!target) return;
      window.clearTimeout(timer);
      target = undefined;
      setTip(undefined);
    };
    const schedule = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLElement>("[data-tip]");
      if (anchor === target) return;
      clear();
      if (!anchor || anchor.closest("dialog") || !anchor.dataset.tip) return;
      if (event instanceof PointerEvent && (event.buttons || event.pointerType === "touch")) return;
      if (event.type === "focusin" && !anchor.matches(":focus-visible")) return;
      target = anchor;
      timer = window.setTimeout(() => {
        const { tip: label, shortcut, detail } = anchor.dataset;
        if (anchor.isConnected && anchor.getClientRects().length && label) setTip({ anchor, label, shortcut, detail });
      }, event.type === "focusin" ? 350 : 550);
    };
    const exit = (event: PointerEvent) => {
      if (target && (!(event.relatedTarget instanceof Node) || !target.contains(event.relatedTarget))) clear();
    };
    document.addEventListener("pointerover", schedule);
    document.addEventListener("pointerout", exit);
    document.addEventListener("focusin", schedule);
    const cancel = ["pointerdown", "keydown", "scroll", "blur", "resize"] as const;
    for (const name of cancel) window.addEventListener(name, clear, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", schedule);
      document.removeEventListener("pointerout", exit);
      document.removeEventListener("focusin", schedule);
      for (const name of cancel) window.removeEventListener(name, clear, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !layer.current) return;
    const bounds = tip.anchor.getBoundingClientRect();
    const { width, height } = layer.current.getBoundingClientRect();
    const beside = !!tip.anchor.closest(".tool-palette");
    const x = beside ? bounds.right + 10 : bounds.left + (bounds.width - width) / 2;
    const y = beside ? bounds.top + (bounds.height - height) / 2
      : bounds.bottom + height + 16 < innerHeight ? bounds.bottom + 8 : bounds.top - height - 8;
    layer.current.style.left = `${Math.round(Math.max(8, Math.min(x, innerWidth - width - 8)))}px`;
    layer.current.style.top = `${Math.round(Math.max(8, Math.min(y, innerHeight - height - 8)))}px`;
  }, [tip]);

  if (!tip) return null;
  return (
    <div className="ui-tooltip" ref={layer} role="tooltip">
      <div className="ui-tooltip-top">{tip.label}{tip.shortcut && <kbd>{tip.shortcut}</kbd>}</div>
      {tip.detail && <span className="ui-tooltip-detail">{tip.detail}</span>}
    </div>
  );
}
