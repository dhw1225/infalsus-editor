import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";
import type { IconName } from "./Icon";

interface PopoverProps {
  label: string;
  icon?: IconName;
  trigger?: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: "start" | "end";
  className?: string;
}

export function Popover({ label, icon, trigger, children, align = "end", className = "" }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    panelRef.current?.querySelector<HTMLElement>("button:enabled, input:enabled, select:enabled")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={`ui-popover-root ${className}`}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          close();
        }
      }}
    >
      <Button
        ref={triggerRef}
        icon={icon}
        variant="quiet"
        className="ui-popover-trigger"
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-label={label}
        tip={trigger === null && !open ? label : undefined}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {trigger === undefined ? label : trigger}
      </Button>
      {open && (
        <div ref={panelRef} id={id} className={`ui-popover ui-popover-${align}`} role="dialog" aria-label={label}>
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}
