import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, ShieldAlert } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { BLOCK_LABELS } from "@/constants/security";
import { formatLogTime, type RequestLogItem } from "../types";
import styles from "./BlockedTable.module.css";

interface BlockedTableProps {
  rows: RequestLogItem[];
  loading?: boolean;
}

function blockTone(code: number): BadgeTone {
  if (code === 2) return "warning";
  if (code === 5 || code === 6) return "info";
  return "danger";
}

function methodColor(method: string) {
  const upper = (method || "").toUpperCase();
  if (upper === "GET") return "teal" as const;
  if (upper === "POST") return "sky" as const;
  if (upper === "PUT" || upper === "PATCH") return "amber" as const;
  if (upper === "DELETE") return "rose" as const;
  return "violet" as const;
}

export function BlockedTable({ rows, loading = false }: BlockedTableProps) {
  const navigate = useNavigate();
  const [limit, setLimit] = useState<"5" | "10">("5");
  const visibleRows = rows.slice(0, limit === "5" ? 5 : 10);

  return (
    <section className={styles.wrap} aria-label="最近被拦截请求">
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <ShieldAlert size={16} aria-hidden="true" />
          <h2 className={styles.title}>最近被拦截请求</h2>
          <Badge tone="neutral" size="sm">
            {rows.length} 条
          </Badge>
        </div>

        <div className={styles.actions}>
          <SegmentedControl
            label="显示条数"
            value={limit}
            onValueChange={(value) => setLimit(value as "5" | "10")}
            options={[
              { value: "5", label: "显示 5 条" },
              { value: "10", label: "显示 10 条" },
            ]}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate("/security/logs")}
          >
            查看全部日志
            <ArrowRight size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {loading ? (
        <div style={{ padding: "var(--space-5)" }}>
          <Skeleton lines={5} label="正在加载拦截记录" />
        </div>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>时间</th>
                <th>IP</th>
                <th>归属地</th>
                <th>方法与路径</th>
                <th>原因</th>
                <th>状态码</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className={styles.emptyCell}>
                    当前时间范围内没有拦截记录
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => (
                  <tr key={row.id}>
                    <td className={styles.timeCell}>{formatLogTime(row.ts)}</td>
                    <td>
                      <span className={styles.ipCell}>
                        <span>{row.ip}</span>
                        <CopyButton
                          value={row.ip}
                          label={`复制 IP ${row.ip}`}
                          iconOnly
                          variant="plain"
                        />
                      </span>
                    </td>
                    <td className={styles.geoCell}>
                      {row.country || "-"}
                      {row.province ? ` · ${row.province}` : ""}
                    </td>
                    <td>
                      <div className={styles.pathCell}>
                        {row.method ? (
                          <Badge color={methodColor(row.method)} size="sm">
                            {row.method}
                          </Badge>
                        ) : null}
                        <span className={styles.pathText} title={`${row.host || ""}${row.path}`}>
                          {row.path || "/"}
                        </span>
                      </div>
                    </td>
                    <td>
                      <Badge tone={blockTone(row.blocked)} size="sm" dot>
                        {BLOCK_LABELS[row.blocked] ?? `策略 (${row.blocked})`}
                      </Badge>
                    </td>
                    <td
                      className={styles.statusCell}
                      data-tone={row.status >= 500 ? "danger" : row.status >= 400 ? "warning" : undefined}
                    >
                      {row.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {!loading && rows.length > 0 ? (
        <div className={styles.footer}>
          <span className={styles.footerMeta}>
            当前显示 {visibleRows.length} / {rows.length} 条最新拦截记录
          </span>
        </div>
      ) : null}
    </section>
  );
}
