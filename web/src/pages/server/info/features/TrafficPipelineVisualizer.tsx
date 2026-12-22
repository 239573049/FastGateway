import { memo, useMemo, useState } from "react";
import {
    Alert02Icon,
    ArrowDown01Icon,
    ArrowUp01Icon,
    Globe02Icon,
    HeartCheckIcon,
    Refresh01Icon,
    Route01Icon,
    ServerStack01Icon,
    Shield01Icon,
} from "@hugeicons/core-free-icons";

import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Icon } from "@/components/arc/lib/icons";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import type { DestinationHealthInfo, Server, ServerHealthSnapshot } from "@/types";

import {
    computeEffectiveHealth,
    getProbeLabel,
    getProxyLabel,
    parseDestinationHealth,
} from "../health";
import styles from "../info.module.css";

interface TrafficPipelineVisualizerProps {
    server?: Server;
    domainCount: number;
    health: ServerHealthSnapshot | null;
    healthLoading: boolean;
    healthError: string | null;
    lastCheckedAt: number | null;
    onRefreshHealth: () => void;
    hasServerId: boolean;
}

function formatCheckedTime(timestamp: number | null): string {
    if (!timestamp) return "尚未检测";
    try {
        return new Date(timestamp).toLocaleTimeString("zh-CN", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        });
    } catch {
        return "-";
    }
}

export const TrafficPipelineVisualizer = memo(function TrafficPipelineVisualizer({
    server,
    domainCount,
    health,
    healthLoading,
    healthError,
    lastCheckedAt,
    onRefreshHealth,
    hasServerId,
}: TrafficPipelineVisualizerProps) {
    const [showUnhealthy, setShowUnhealthy] = useState(true);
    const isOnline = server?.onLine ?? false;
    const gatewayOnline = health ? health.online : isOnline;

    const summary = useMemo(() => {
        const clusters = health?.clusters ?? [];
        const enabledClusters = clusters.filter((cluster) => cluster.healthCheck?.enabled);
        const enabledClusterCount = enabledClusters.length;
        const clusterCount = clusters.length;
        const enabledPaths = Array.from(
            new Set(enabledClusters.map((cluster) => cluster.healthCheck?.path).filter(Boolean))
        );

        const destinations = clusters.flatMap((cluster) => cluster.destinations ?? []);
        const total = destinations.length;

        let healthy = 0;
        let unhealthy = 0;
        let unknown = 0;

        const withStatus = destinations.map((destination) => {
            const probe = parseDestinationHealth(destination.health?.active);
            const proxy = parseDestinationHealth(destination.health?.passive);
            const effective = computeEffectiveHealth(probe, proxy);
            return { destination, probe, proxy, effective };
        });

        for (const item of withStatus) {
            if (item.effective === "Healthy") healthy += 1;
            else if (item.effective === "Unhealthy") unhealthy += 1;
            else unknown += 1;
        }

        const unhealthyTargets = withStatus.filter((item) => item.effective === "Unhealthy");

        return {
            total,
            healthy,
            unhealthy,
            unknown,
            unhealthyTargets,
            enabledClusterCount,
            clusterCount,
            enabledPaths,
        };
    }, [health]);

    const connectorClass = isOnline
        ? `${styles.connectorLine} ${styles.connectorActive}`
        : styles.connectorLine;

    const overallTone = !health
        ? "neutral"
        : !gatewayOnline
          ? "neutral"
          : summary.unhealthy > 0
            ? "danger"
            : summary.total > 0 && summary.healthy === 0 && summary.unknown > 0
              ? "warning"
              : "success";

    const overallLabel = !health
        ? "等待健康数据"
        : !gatewayOnline
          ? "网关未在线"
          : summary.unhealthy > 0
            ? `${summary.unhealthy} 个异常节点`
            : summary.total === 0
              ? "无上游实例"
              : summary.healthy === 0 && summary.unknown > 0
                ? "探测中"
                : "全部健康";

    return (
        <section className={styles.pipelineCard} aria-label="流量处理管道与健康检查">
            <div className={styles.pipelineHeader}>
                <div className={styles.pipelineTitleGroup}>
                    <h2 className={styles.pipelineTitle}>流量处理管道与健康检查</h2>
                    <StatusDot
                        status={isOnline ? "online" : "offline"}
                        label={isOnline ? "转发运行中" : "监听已停止"}
                        size="sm"
                    />
                </div>

                <div className={styles.pipelineHeaderRight}>
                    <span className={styles.checkedMeta}>
                        上次探测: {formatCheckedTime(lastCheckedAt)}
                    </span>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={healthLoading}
                        disabled={!hasServerId}
                        onClick={onRefreshHealth}
                    >
                        <Icon icon={Refresh01Icon} size={14} />
                        刷新状态
                    </Button>
                </div>
            </div>

            {healthError ? (
                <Alert tone="warning" title="健康状态拉取异常">
                    {healthError}
                </Alert>
            ) : null}

            <div className={styles.pipelineFlow}>
                <div className={styles.stageCard}>
                    <div className={styles.stageTop}>
                        <span>1. 入站监听</span>
                        <Icon icon={Globe02Icon} size={16} />
                    </div>
                    <div className={styles.stageValueRow}>
                        <span className={styles.stageValue}>
                            :{server?.listen ?? "-"}
                        </span>
                        <Badge tone={server?.isHttps ? "info" : "neutral"} size="sm">
                            {server?.isHttps ? "HTTPS" : "HTTP"}
                        </Badge>
                    </div>
                    <p className={styles.stageSub}>
                        {server?.isHttps ? "已启用 TLS 终止" : "明文 HTTP 监听"}
                    </p>
                </div>

                <div className={styles.connector} aria-hidden="true">
                    <span className={connectorClass} />
                </div>

                <div className={styles.stageCard}>
                    <div className={styles.stageTop}>
                        <span>2. 路由分发</span>
                        <Icon icon={Route01Icon} size={16} />
                    </div>
                    <div className={styles.stageValueRow}>
                        <span className={styles.stageValue}>{domainCount}</span>
                        <span className={styles.stageUnit}>条规则</span>
                    </div>
                    <p className={styles.stageSub}>YARP 动态路由与域名匹配</p>
                </div>

                <div className={styles.connector} aria-hidden="true">
                    <span className={connectorClass} />
                </div>

                <div className={styles.stageCard}>
                    <div className={styles.stageTop}>
                        <span>3. 安全策略</span>
                        <Icon icon={Shield01Icon} size={16} />
                    </div>
                    <div className={styles.stageBadges}>
                        {server?.enableBlacklist ? (
                            <Badge tone="danger" size="sm">
                                黑名单
                            </Badge>
                        ) : null}
                        {server?.enableWhitelist ? (
                            <Badge tone="success" size="sm">
                                白名单
                            </Badge>
                        ) : null}
                        {server?.enableTunnel ? (
                            <Badge color="violet" size="sm">
                                隧道接入
                            </Badge>
                        ) : null}
                        {server?.enableRequestFailover ? (
                            <Badge color="amber" size="sm">
                                故障转移
                            </Badge>
                        ) : null}
                        {!server?.enableBlacklist &&
                        !server?.enableWhitelist &&
                        !server?.enableTunnel &&
                        !server?.enableRequestFailover ? (
                            <Badge tone="neutral" size="sm">
                                标准防护
                            </Badge>
                        ) : null}
                    </div>
                    <p className={styles.stageSub}>IP 审计与访问控制</p>
                </div>

                <div className={styles.connector} aria-hidden="true">
                    <span className={connectorClass} />
                </div>

                <div className={styles.stageCard}>
                    <div className={styles.stageTop}>
                        <span>4. 上游负载集群</span>
                        <Icon icon={ServerStack01Icon} size={16} />
                    </div>
                    <div className={styles.stageValueRow}>
                        <span className={styles.stageValue}>{summary.total}</span>
                        <span className={styles.stageUnit}>个实例</span>
                        <Badge tone={overallTone} size="sm">
                            {overallLabel}
                        </Badge>
                    </div>
                    <p className={styles.stageSub}>
                        主动健康检查 {summary.enabledClusterCount}/{summary.clusterCount} 个集群
                    </p>
                </div>
            </div>

            <div className={styles.healthSection}>
                <div className={styles.healthRow}>
                    <div className={styles.healthBadges}>
                        <Badge
                            tone="neutral"
                            variant="outline"
                            size="sm"
                            icon={<Icon icon={HeartCheckIcon} size={14} />}
                        >
                            每 10 秒自动探测 (页面隐藏时暂停)
                        </Badge>
                        <Badge tone="success" size="sm">
                            健康 {summary.healthy}
                        </Badge>
                        <Badge tone={summary.unhealthy > 0 ? "danger" : "neutral"} size="sm">
                            异常 {summary.unhealthy}
                        </Badge>
                        <Badge tone={summary.unknown > 0 ? "warning" : "neutral"} size="sm">
                            探测中 {summary.unknown}
                        </Badge>
                        {summary.enabledPaths.length === 1 ? (
                            <Badge tone="neutral" variant="outline" size="sm">
                                {summary.enabledPaths[0]}
                            </Badge>
                        ) : null}
                    </div>
                </div>

                <p className={styles.healthNote}>
                    启用健康检查后，网关会定期探测上游节点，并按实际转发失败摘除异常代理 (无可用节点时返回 503)。
                </p>

                {summary.unhealthyTargets.length > 0 ? (
                    <div className={styles.unhealthyPanel}>
                        <button
                            type="button"
                            className={styles.unhealthyToggle}
                            aria-expanded={showUnhealthy}
                            onClick={() => setShowUnhealthy((prev) => !prev)}
                        >
                            <span className={styles.sectionTitleInline}>
                                <Icon icon={Alert02Icon} size={14} />
                                异常节点清单 ({summary.unhealthyTargets.length})
                            </span>
                            <Icon
                                icon={showUnhealthy ? ArrowUp01Icon : ArrowDown01Icon}
                                size={14}
                            />
                        </button>

                        {showUnhealthy ? (
                            <div className={styles.unhealthyList}>
                                {summary.unhealthyTargets.map(({ destination, probe, proxy }) => (
                                    <UnhealthyTargetRow
                                        key={destination.destinationId}
                                        destination={destination}
                                        probe={probe}
                                        proxy={proxy}
                                    />
                                ))}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </section>
    );
});

function UnhealthyTargetRow({
    destination,
    probe,
    proxy,
}: {
    destination: DestinationHealthInfo;
    probe: ReturnType<typeof parseDestinationHealth>;
    proxy: ReturnType<typeof parseDestinationHealth>;
}) {
    return (
        <div className={styles.unhealthyItem}>
            <code className={styles.unhealthyAddr}>
                {destination.address || destination.destinationId}
            </code>
            <div className={styles.unhealthyTags}>
                <Badge tone={probe === "Unhealthy" ? "danger" : "neutral"} variant="outline" size="sm">
                    {getProbeLabel(true, probe)}
                </Badge>
                <Badge tone={proxy === "Unhealthy" ? "danger" : "neutral"} variant="outline" size="sm">
                    {getProxyLabel(proxy)}
                </Badge>
            </div>
        </div>
    );
}
