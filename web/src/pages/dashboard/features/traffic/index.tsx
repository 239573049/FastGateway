import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Activity, ChevronDown, ChevronUp, MonitorSmartphone, PieChart, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { DonutChart, type DonutChartDatum } from "@/components/arc/donut-chart/donut-chart";
import { LineChart, type LineChartDatum, type LineChartSeries } from "@/components/arc/line-chart/line-chart";
import { motionTokensV2 } from "@/components/arc/motion-tokens";
import {
  getStatisticsOverview,
  getStatisticsRankings,
  getStatisticsTimeseries,
  type RankingType,
} from "@/services/StatisticsService";
import { useDashboardControl } from "../../context";
import { usePolling } from "../../hooks/usePolling";
import { useDashboardStore } from "../../store";
import {
  formatCount,
  formatMs,
  formatPercent2,
  formatSeriesFullTime,
  formatSeriesTime,
  type RankingItem,
  type StatisticsOverview,
  type TimeseriesPoint,
} from "../../types";
import { ARC_SERIES_COLORS, statusColorOf } from "../../shared/chart-colors";
import { KpiTile } from "../../shared/KpiTile";
import { MetricDetail, type MetricId } from "../../shared/MetricDetail";
import { OpsStrip, type OpsLatencySnapshot } from "../../shared/OpsStrip";
import { RankList } from "../../shared/RankList";
import { RankListDialog } from "../../shared/RankListDialog";
import { StatusBanner } from "../../shared/StatusBanner";
import { GeoCard } from "./GeoCard";
import styles from "./traffic.module.css";

const RANK_TYPES: RankingType[] = [
  "os",
  "browser",
  "status",
  "referer_host",
  "referer_url",
  "host",
  "path",
];

type Rankings = Partial<Record<RankingType, RankingItem[]>>;

const RANK_CARDS: Array<{ type: RankingType; title: string; color: string }> = [
  { type: "referer_host", title: "外部来源域名", color: "var(--series-1)" },
  { type: "referer_url", title: "外部来源页面", color: "var(--series-2)" },
  { type: "host", title: "受访域名", color: "var(--series-4)" },
  { type: "path", title: "受访页面", color: "var(--series-3)" },
];

function axisStep(len: number) {
  if (len <= 7) return 1;
  return Math.ceil(len / 7);
}

export default function TrafficTab() {
  const reduced = !!useReducedMotion();
  const { range, host, setHost } = useDashboardStore();
  const { paused, refreshNonce, reportUpdated } = useDashboardControl();

  const [overview, setOverview] = useState<StatisticsOverview | null>(null);
  const [series, setSeries] = useState<TimeseriesPoint[]>([]);
  const [rankings, setRankings] = useState<Rankings>({});
  const [loading, setLoading] = useState(true);
  const [selectedMetric, setSelectedMetric] = useState<MetricId | null>(null);
  const [latency, setLatency] = useState<OpsLatencySnapshot | null>(null);
  const [expandedRanks, setExpandedRanks] = useState<Partial<Record<RankingType, boolean>>>({});
  const [showAllStatuses, setShowAllStatuses] = useState(false);
  const [dialog, setDialog] = useState<{ type: RankingType; title: string } | null>(null);

  usePolling(
    async (signal) => {
      const [overviewRes, seriesRes] = await Promise.all([
        getStatisticsOverview(range, host, { signal }),
        getStatisticsTimeseries(range, host, { signal }),
      ]);
      if (signal.aborted) return;
      const overviewData = (overviewRes as { data?: StatisticsOverview })?.data;
      const seriesData = (seriesRes as { data?: TimeseriesPoint[] })?.data;
      if (overviewData) setOverview(overviewData);
      if (Array.isArray(seriesData)) setSeries(seriesData);
      setLoading(false);
      reportUpdated(new Date());
    },
    30000,
    [range, host, refreshNonce],
    { enabled: !paused }
  );

  usePolling(
    async (signal) => {
      const results = await Promise.all(
        RANK_TYPES.map((type) => getStatisticsRankings(range, type, host, 10, "all", { signal }))
      );
      if (signal.aborted) return;
      const next: Rankings = {};
      RANK_TYPES.forEach((type, i) => {
        const data = (results[i] as { data?: { items?: RankingItem[] } })?.data;
        next[type] = Array.isArray(data?.items) ? data.items : [];
      });
      setRankings(next);
    },
    60000,
    [range, host, refreshNonce],
    { enabled: !paused }
  );

  const trafficSeriesData = useMemo<LineChartDatum[]>(() => {
    const step = axisStep(series.length);
    return series.map((point, index) => ({
      key: String(point.time),
      label: formatSeriesFullTime(point.time, range),
      axisLabel:
        index === 0 || index === series.length - 1 || index % step === 0
          ? formatSeriesTime(point.time, range)
          : undefined,
      values: {
        requests: point.requests,
        pageViews: point.pageViews,
        blocked: point.blocked,
      },
    }));
  }, [series, range]);

  const accessLines = useMemo<LineChartSeries[]>(
    () => [
      { key: "requests", label: "请求数", color: "var(--accent)", area: true },
      { key: "pageViews", label: "PV", color: "var(--series-4)", dashed: false, area: false },
    ],
    []
  );

  const blockedLines = useMemo<LineChartSeries[]>(
    () => [{ key: "blocked", label: "拦截数", color: "var(--danger)", area: true }],
    []
  );

  const requestsPeak = useMemo(
    () => series.reduce((acc, p) => Math.max(acc, p.requests), 0),
    [series]
  );
  const blockedPeak = useMemo(
    () => series.reduce((acc, p) => Math.max(acc, p.blocked), 0),
    [series]
  );

  const osDonut = useMemo<DonutChartDatum[]>(
    () =>
      (rankings.os ?? []).map((item, idx) => ({
        key: item.key || `unknown-os-${idx}`,
        label: item.key || "未知",
        value: item.count,
        color: ARC_SERIES_COLORS[idx % ARC_SERIES_COLORS.length],
      })),
    [rankings.os]
  );

  const browserDonut = useMemo<DonutChartDatum[]>(
    () =>
      (rankings.browser ?? []).map((item, idx) => ({
        key: item.key || `unknown-browser-${idx}`,
        label: item.key || "未知",
        value: item.count,
        color: ARC_SERIES_COLORS[idx % ARC_SERIES_COLORS.length],
      })),
    [rankings.browser]
  );

  const statusItems = useMemo(() => rankings.status ?? [], [rankings.status]);
  const statusDonut = useMemo<DonutChartDatum[]>(
    () =>
      statusItems.map((item) => ({
        key: item.key,
        label: item.key,
        value: item.count,
        color: statusColorOf(item.key),
      })),
    [statusItems]
  );

  const toggleMetric = (id: MetricId) =>
    setSelectedMetric((prev) => (prev === id ? null : id));

  const toggleRankExpand = (type: RankingType) =>
    setExpandedRanks((prev) => ({ ...prev, [type]: !prev[type] }));

  return (
    <div className={styles.root}>
      <StatusBanner overview={overview} />

      <OpsStrip onLatencyUpdate={setLatency} />

      <div className={styles.kpiGroups}>
        <div className={styles.kpiGroup}>
          <div className={styles.groupLabelRow}>
            <h2 className={styles.groupLabel}>流量概览</h2>
            <span className={styles.groupLabel}>点击任意指标查看明细</span>
          </div>
          <div className={styles.kpiGrid4}>
            <KpiTile
              label="请求次数"
              value={formatCount(overview?.requests ?? 0)}
              sub="HTTP 总请求"
              tone="accent"
              loading={loading}
              selected={selectedMetric === "requests"}
              onClick={() => toggleMetric("requests")}
            />
            <KpiTile
              label="访问次数（PV）"
              value={formatCount(overview?.pageViews ?? 0)}
              sub="页面浏览累计"
              tone="accent"
              loading={loading}
              selected={selectedMetric === "pv"}
              onClick={() => toggleMetric("pv")}
            />
            <KpiTile
              label="独立访客（UV）"
              value={formatCount(overview?.uniqueVisitors ?? 0)}
              sub="去重访客数"
              tone="success"
              loading={loading}
              selected={selectedMetric === "uv"}
              onClick={() => toggleMetric("uv")}
            />
            <KpiTile
              label="独立 IP"
              value={formatCount(overview?.uniqueIps ?? 0)}
              sub="去重源地址"
              tone="neutral"
              loading={loading}
              selected={selectedMetric === "ip"}
              onClick={() => toggleMetric("ip")}
            />
          </div>
        </div>

        <div className={styles.kpiSplitRow}>
          <div className={styles.kpiGroup}>
            <h2 className={styles.groupLabel}>服务健康</h2>
            <div className={styles.kpiGrid4}>
              <KpiTile
                label="4xx 错误数"
                value={formatCount(overview?.error4xx ?? 0)}
                tone="warning"
                loading={loading}
                selected={selectedMetric === "error4xx"}
                onClick={() => toggleMetric("error4xx")}
              />
              <KpiTile
                label="4xx 错误率"
                value={formatPercent2(overview?.error4xxRate ?? 0)}
                tone="warning"
                loading={loading}
                selected={selectedMetric === "error4xxRate"}
                onClick={() => toggleMetric("error4xxRate")}
              />
              <KpiTile
                label="5xx 错误数"
                value={formatCount(overview?.error5xx ?? 0)}
                tone="danger"
                loading={loading}
                selected={selectedMetric === "error5xx"}
                onClick={() => toggleMetric("error5xx")}
              />
              <KpiTile
                label="平均耗时"
                value={formatMs(overview?.avgElapsedMs ?? 0)}
                tone="neutral"
                loading={loading}
                selected={selectedMetric === "avgMs"}
                onClick={() => toggleMetric("avgMs")}
              />
            </div>
          </div>

          <div className={styles.kpiGroup}>
            <h2 className={styles.groupLabel}>安全防护</h2>
            <div className={styles.kpiGrid3}>
              <KpiTile
                label="拦截次数"
                value={formatCount(overview?.blocked ?? 0)}
                sub={`403 策略 ${formatCount(overview?.blocked403 ?? 0)} · 限流 ${formatCount(overview?.blocked429 ?? 0)}`}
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
                label="攻击 IP"
                value={formatCount(overview?.attackIps ?? 0)}
                tone="danger"
                loading={loading}
                selected={selectedMetric === "attackIps"}
                onClick={() => toggleMetric("attackIps")}
              />
            </div>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {selectedMetric ? (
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
                rankings={rankings}
                range={range}
                host={host}
                latency={latency}
                onClose={() => setSelectedMetric(null)}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <GeoCard />

      <div className={styles.twoCol}>
        <section className={styles.card} aria-label="访问与 PV 趋势">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <Activity size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>访问与 PV 趋势</h2>
            </div>
            <Badge tone="neutral" size="sm">
              峰值 {formatCount(requestsPeak)}
            </Badge>
          </div>
          <LineChart
            data={trafficSeriesData}
            series={accessLines}
            label="访问与 PV 趋势"
            height={220}
            loading={loading}
            emptyLabel="当前时间范围暂无流量趋势"
            formatValue={(v) => formatCount(v)}
            formatTick={(v) => formatCount(v)}
            categoryLabel="时间"
          />
        </section>

        <section className={styles.card} aria-label="拦截趋势">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <ShieldAlert size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>拦截趋势</h2>
            </div>
            <Badge tone={blockedPeak > 0 ? "danger" : "neutral"} size="sm">
              峰值 {formatCount(blockedPeak)}
            </Badge>
          </div>
          <LineChart
            data={trafficSeriesData}
            series={blockedLines}
            label="拦截趋势"
            height={220}
            loading={loading}
            emptyLabel="当前时间范围暂无拦截趋势"
            formatValue={(v) => formatCount(v)}
            formatTick={(v) => formatCount(v)}
            categoryLabel="时间"
          />
        </section>
      </div>

      <div className={styles.threeCol}>
        <section className={styles.card} aria-label="操作系统分布">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <MonitorSmartphone size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>操作系统</h2>
            </div>
          </div>
          <DonutChart
            data={osDonut}
            label="操作系统分布"
            totalLabel="总请求"
            size={180}
            thickness={20}
            maxSegments={6}
            otherLabel="其他"
            emptyLabel="暂无操作系统数据"
            formatValue={(v) => formatCount(v)}
          />
        </section>

        <section className={styles.card} aria-label="浏览器分布">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <MonitorSmartphone size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>浏览器</h2>
            </div>
          </div>
          <DonutChart
            data={browserDonut}
            label="浏览器分布"
            totalLabel="总请求"
            size={180}
            thickness={20}
            maxSegments={6}
            otherLabel="其他"
            emptyLabel="暂无浏览器数据"
            formatValue={(v) => formatCount(v)}
          />
        </section>

        <section className={styles.card} aria-label="响应状态分布">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <PieChart size={16} aria-hidden="true" />
              <h2 className={styles.cardTitle}>响应状态</h2>
            </div>
            {statusItems.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowAllStatuses((prev) => !prev)}
              >
                {showAllStatuses ? "收起列表" : `全部 (${statusItems.length})`}
              </Button>
            ) : null}
          </div>
          <div className={styles.statusToggleWrap}>
            <DonutChart
              data={statusDonut}
              label="响应状态码分布"
              totalLabel="总响应"
              size={180}
              thickness={20}
              maxSegments={6}
              otherLabel="其他状态"
              emptyLabel="暂无状态码数据"
              formatValue={(v) => formatCount(v)}
            />
            {showAllStatuses && statusItems.length > 0 ? (
              <div className={styles.statusList}>
                {statusItems.map((item) => (
                  <div key={item.key} className={styles.statusListItem}>
                    <span className={styles.statusListLeft}>
                      <span
                        className={styles.statusDot}
                        style={{ background: statusColorOf(item.key) }}
                        aria-hidden="true"
                      />
                      {item.key}
                    </span>
                    <span className={styles.statusListVal}>{formatCount(item.count)}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      </div>

      <div className={styles.twoCol}>
        {RANK_CARDS.map(({ type, title, color }) => {
          const items = rankings[type] ?? [];
          const expanded = !!expandedRanks[type];
          const maxRows = expanded ? 10 : 5;
          const canExpand = items.length > 5;

          return (
            <section key={type} className={styles.card} aria-label={title}>
              <div className={styles.cardHeader}>
                <h2 className={styles.cardTitle}>{title}</h2>
                <div className={styles.cardActions}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDialog({ type, title })}
                  >
                    全部
                  </Button>
                </div>
              </div>

              <RankList
                items={items}
                loading={loading}
                maxRows={maxRows}
                barColor={color}
                onFilterHost={type === "host" ? (value) => setHost(value) : undefined}
              />

              {canExpand ? (
                <div className={styles.rankCardFooter}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toggleRankExpand(type)}
                  >
                    {expanded ? (
                      <>
                        收起至前 5 项
                        <ChevronUp size={14} aria-hidden="true" />
                      </>
                    ) : (
                      <>
                        展开至前 {Math.min(10, items.length)} 项
                        <ChevronDown size={14} aria-hidden="true" />
                      </>
                    )}
                  </Button>
                </div>
              ) : null}
            </section>
          );
        })}
      </div>

      {dialog ? (
        <RankListDialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
          title={dialog.title}
          type={dialog.type}
          range={range}
          host={host}
          onSelectHost={dialog.type === "host" ? (value) => setHost(value) : undefined}
        />
      ) : null}
    </div>
  );
}
