import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ShieldAlert, ShieldX } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { DonutChart, type DonutChartDatum } from "@/components/arc/donut-chart/donut-chart";
import { LineChart, type LineChartDatum, type LineChartSeries } from "@/components/arc/line-chart/line-chart";
import { motionTokensV2 } from "@/components/arc/motion-tokens";
import {
  getStatisticsOverview,
  getStatisticsRequests,
  getStatisticsTimeseries,
} from "@/services/StatisticsService";
import { useDashboardControl } from "../../context";
import { usePolling } from "../../hooks/usePolling";
import { useDashboardStore } from "../../store";
import {
  formatCount,
  formatPercent2,
  formatSeriesFullTime,
  formatSeriesTime,
  type RequestLogItem,
  type StatisticsOverview,
  type TimeseriesPoint,
} from "../../types";
import { BlockedTable } from "../../shared/BlockedTable";
import { KpiTile } from "../../shared/KpiTile";
import { MetricDetail, type MetricId } from "../../shared/MetricDetail";
import { StatusBanner } from "../../shared/StatusBanner";
import styles from "./security.module.css";

const SECURITY_METRICS: MetricId[] = [
  "blocked",
  "blockRate",
  "blocked403",
  "blocked429",
  "attackIps",
];

function axisStep(len: number) {
  if (len <= 7) return 1;
  return Math.ceil(len / 7);
}

export default function SecurityTab() {
  const reduced = !!useReducedMotion();
  const { range, host } = useDashboardStore();
  const { paused, refreshNonce, reportUpdated } = useDashboardControl();

  const [overview, setOverview] = useState<StatisticsOverview | null>(null);
  const [series, setSeries] = useState<TimeseriesPoint[]>([]);
  const [blockedRequests, setBlockedRequests] = useState<RequestLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMetric, setSelectedMetric] = useState<MetricId | null>(null);

  usePolling(
    async (signal) => {
      const [overviewRes, seriesRes, blockedRes] = await Promise.all([
        getStatisticsOverview(range, host, { signal }),
        getStatisticsTimeseries(range, host, { signal }),
        getStatisticsRequests(range, { host, blocked: true, page: 1, pageSize: 10 }, { signal }),
      ]);
      if (signal.aborted) return;
      const overviewData = (overviewRes as { data?: StatisticsOverview })?.data;
      const seriesData = (seriesRes as { data?: TimeseriesPoint[] })?.data;
      const blockedData = (blockedRes as { data?: { items?: RequestLogItem[] } })?.data;
      if (overviewData) setOverview(overviewData);
      if (Array.isArray(seriesData)) setSeries(seriesData);
      if (Array.isArray(blockedData?.items)) setBlockedRequests(blockedData.items);
      setLoading(false);
      reportUpdated(new Date());
    },
    30000,
    [range, host, refreshNonce],
    { enabled: !paused }
  );

  const chartData = useMemo<LineChartDatum[]>(() => {
    const step = axisStep(series.length);
    return series.map((point, index) => ({
      key: String(point.time),
      label: formatSeriesFullTime(point.time, range),
      axisLabel:
        index === 0 || index === series.length - 1 || index % step === 0
          ? formatSeriesTime(point.time, range)
          : undefined,
      values: {
        blocked: point.blocked,
        error5xx: point.error5xx,
      },
    }));
  }, [series, range]);

  const trendSeries = useMemo<LineChartSeries[]>(
    () => [
      { key: "blocked", label: "拦截", color: "var(--danger)", area: true },
      { key: "error5xx", label: "5xx 错误", color: "var(--warning)", area: false },
    ],
    []
  );

  const blockedPeak = useMemo(
    () => series.reduce((acc, p) => Math.max(acc, p.blocked), 0),
    [series]
  );

  // Distinct semantic colors for all three block reason slices.
  const reasonData = useMemo<DonutChartDatum[]>(() => {
    const blocked403 = overview?.blocked403 ?? 0;
    const blocked429 = overview?.blocked429 ?? 0;
    const blockedBot = overview?.blockedBot ?? 0;
    const otherPolicy = Math.max(0, blocked403 - blockedBot);

    const slices: DonutChartDatum[] = [
      {
        key: "other-403",
        label: "其他策略 (403)",
        value: otherPolicy,
        color: "var(--series-2)",
      },
      {
        key: "bot-403",
        label: "机器人挑战 (403)",
        value: blockedBot,
        color: "var(--warning)",
      },
      {
        key: "rate-429",
        label: "限流 (429)",
        value: blocked429,
        color: "var(--danger)",
      },
    ];
    return slices.filter((slice) => slice.value > 0);
  }, [overview]);

  const toggleMetric = (id: MetricId) =>
    setSelectedMetric((prev) => (prev === id ? null : id));

  return (
    <div className={styles.root}>
      <StatusBanner overview={overview} />

      <div className={styles.kpiSection}>
        <div className={styles.kpiGrid5}>
          <KpiTile
            label="拦截次数"
            value={formatCount(overview?.blocked ?? 0)}
            tone="danger"
            loading={loading}
            selected={selectedMetric === "blocked"}
            onClick={() => toggleMetric("blocked")}
          />
          <KpiTile
            label="拦截率"
            value={formatPercent2(overview?.blockRate ?? 0)}
            tone="warning"
            loading={loading}
            selected={selectedMetric === "blockRate"}
            onClick={() => toggleMetric("blockRate")}
          />
          <KpiTile
            label="403 拦截"
            value={formatCount(overview?.blocked403 ?? 0)}
            tone="danger"
            loading={loading}
            selected={selectedMetric === "blocked403"}
            onClick={() => toggleMetric("blocked403")}
          />
          <KpiTile
            label="限流拦截"
            value={formatCount(overview?.blocked429 ?? 0)}
            tone="warning"
            loading={loading}
            selected={selectedMetric === "blocked429"}
            onClick={() => toggleMetric("blocked429")}
          />
          <KpiTile
            label="攻击 IP"
            value={formatCount(overview?.attackIps ?? 0)}
            tone="danger"
            loading={loading}
            selected={selectedMetric === "attackIps"}
            onClick={() => toggleMetric("attackIps")}
          />
        </div>

        <AnimatePresence initial={false}>
          {selectedMetric && SECURITY_METRICS.includes(selectedMetric) ? (
            <motion.div
              key={selectedMetric}
              initial={reduced ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={
                reduced ? { duration: 0 } : { duration: motionTokensV2.duration.fast }
              }
            >
              <MetricDetail
                id={selectedMetric}
                overview={overview}
                series={series}
                rankings={{}}
                range={range}
                host={host}
                onClose={() => setSelectedMetric(null)}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <div className={styles.chartsGrid}>
        <section className={styles.card} aria-label="拦截与 5xx 趋势">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <ShieldAlert size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>拦截与 5xx 趋势</h2>
            </div>
            <Badge tone={blockedPeak > 0 ? "danger" : "neutral"} size="sm">
              拦截峰值 {formatCount(blockedPeak)}
            </Badge>
          </div>
          <LineChart
            data={chartData}
            series={trendSeries}
            label="拦截与 5xx 趋势"
            height={236}
            loading={loading}
            emptyLabel="当前时间范围暂无拦截或 5xx 趋势"
            formatValue={(v) => formatCount(v)}
            formatTick={(v) => formatCount(v)}
            categoryLabel="时间"
          />
        </section>

        <section className={styles.card} aria-label="拦截原因分布">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <ShieldX size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>拦截原因</h2>
            </div>
          </div>
          <DonutChart
            data={reasonData}
            label="按拦截来源分布"
            totalLabel="总拦截"
            size={188}
            thickness={22}
            groupBelow={0}
            maxSegments={4}
            emptyLabel="当前范围无拦截记录"
            formatValue={(v) => formatCount(v)}
          />
        </section>
      </div>

      <BlockedTable rows={blockedRequests} loading={loading} />
    </div>
  );
}
