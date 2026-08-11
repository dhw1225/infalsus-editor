export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand-block ${compact ? "brand-block-compact" : ""}`}>
      <img className="brand-mark" src="/app-icon.svg" alt="" />
      {!compact && <div><strong>CHART STUDIO</strong><small>UNOFFICIAL / LOCAL</small></div>}
    </div>
  );
}
