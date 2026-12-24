export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`brand-block ${compact ? "brand-block-compact" : ""}`}>
      <img className="brand-mark" src="/app-icon.svg" alt="" />
      {!compact && <strong>In Falsus <span>Chart Studio</span></strong>}
    </span>
  );
}
