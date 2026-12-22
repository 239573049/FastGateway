import { useMemo, useState } from "react";
import { Activity, Cpu, Gauge, Network, ShieldCheck } from "lucide-react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { Badge } from "@/components/arc/badge/badge";
import { Progress } from "@/components/arc/progress/progress";
import { Sparkline } from "@/components/arc/sparkline/sparkline";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { getQpsData, type QpsRealtimeData } from "@/services/QpsService";
import { getSystemResources, type SystemResourceInfo } from "@/services/SystemService";
import { useDashboardControl } from "../context";
import { usePolling } from "../hooks/usePolling";
import {
  formatBytesToGb,
  formatCount,
  formatMs,
  formatPercent1,
  formatPercent2,
  formatUptime,
} from "../types";
import styles from "./OpsStrip.module.css";

export interface OpsLatencySnapshot {
  avg: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
}

interface OpsStripProps {
  onLatencyUpdate?: (snapshot: OpsLatencySnapshot | null) => void;
}

export function OpsStrip({ onLatencyUpdate }: OpsStripProps) {
  const { paused, refreshNonce } = useDashboardControl();
  const [qpsData, setQpsData] = useState<QpsRealtimeData | null>(null);
  const [resources, setResources] = useState<SystemResourceInfo | null>(null);

  usePolling(
    async (signal) => {
      const data = await getQpsData(signal);
      if (signal.aborted || !data) return;
      setQpsData(data);
      if (onLatencyUpdate) {
        onLatencyUpdate(data.responseTime ?? null);
      }
    },
    3000,
    [refreshNonce],
    { enabled: !paused }
  );

  usePolling(
    async (signal) => {
      const res = await getSystemResources(signal);
      if (signal.aborted) return;
      if (res?.data) setResources(res.data);
    },
    10000,
    [refreshNonce],
    { enabled: !paused }
  );

  const historyValues = useMemo(
    () => (qpsData?.qpsHistory ?? []).map((item) => Number(item.qps) || 0),
    [qpsData?.qpsHistory]
  );
  const historyLabels = useMemo(
    () => (qpsData?.qpsHistory ?? []).map((item) => item.time),
    [qpsData?.qpsHistory]
  );
  const peakQps = useMemo(
    () => historyValues.reduce((max, val) => Math.max(max, val), qpsData?.qps ?? 0),
    [historyValues, qpsData?.qps]
  );

  const currentQps = Number(qpsData?.qps) || 0;
  const totalRequests = qpsData?.requests?.total ?? 0;
  const hasRequests = totalRequests > 0;
  const successRate = qpsData?.requests?.successRate ?? 100;
  const successTone = !hasRequests
    ? "neutral"
    : successRate >= 99
      ? "success"
      : successRate >= 95
        ? "warning"
        : "danger";
  const successLabel = !hasRequests
    ? "暂无请求"
    : successRate >= 99
      ? "稳定"
      : successRate >= 95
        ? "波动"
        : "异常";

  const cpuUsage = Math.min(100, Math.max(0, qpsData?.system?.cpu?.usage ?? 0));
  const cpuCores = qpsData?.system?.cpu?.cores ?? 0;
  const memUsage = Math.min(100, Math.max(0, qpsData?.system?.memory?.usage ?? 0));
  const memUsedGb = formatBytesToGb(qpsData?.system?.memory?.used ?? 0);
  const memTotalGb = formatBytesToGb(qpsData?.system?.memory?.total ?? 0);

  const isOnline = qpsData?.service?.isOnline ?? true;
  const totalConn =
    (resources?.activeHttpRequests ?? 0) +
    (resources?.activeWebSockets ?? 0) +
    (resources?.activeTcpConnections ?? 0) +
    (resources?.activeUdpSessions ?? 0) +
    (resources?.activeHttpTunnels ?? 0);

  return (
    <section className={styles.strip} aria-label="实时运行状态">
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <Activity size={14} aria-hidden="true" />
            实时 QPS
          </span>
          <Badge tone={currentQps > 0 ? "info" : "neutral"} size="sm">
            峰值 {Math.round(peakQps)}
          </Badge>
        </div>
        <div className={styles.qpsValueRow}>
          <AnimatedCounter value={Math.round(currentQps)} />
          <span className={styles.qpsUnit}>req/s</span>
        </div>
        <div className={styles.sparkWrap}>
          <Sparkline
            data={historyValues.length > 0 ? historyValues : [0]}
            labels={historyLabels.length > 0 ? historyLabels : undefined}
            label="QPS 走势"
            height={36}
            tone="accent"
            formatValue={(v) => `${Math.round(v)} req/s`}
          />
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <ShieldCheck size={14} aria-hidden="true" />
            实时成功率
          </span>
          <Badge tone={successTone} size="sm">
            {successLabel}
          </Badge>
        </div>
        <div className={styles.metricMain}>
          <span className={styles.bigValue} data-tone={successTone}>
            {hasRequests ? formatPercent2(successRate) : "-"}
          </span>
          <div className={styles.metaRow}>
            <span>总计 {formatCount(qpsData?.requests?.total ?? 0)}</span>
            <span>成功 {formatCount(qpsData?.requests?.success ?? 0)}</span>
            <span>失败 {formatCount(qpsData?.requests?.failed ?? 0)}</span>
          </div>
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <Gauge size={14} aria-hidden="true" />
            响应延迟
          </span>
          <span className={styles.qpsUnit}>单位 ms</span>
        </div>
        <div className={styles.latencyGrid}>
          <div className={styles.latencyCell}>
            <span className={styles.latencyLabel}>Avg</span>
            <span className={styles.latencyVal}>
              {qpsData?.responseTime ? Math.round(qpsData.responseTime.avg) : "-"}
            </span>
          </div>
          <div className={styles.latencyCell}>
            <span className={styles.latencyLabel}>P95</span>
            <span className={styles.latencyVal}>
              {qpsData?.responseTime ? Math.round(qpsData.responseTime.p95) : "-"}
            </span>
          </div>
          <div className={styles.latencyCell}>
            <span className={styles.latencyLabel}>P99</span>
            <span className={styles.latencyVal}>
              {qpsData?.responseTime ? Math.round(qpsData.responseTime.p99) : "-"}
            </span>
          </div>
        </div>
        <div className={styles.metaRow}>
          <span>最小 {qpsData?.responseTime ? formatMs(qpsData.responseTime.min) : "-"}</span>
          <span>最大 {qpsData?.responseTime ? formatMs(qpsData.responseTime.max) : "-"}</span>
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <Cpu size={14} aria-hidden="true" />
            系统资源
          </span>
          {cpuCores > 0 ? (
            <span className={styles.qpsUnit}>{cpuCores} 核</span>
          ) : null}
        </div>
        <div className={styles.meters}>
          <div>
            <Progress value={cpuUsage} max={100} label="CPU" showValue />
            <div className={styles.meterMeta}>当前占用 {formatPercent1(cpuUsage)}</div>
          </div>
          <div>
            <Progress value={memUsage} max={100} label="内存" showValue />
            <div className={styles.meterMeta}>
              {memTotalGb > 0
                ? `${memUsedGb.toFixed(1)} / ${memTotalGb.toFixed(1)} GB`
                : `当前占用 ${formatPercent1(memUsage)}`}
            </div>
          </div>
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <Network size={14} aria-hidden="true" />
            活跃连接
          </span>
          <Badge tone="neutral" size="sm">
            合计 {totalConn}
          </Badge>
        </div>
        <div className={styles.connGrid}>
          <div className={styles.connCell}>
            <span className={styles.connLabel}>HTTP</span>
            <span className={styles.connValue}>{resources?.activeHttpRequests ?? 0}</span>
          </div>
          <div className={styles.connCell}>
            <span className={styles.connLabel}>WS</span>
            <span className={styles.connValue}>{resources?.activeWebSockets ?? 0}</span>
          </div>
          <div className={styles.connCell}>
            <span className={styles.connLabel}>TCP</span>
            <span className={styles.connValue}>{resources?.activeTcpConnections ?? 0}</span>
          </div>
          <div className={styles.connCell}>
            <span className={styles.connLabel}>UDP</span>
            <span className={styles.connValue}>{resources?.activeUdpSessions ?? 0}</span>
          </div>
          <div className={styles.connCell}>
            <span className={styles.connLabel}>隧道</span>
            <span className={styles.connValue}>{resources?.activeHttpTunnels ?? 0}</span>
          </div>
        </div>
        <div className={styles.uptimeRow}>
          <StatusDot
            status={isOnline ? "online" : "offline"}
            label={isOnline ? "服务在线" : "服务离线"}
            size="sm"
            pulse={isOnline}
          />
          <span>运行 {formatUptime(qpsData?.service?.uptime)}</span>
        </div>
      </div>
    </section>
  );
}
