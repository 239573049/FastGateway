import { ChevronDown } from "lucide-react";
import styles from "./KpiTile.module.css";

export type KpiTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface KpiTileProps {
  label: string;
  value: string;
  sub?: string;
  tone?: KpiTone;
  selected?: boolean;
  loading?: boolean;
  onClick?: () => void;
}

export function KpiTile({
  label,
  value,
  sub,
  tone = "neutral",
  selected = false,
  loading = false,
  onClick,
}: KpiTileProps) {
  return (
    <button
      type="button"
      className={styles.tile}
      data-selected={selected ? "true" : undefined}
      aria-pressed={selected}
      onClick={onClick}
    >
      <div className={styles.top}>
        <span className={styles.labelWrap}>
          <span className={styles.dot} data-tone={tone} aria-hidden="true" />
          <span className={styles.label}>{label}</span>
        </span>
        <ChevronDown className={styles.chevron} size={14} aria-hidden="true" />
      </div>

      <div className={styles.valueRow}>
        {loading ? (
          <span className={styles.skeletonValue} aria-hidden="true" />
        ) : (
          <span className={styles.value} data-tone={tone}>
            {value}
          </span>
        )}
      </div>

      {sub ? <p className={styles.sub} title={sub}>{sub}</p> : null}
    </button>
  );
}
