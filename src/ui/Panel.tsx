import type { HTMLAttributes, ReactNode } from "react";

export function Panel({ title, eyebrow, children, className = "", ...props }: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  children: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  return (
    <section className={`ui-panel ${className}`} {...props}>
      {eyebrow && <p className="panel-kicker">{eyebrow}</p>}
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}
