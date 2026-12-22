import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Pause, Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { motionTokensV2 } from "@/components/arc/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Select } from "@/components/arc/select/select";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { getDomains } from "@/services/DomainNameService";
import { getServers } from "@/services/ServerService";
import pageStyles from "@/styles/page.module.css";
import { DashboardControlContext } from "./context";
import { useDashboardStore } from "./store";
import { formatClockTime, RANGE_OPTIONS, type StatRange } from "./types";
import styles from "./dashboard.module.css";

const TrafficTab = lazy(() => import("./features/traffic"));
const SecurityTab = lazy(() => import("./features/security"));

const ALL_HOSTS = "__all__";

function TabSkeleton() {
  return (
    <div className={styles.skeletonStack}>
      <div className={pageStyles.surfaceCard}>
        <Skeleton lines={3} label="正在加载统计概览" />
      </div>
      <div className={styles.skeletonGrid}>
        <div className={pageStyles.surfaceCard}>
          <Skeleton lines={5} label="正在加载图表" />
        </div>
        <div className={pageStyles.surfaceCard}>
          <Skeleton lines={5} label="正在加载排行" />
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const reduced = !!useReducedMotion();
  const { range, host, setRange, setHost } = useDashboardStore();
  const [tab, setTab] = useState<"traffic" | "security">("traffic");
  const [domains, setDomains] = useState<string[]>([]);
  const [paused, setPaused] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = (await getServers()) as { data?: Array<{ id?: string }> };
        const servers = Array.isArray(res?.data) ? res.data : [];
        const results = await Promise.all(
          servers
            .filter((s) => typeof s.id === "string" && s.id)
            .map(async (s) => {
              const domainRes = (await getDomains(s.id as string)) as {
                data?: Array<{ domains?: string[] }>;
              };
              const items = Array.isArray(domainRes?.data) ? domainRes.data : [];
              return items.flatMap((d) => (Array.isArray(d.domains) ? d.domains : []));
            })
        );
        if (!live) return;
        const unique = Array.from(
          new Set(results.flat().filter((d): d is string => Boolean(d) && d !== "*"))
        ).sort();
        setDomains(unique);
      } catch (error) {
        console.error(error);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const reportUpdated = useCallback((at?: Date) => {
    setLastUpdated(at ?? new Date());
  }, []);

  const handleManualRefresh = useCallback(() => {
    setRefreshNonce((prev) => prev + 1);
  }, []);

  const controlValue = useMemo(
    () => ({ paused, refreshNonce, reportUpdated }),
    [paused, refreshNonce, reportUpdated]
  );

  const domainOptions = useMemo(() => {
    const list = [
      { value: ALL_HOSTS, label: "全部应用" },
      ...domains.map((domain) => ({ value: domain, label: domain })),
    ];
    if (host && !domains.includes(host)) {
      list.splice(1, 0, { value: host, label: host });
    }
    return list;
  }, [domains, host]);

  const rangeOptions = useMemo(
    () => RANGE_OPTIONS.map((item) => ({ value: item.value, label: item.label })),
    []
  );

  return (
    <DashboardControlContext.Provider value={controlValue}>
      <div className={pageStyles.page}>
        <header className={styles.header}>
          <div className={styles.leftStack}>
            <div className={styles.titleLine}>
              <h1 className={pageStyles.title}>仪表盘</h1>
              <span className={styles.liveMeta}>
                <StatusDot
                  status={paused ? "away" : "online"}
                  label={paused ? "已暂停" : "实时轮询中"}
                  size="sm"
                  pulse={!paused}
                />
                <span>更新于 {formatClockTime(lastUpdated)}</span>
              </span>
            </div>

            <SegmentedControl
              label="仪表盘视图"
              value={tab}
              onValueChange={(value) => setTab(value as "traffic" | "security")}
              options={[
                { value: "traffic", label: "流量分析" },
                { value: "security", label: "安全态势" },
              ]}
            />
          </div>

          <div className={styles.controls}>
            <div className={styles.domainSelectWrap}>
              <Select
                label="域名筛选"
                value={host ?? ALL_HOSTS}
                onValueChange={(value) => setHost(value === ALL_HOSTS ? undefined : value)}
                options={domainOptions}
                placeholder="全部应用"
              />
            </div>

            <div className={styles.controlBlock}>
              <span className={styles.controlLabel}>时间范围</span>
              <SegmentedControl
                label="时间范围"
                value={range}
                onValueChange={(value) => setRange(value as StatRange)}
                options={rangeOptions}
              />
            </div>

            <div className={styles.actionRow}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPaused((prev) => !prev)}
                aria-pressed={paused}
              >
                {paused ? (
                  <>
                    <Play size={14} aria-hidden="true" />
                    恢复
                  </>
                ) : (
                  <>
                    <Pause size={14} aria-hidden="true" />
                    暂停
                  </>
                )}
              </Button>
              <Button variant="secondary" size="sm" onClick={handleManualRefresh}>
                <RefreshCw size={14} aria-hidden="true" />
                刷新
              </Button>
            </div>
          </div>
        </header>

        <motion.div
          key={tab}
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            reduced ? { duration: 0 } : { duration: motionTokensV2.duration.fast }
          }
        >
          <Suspense fallback={<TabSkeleton />}>
            {tab === "traffic" ? <TrafficTab /> : <SecurityTab />}
          </Suspense>
        </motion.div>
      </div>
    </DashboardControlContext.Provider>
  );
}
