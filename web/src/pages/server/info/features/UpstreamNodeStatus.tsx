import { memo } from "react";
import { HeartCheckIcon } from "@hugeicons/core-free-icons";

import { Badge } from "@/components/arc/badge/badge";
import { Icon } from "@/components/arc/lib/icons";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import type { DestinationHealth, DestinationHealthInfo } from "@/types";

import {
    computeEffectiveHealth,
    getProbeLabel,
    getProxyLabel,
    parseDestinationHealth,
} from "../health";
import styles from "../info.module.css";

type NodeTone = "healthy" | "unhealthy" | "unknown" | "idle";

interface UpstreamNodeStatusProps {
    address: string;
    destination?: DestinationHealthInfo;
    healthCheckEnabled: boolean;
    gatewayOnline?: boolean;
    loading?: boolean;
}

function resolveTone(args: {
    gatewayOnline: boolean;
    healthCheckEnabled: boolean;
    effective: DestinationHealth;
    loading: boolean;
}): NodeTone {
    if (!args.gatewayOnline || args.loading) return "unknown";
    if (!args.healthCheckEnabled) return "idle";
    if (args.effective === "Healthy") return "healthy";
    if (args.effective === "Unhealthy") return "unhealthy";
    return "unknown";
}

const NODE_TONE_CLASS: Record<NodeTone, string> = {
    healthy: styles.nodeHealthy,
    unhealthy: styles.nodeUnhealthy,
    unknown: styles.nodeUnknown,
    idle: styles.nodeIdle,
};

const DOT_TONE_CLASS: Record<NodeTone, string> = {
    healthy: styles.dotHealthy,
    unhealthy: styles.dotUnhealthy,
    unknown: styles.dotUnknown,
    idle: "",
};

const UpstreamNodeStatus = memo(function UpstreamNodeStatus({
    address,
    destination,
    healthCheckEnabled,
    gatewayOnline = true,
    loading = false,
}: UpstreamNodeStatusProps) {
    const probe = parseDestinationHealth(destination?.health?.active);
    const proxy = parseDestinationHealth(destination?.health?.passive);
    const effective = computeEffectiveHealth(probe, proxy);
    const tone = resolveTone({
        gatewayOnline,
        healthCheckEnabled,
        effective,
        loading,
    });

    const probeLabel = !gatewayOnline
        ? "网关离线"
        : loading
          ? "探测中"
          : getProbeLabel(healthCheckEnabled, probe);
    const proxyLabel = !gatewayOnline
        ? "-"
        : loading
          ? "-"
          : !healthCheckEnabled
            ? "未监测代理"
            : getProxyLabel(proxy);

    const tooltip = !gatewayOnline
        ? "网关未在线，无法读取节点健康状态"
        : !healthCheckEnabled
          ? "该路由未启用健康检查，节点不会被自动探测或从负载中摘除"
          : `主动探测 (健康检查): ${probeLabel}\n被动代理 (转发失败率): ${proxyLabel}`;

    return (
        <Tooltip side="top" content={<span className={styles.tooltipText}>{tooltip}</span>}>
            <button
                type="button"
                aria-label={`${address}, ${probeLabel}, ${proxyLabel}`}
                className={`${styles.nodeChip} ${NODE_TONE_CLASS[tone]}`}
            >
                <span className={styles.nodeTop}>
                    <span
                        className={[styles.nodeDot, DOT_TONE_CLASS[tone]]
                            .filter(Boolean)
                            .join(" ")}
                        aria-hidden="true"
                    />
                    <code className={styles.nodeAddr}>{address}</code>
                </span>
                <span className={styles.nodeSub}>
                    <span>{probeLabel}</span>
                    <span>·</span>
                    <span
                        className={
                            proxy === "Unhealthy" && gatewayOnline
                                ? styles.nodeSubAlert
                                : undefined
                        }
                    >
                        {proxyLabel}
                    </span>
                </span>
            </button>
        </Tooltip>
    );
});

interface ClusterHealthSummaryProps {
    total: number;
    healthy: number;
    unhealthy: number;
    unknown: number;
    healthCheckEnabled: boolean;
    healthCheckPath?: string | null;
    gatewayOnline?: boolean;
}

export const ClusterHealthSummary = memo(function ClusterHealthSummary({
    total,
    healthy,
    unhealthy,
    unknown,
    healthCheckEnabled,
    healthCheckPath,
    gatewayOnline = true,
}: ClusterHealthSummaryProps) {
    return (
        <div className={styles.clusterSummary}>
            {healthCheckEnabled ? (
                <Badge tone="neutral" variant="outline" size="sm" icon={<Icon icon={HeartCheckIcon} size={14} />}>
                    {healthCheckPath || "健康检查"}
                </Badge>
            ) : (
                <Badge tone="neutral" size="sm">
                    未启用健康检查
                </Badge>
            )}

            {!gatewayOnline ? (
                <Badge tone="neutral" variant="outline" size="sm">
                    网关离线
                </Badge>
            ) : healthCheckEnabled && total > 0 ? (
                unhealthy > 0 ? (
                    <Badge tone="danger" size="sm">
                        {unhealthy} 异常
                    </Badge>
                ) : unknown > 0 && healthy === 0 ? (
                    <Badge tone="warning" size="sm">
                        探测中
                    </Badge>
                ) : (
                    <Badge tone="success" size="sm">
                        全部健康
                    </Badge>
                )
            ) : null}
        </div>
    );
});

export default UpstreamNodeStatus;
