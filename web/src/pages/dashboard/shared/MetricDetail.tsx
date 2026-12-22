import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, X } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { LineChart, type LineChartDatum, type LineChartSeries } from "@/components/arc/line-chart/line-chart";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { BLOCK_LABELS } from "@/constants/security";
import { getStatisticsRequests, type RankingType } from "@/services/StatisticsService";
import {
  formatCount,
  formatMs,
  formatSeriesFullTime,
  formatSeriesTime,
  type RankingItem,
  type RequestLogItem,
  type StatisticsOverview,
  type StatRange,
  type TimeseriesPoint,
} from "../types";
import type { OpsLatencySnapshot } from "./OpsStrip";
import { RankList } from "./RankList";
import styles from "./MetricDetail.module.css";

export type MetricId =
  | "requests"
  | "pv"
  | "uv"
  | "ip"
  | "error4xx"
  | "error4xxRate"
  | "error5xx"
  | "avgMs"
  | "blocked"
  | "blockRate"
  | "attackIps"
  | "blocked403"
  | "blocked429";

type Rankings = Partial<Record<RankingType, RankingItem[]>>;

const COPY: Record<MetricId, { title: string; hint: string }> = {
  requests: { title: "请求趋势与受访页面", hint: "范围内全部 HTTP 请求，含资源与接口。" },
  pv: { title: "访问次数（PV）趋势", hint: "按页面浏览计次，同一访客多次打开会累计。" },
  uv: { title: "独立访客（UV）", hint: "按访客标识去重后的独立访问人数。" },
  ip: { title: "独立 IP", hint: "按源 IP 去重，适合观察出口与爬虫集中度。" },
  error4xx: { title: "4xx 客户端错误", hint: "常见为 404 / 401 / 403，可结合状态码分布定位错误入口。" },
  error4xxRate: { title: "4xx 错误率", hint: "4xx 错误次数除以总请求量。" },
  error5xx: { title: "5xx 服务端错误", hint: "网关或上游返回 5xx，建议核对上游健康检查。" },
  avgMs: { title: "响应耗时概览", hint: "结合统计窗口平均耗时与实时 P95 / P99 分位指标。" },
  blocked: { title: "拦截明细与趋势", hint: "黑名单、限流、机器人挑战等策略实际拦下的请求。" },
  blockRate: { title: "拦截率", hint: "拦截次数除以总请求量。" },
  attackIps: { title: "攻击 IP 态势", hint: "统计窗口内触发拦截的源 IP 及最新拦截记录。" },
  blocked403: { title: "403 策略拦截", hint: "访问控制策略或机器人挑战返回的 403 拦截。" },
  blocked429: { title: "限流拦截（429）", hint: "触发 Rate Limit 返回 429 的请求。" },
};

function filterStatus(items: RankingItem[] | undefined, prefix: string) {
  return (items ?? []).filter((x) => String(x.key).startsWith(prefix));
}

function axisStep(len: number) {
  if (len <= 6) return 1;
  return Math.ceil(len / 6);
}

interface MetricDetailProps {
  id: MetricId;
  overview: StatisticsOverview | null;
  series: TimeseriesPoint[];
  rankings: Rankings;
  range: StatRange;
  host?: string;
  latency?: OpsLatencySnapshot | null;
  onClose?: () => void;
}

export function MetricDetail({
  id,
  overview,
  series,
  rankings,
  range,
  host,
  latency,
  onClose,
}: MetricDetailProps) {
  const navigate = useNavigate();
  const meta = COPY[id];

  const isSecurityMetric =
    id === "blocked" ||
    id === "blockRate" ||
    id === "blocked403" ||
    id === "blocked429" ||
    id === "attackIps";

  const [logs, setLogs] = useState<RequestLogItem[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (!isSecurityMetric) return;
    let live = true;
    const controller = new AbortController();
    setLoadingLogs(true);
    getStatisticsRequests(
      range,
      { host, blocked: true, page: 1, pageSize: 6 },
      { signal: controller.signal }
    )
      .then((res) => {
        if (!live) return;
        const data = (res as { data?: { items?: RequestLogItem[] } })?.data;
        setLogs(Array.isArray(data?.items) ? data.items : []);
      })
      .catch(() => {
        // Ignore aborted or transient fetch errors inside inspector
      })
      .finally(() => {
        if (live) setLoadingLogs(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [id, range, host, isSecurityMetric]);

  const { chartData, chartSeries, chartLabel, referenceNote } = useMemo(() => {
    const step = axisStep(series.length);
    let key: keyof TimeseriesPoint = "requests";
    let label = "请求趋势";
    let sLabel = "请求";
    let color = "var(--accent)";
    let note: string | null = null;

    if (id === "pv") {
      key = "pageViews";
      label = "PV 趋势";
      sLabel = "页面浏览（PV）";
      color = "var(--series-1)";
    } else if (id === "uv" || id === "ip") {
      key = "requests";
      label = "总请求趋势（参考）";
      sLabel = "总请求（参考）";
      color = "var(--accent)";
      note = "当前趋势图展示总请求量作为参考上下文。";
    } else if (id === "error4xx" || id === "error4xxRate") {
      key = "error4xx";
      label = "4xx 错误趋势";
      sLabel = "4xx 错误";
      color = "var(--warning)";
    } else if (id === "error5xx") {
      key = "error5xx";
      label = "5xx 错误趋势";
      sLabel = "5xx 错误";
      color = "var(--danger)";
    } else if (isSecurityMetric && id !== "attackIps") {
      key = "blocked";
      label = "拦截趋势";
      sLabel = "拦截";
      color = "var(--danger)";
    }

    const data: LineChartDatum[] = series.map((point, index) => ({
      key: String(point.time),
      label: formatSeriesFullTime(point.time, range),
      axisLabel:
        index === 0 || index === series.length - 1 || index % step === 0
          ? formatSeriesTime(point.time, range)
          : undefined,
      values: { [key]: Number(point[key]) || 0 },
    }));

    const seriesCfg: LineChartSeries[] = [
      { key, label: sLabel, color, area: true },
    ];

    return { chartData: data, chartSeries: seriesCfg, chartLabel: label, referenceNote: note };
  }, [series, range, id, isSecurityMetric]);

  const status4xx = filterStatus(rankings.status, "4");
  const status5xx = filterStatus(rankings.status, "5");

  return (
    <div className={styles.panel} role="region" aria-label={meta.title}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h3 className={styles.title}>{meta.title}</h3>
          <p className={styles.hint}>{meta.hint}</p>
        </div>
        <div className={styles.headerActions}>
          {isSecurityMetric ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate("/security/overview")}
            >
              打开安全中心
              <ArrowRight size={14} aria-hidden="true" />
            </Button>
          ) : null}
          {onClose ? (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label="收起详情"
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>

      <div className={styles.grid}>
        <div className={styles.chartBox}>
          {id === "avgMs" ? (
            <div className={styles.summaryGrid}>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>窗口均值</span>
                <span className={styles.summaryValue}>
                  {formatMs(overview?.avgElapsedMs ?? 0)}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>实时 Avg</span>
                <span className={styles.summaryValue}>
                  {latency ? formatMs(latency.avg) : "-"}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>实时 P95</span>
                <span className={styles.summaryValue}>
                  {latency ? formatMs(latency.p95) : "-"}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>实时 P99</span>
                <span className={styles.summaryValue}>
                  {latency ? formatMs(latency.p99) : "-"}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>最小</span>
                <span className={styles.summaryValue}>
                  {latency ? formatMs(latency.min) : "-"}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>最大</span>
                <span className={styles.summaryValue}>
                  {latency ? formatMs(latency.max) : "-"}
                </span>
              </div>
            </div>
          ) : id === "attackIps" ? (
            <div className={styles.summaryGrid}>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>攻击 IP</span>
                <span className={styles.summaryValue}>
                  {formatCount(overview?.attackIps ?? 0)}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>总拦截</span>
                <span className={styles.summaryValue}>
                  {formatCount(overview?.blocked ?? 0)}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>403 策略</span>
                <span className={styles.summaryValue}>
                  {formatCount(overview?.blocked403 ?? 0)}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>机器人挑战</span>
                <span className={styles.summaryValue}>
                  {formatCount(overview?.blockedBot ?? 0)}
                </span>
              </div>
              <div className={styles.summaryCell}>
                <span className={styles.summaryLabel}>限流 (429)</span>
                <span className={styles.summaryValue}>
                  {formatCount(overview?.blocked429 ?? 0)}
                </span>
              </div>
            </div>
          ) : (
            <>
              {referenceNote ? <p className={styles.muted}>{referenceNote}</p> : null}
              <LineChart
                data={chartData}
                series={chartSeries}
                label={chartLabel}
                height={176}
                legend={false}
                emptyLabel="当前范围暂无趋势数据"
                formatValue={(value) => formatCount(value)}
                formatTick={(value) => formatCount(value)}
              />
            </>
          )}
        </div>

        <div className={styles.sideBox}>
          {!isSecurityMetric && id !== "error5xx" ? (
            <RankList
              items={rankings.path ?? []}
              maxRows={5}
              emptyText="暂无受访路径数据"
              barColor={id === "error4xx" || id === "error4xxRate" ? "var(--warning)" : "var(--accent)"}
            />
          ) : null}

          {id === "error4xx" || id === "error4xxRate" ? (
            <div className={styles.badgeRow}>
              {status4xx.length > 0 ? (
                status4xx.slice(0, 6).map((item) => (
                  <Badge key={item.key} tone="warning" size="sm">
                    {item.key} · {formatCount(item.count)}
                  </Badge>
                ))
              ) : (
                <p className={styles.muted}>范围内未检测到 4xx 状态码</p>
              )}
            </div>
          ) : null}

          {id === "error5xx" ? (
            <RankList
              items={status5xx}
              maxRows={5}
              emptyText="范围内没有 5xx 状态码"
              barColor="var(--danger)"
            />
          ) : null}

          {isSecurityMetric ? (
            <>
              <div className={styles.badgeRow}>
                <Badge tone="danger" size="sm">
                  403 策略 {formatCount(overview?.blocked403 ?? 0)}
                </Badge>
                <Badge tone="info" size="sm">
                  机器人挑战 {formatCount(overview?.blockedBot ?? 0)}
                </Badge>
                <Badge tone="warning" size="sm">
                  限流 429 {formatCount(overview?.blocked429 ?? 0)}
                </Badge>
              </div>
              {loadingLogs ? (
                <Skeleton lines={4} label="正在加载最近拦截" />
              ) : logs.length === 0 ? (
                <p className={styles.muted}>当前时间范围内没有拦截记录</p>
              ) : (
                <ul className={styles.logList}>
                  {logs.map((row) => (
                    <li key={row.id} className={styles.logItem}>
                      <span className={styles.logPath} title={row.path}>
                        {row.ip} · {row.path}
                      </span>
                      <span className={styles.logMeta}>
                        {BLOCK_LABELS[row.blocked] ?? "拦截"} ({row.status})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
