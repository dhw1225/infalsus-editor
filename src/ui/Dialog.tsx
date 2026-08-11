import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "./Button";

export function Dialog({ open, title, eyebrow, children, onClose, className = "" }: {
  open: boolean;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);
  if (!open) return null;
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section ref={dialogRef} className={`project-dialog ui-dialog ${className}`} role="dialog" aria-modal="true" aria-labelledby="ui-dialog-title" tabIndex={-1}>
        <div className="ui-dialog-heading">
          <div>
            {eyebrow && <p className="panel-kicker">{eyebrow}</p>}
            <h2 id="ui-dialog-title">{title}</h2>
          </div>
          <Button compact variant="quiet" icon="close" aria-label="关闭" onClick={onClose} />
        </div>
        {children}
      </section>
    </div>
  );
}
