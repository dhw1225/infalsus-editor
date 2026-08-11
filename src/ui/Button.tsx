import type { ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "./Icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  variant?: "default" | "primary" | "quiet" | "danger";
  compact?: boolean;
}

export function Button({ icon, variant = "default", compact, className = "", children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={`ui-button ui-button-${variant} ${compact ? "ui-button-compact" : ""} ${className}`}
      {...props}
    >
      {icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
    </button>
  );
}
