import type { ComponentPropsWithRef } from "react";
import { Icon, type IconName } from "./Icon";

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  icon?: IconName;
  variant?: "default" | "primary" | "quiet" | "danger";
  compact?: boolean;
  tip?: string;
  shortcut?: string;
}

export function Button({ icon, variant = "default", compact, tip, shortcut, className = "", children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      data-tip={tip}
      data-shortcut={shortcut}
      className={`ui-button ui-button-${variant} ${compact ? "ui-button-compact" : ""} ${className}`}
      {...props}
    >
      {icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
    </button>
  );
}
