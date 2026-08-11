import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";
import type { IconName } from "./Icon";

export function Popover({ label, icon, children, align = "end" }: {
  label: string;
  icon: IconName;
  children: ReactNode;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [open]);
  return (
    <div ref={rootRef} className="ui-popover-root">
      <Button icon={icon} variant="quiet" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{label}</Button>
      {open && <div className={`ui-popover ui-popover-${align}`} role="dialog" aria-label={label}>{children}</div>}
    </div>
  );
}
