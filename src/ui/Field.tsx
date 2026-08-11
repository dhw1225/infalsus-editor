import type { HTMLAttributes, ReactNode } from "react";

export function Field({ label, hint, children, className = "", ...props }: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
} & HTMLAttributes<HTMLLabelElement>) {
  return (
    <label className={`ui-field ${className}`} {...props}>
      <span className="ui-field-label">{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
