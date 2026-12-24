import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "./Button";
import { useFocusTrap } from "./focus";

interface DialogProps {
  open: boolean;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  busy?: boolean;
  alert?: boolean;
}

export function Dialog({ open, title, eyebrow, children, onClose, className = "", busy, alert }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useFocusTrap(dialogRef, open);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <dialog
      ref={dialogRef}
      className={`ui-dialog ${className}`}
      role={alert ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(event) => {
        if (!busy && !alert && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="dialog-body">
        <header className="ui-dialog-heading">
          <div>
            {eyebrow && <p className="panel-kicker">{eyebrow}</p>}
            <h2 id={titleId}>{title}</h2>
          </div>
          {!alert && <Button compact disabled={busy} variant="quiet" icon="close" aria-label="关闭" onClick={onClose} />}
        </header>
        {children}
      </div>
    </dialog>
  );
}
