import type { CSSProperties } from "react";
import { Filter } from "lucide-react";
import { formatCount, type RankingItem } from "../types";
import styles from "./RankList.module.css";

interface RankListProps {
  items: RankingItem[];
  loading?: boolean;
  maxRows?: number;
  emptyText?: string;
  barColor?: string;
  /** Optional callback to filter the dashboard by the row's host value. */
  onFilterHost?: (host: string) => void;
}

export function RankList({
  items,
  loading = false,
  maxRows = 5,
  emptyText = "暂无排行数据",
  barColor = "var(--accent)",
  onFilterHost,
}: RankListProps) {
  if (loading) {
    return (
      <div className={styles.list} aria-busy="true">
        {Array.from({ length: Math.min(maxRows, 5) }).map((_, index) => (
          <div key={index} className={styles.skeletonRow} />
        ))}
      </div>
    );
  }

  const visible = items.slice(0, maxRows);
  if (visible.length === 0) {
    return <p className={styles.empty}>{emptyText}</p>;
  }

  const maxCount = visible.reduce((max, item) => Math.max(max, item.count), 1);

  return (
    <ol className={styles.list}>
      {visible.map((item, index) => {
        const ratio = Math.min(100, Math.max(2, (item.count / maxCount) * 100));
        return (
          <li key={`${item.key}-${index}`} className={styles.row}>
            <div className={styles.top}>
              <span className={styles.rank}>{index + 1}</span>
              <span className={styles.key} title={item.key}>
                {item.key || "-"}
              </span>
              {onFilterHost && item.key && item.key !== "-" ? (
                <button
                  type="button"
                  className={styles.filterBtn}
                  onClick={() => onFilterHost(item.key)}
                  title={`按 ${item.key} 筛选`}
                >
                  <Filter size={11} aria-hidden="true" />
                  筛选
                </button>
              ) : null}
              <span className={styles.stats}>
                <span className={styles.count}>{formatCount(item.count)}</span>
                <span className={styles.percent}>{item.percent.toFixed(1)}%</span>
              </span>
            </div>
            <div className={styles.barTrack} aria-hidden="true">
              <div
                className={styles.barFill}
                style={{ width: `${ratio}%`, "--bar-color": barColor } as CSSProperties}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
