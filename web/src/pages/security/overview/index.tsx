import { Suspense, lazy, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Badge } from "@/components/arc/badge/badge";
import { getJevThreatStatus, getRiskTags } from "@/services/RiskService";
import type { JevThreatRunStatus } from "@/types";
import pageStyles from "@/styles/page.module.css";
import styles from "../security.module.css";
import { SecurityFilterBar } from "../shared/FilterBar";

const SecurityBoard = lazy(() => import("@/pages/dashboard/features/security"));

function BoardSkeleton() {
  return (
    <div className={pageStyles.section}>
      <div className={pageStyles.surfaceCard}>
        <Skeleton label="正在加载安全指标" lines={3} />
      </div>
      <div className={pageStyles.formRow2}>
        <div className={pageStyles.surfaceCard}>
          <Skeleton label="正在加载趋势图" lines={5} />
        </div>
        <div className={pageStyles.surfaceCard}>
          <Skeleton label="正在加载分布图" lines={5} />
        </div>
      </div>
    </div>
  );
}

function describeJevStatus(status: JevThreatRunStatus | null, failed: boolean) {
  if (failed) return { dot: "offline" as const, label: "状态暂不可用" };
  if (!status) return { dot: "offline" as const, label: "暂无扫描记录" };
  if (status.status === "queued" || status.status === "running") {
    return { dot: "online" as const, label: "扫描运行中" };
  }
  if (status.status === "failed") {
    return { dot: "degraded" as const, label: "上次扫描失败" };
  }
  if (status.shadow) {
    return {
      dot: "away" as const,
      label: `观察模式：评估 ${status.evaluatedIps}，命中 ${status.highRiskIps}`,
    };
  }
  return {
    dot: "online" as const,
    label: `已评估 ${status.evaluatedIps}，封禁 ${status.blockedIps}`,
  };
}

export default function SecurityOverviewPage() {
  const [activeTagCount, setActiveTagCount] = useState<number | null>(null);
  const [tagError, setTagError] = useState(false);
  const [jevStatus, setJevStatus] = useState<JevThreatRunStatus | null>(null);
  const [jevError, setJevError] = useState(false);

  useEffect(() => {
    let live = true;
    getRiskTags()
      .then((res) => {
        if (!live) return;
        if (res?.success === false) {
          setTagError(true);
          setActiveTagCount(null);
          return;
        }
        setActiveTagCount(Array.isArray(res?.data) ? res.data.length : 0);
        setTagError(false);
      })
      .catch(() => {
        if (!live) return;
        setTagError(true);
        setActiveTagCount(null);
      });

    getJevThreatStatus()
      .then((res) => {
        if (!live) return;
        if (res?.success === false) {
          setJevError(true);
          setJevStatus(null);
          return;
        }
        setJevStatus(res?.data ?? null);
        setJevError(false);
      })
      .catch(() => {
        if (!live) return;
        setJevError(true);
      });

    return () => {
      live = false;
    };
  }, []);

  const jevSummary = describeJevStatus(jevStatus, jevError);

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>安全总览</h1>
          <p className={pageStyles.subtitle}>
            整体防护姿态一屏掌握：拦截量、拦截原因、异常 IP 与最近拦截记录。
          </p>
        </div>
        <SecurityFilterBar />
      </header>

      <section className={styles.summaryStrip} aria-label="安全态势摘要">
        <div className={styles.summaryItem}>
          <span>活跃风控标签</span>
          {tagError ? (
            <Badge tone="neutral" size="sm">暂不可用</Badge>
          ) : activeTagCount === null ? (
            <Badge tone="neutral" size="sm">加载中</Badge>
          ) : (
            <Badge tone={activeTagCount > 0 ? "danger" : "success"} size="sm">
              {activeTagCount}
            </Badge>
          )}
        </div>
        <span className={styles.summaryDivider} aria-hidden="true" />
        <div className={styles.summaryItem}>
          <span>Jev 威胁扫描</span>
          <StatusDot
            status={jevSummary.dot}
            size="sm"
            label={jevSummary.label}
            pulse={jevStatus?.status === "running" || jevStatus?.status === "queued"}
          />
        </div>
        <Link className={styles.summaryLink} to="/security/risk">
          查看登录风控
        </Link>
      </section>

      <Suspense fallback={<BoardSkeleton />}>
        <SecurityBoard />
      </Suspense>
    </div>
  );
}
