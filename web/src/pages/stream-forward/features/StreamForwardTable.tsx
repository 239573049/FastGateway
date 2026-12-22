import {
    Network,
    Play,
    RotateCcw,
    RefreshCw,
    Settings,
    Shield,
    Square,
    Trash2,
} from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import pageStyles from "@/styles/page.module.css";
import type { StreamForward } from "@/types";
import { message } from "@/utils/toast";
import { lbLabel, protocolColor, protocolLabel } from "../utils";
import styles from "../stream-forward.module.css";

interface StreamForwardTableProps {
    items: StreamForward[];
    totalCount: number;
    loading: boolean;
    hasFilters: boolean;
    togglingIds: Record<string, boolean>;
    busyIds: Record<string, boolean>;
    onClearFilters: () => void;
    onCreateClick: () => void;
    onToggleOnline: (item: StreamForward) => void;
    onEdit: (item: StreamForward) => void;
    onToggleEnable: (item: StreamForward) => void;
    onReloadRule: (item: StreamForward) => void;
    onDelete: (item: StreamForward) => void;
}

export default function StreamForwardTable({
    items,
    totalCount,
    loading,
    hasFilters,
    togglingIds,
    busyIds,
    onClearFilters,
    onCreateClick,
    onToggleOnline,
    onEdit,
    onToggleEnable,
    onReloadRule,
    onDelete,
}: StreamForwardTableProps) {
    return (
        <>
            <div className={styles.tableHeaderMeta}>
                <span>按运行状态与规则名称排序</span>
                <span className={pageStyles.tabular}>
                    当前展示 {items.length} / {totalCount} 条规则
                </span>
            </div>

            {loading && totalCount === 0 ? (
                <div className={styles.skeletonBody}>
                    <Skeleton lines={5} label="正在加载端口转发规则" />
                </div>
            ) : items.length === 0 ? (
                <div className={styles.emptyBody}>
                    {hasFilters && totalCount > 0 ? (
                        <EmptyState
                            title="没有匹配的转发规则"
                            description="请尝试调整搜索关键词、状态或协议筛选条件。"
                            icon={<RotateCcw size={20} />}
                            action={
                                <Button variant="secondary" size="sm" onClick={onClearFilters}>
                                    清除筛选
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="还没有端口转发规则"
                            description="点击新增转发创建第一条 TCP/UDP 四层直通转发规则。"
                            icon={<Network size={20} />}
                            action={
                                <Button variant="primary" size="sm" onClick={onCreateClick}>
                                    新增转发
                                </Button>
                            }
                        />
                    )}
                </div>
            ) : (
                <div className={pageStyles.tableScroll}>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                <th>规则</th>
                                <th>状态</th>
                                <th>协议与监听</th>
                                <th>上游节点与策略</th>
                                <th>实时连接</th>
                                <th className={styles.alignRight}>操作</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item) => {
                                const id = item.id ?? "";
                                const toggling = Boolean(id && togglingIds[id]);
                                const busy = Boolean(id && busyIds[id]);
                                const listenText = `${item.listenAddress}:${item.listenPort}`;
                                const preview = item.upStreams.slice(0, 2);
                                const remaining = item.upStreams.length - preview.length;

                                return (
                                    <tr
                                        key={id || item.name}
                                        className={!item.enable ? styles.rowDisabled : undefined}
                                    >
                                        <td>
                                            <div className={styles.ruleCell}>
                                                <div className={styles.ruleNameRow}>
                                                    <span className={styles.ruleName}>{item.name}</span>
                                                </div>
                                                <p className={styles.ruleDesc}>
                                                    {item.description || "四层端口直通转发通道"}
                                                </p>
                                            </div>
                                        </td>
                                        <td>
                                            <div className={styles.statusCell}>
                                                <StatusDot
                                                    status={item.onLine ? "online" : "offline"}
                                                    label={item.onLine ? "转发中" : "已停止"}
                                                    size="sm"
                                                />
                                                <Badge
                                                    tone={item.enable ? "success" : "neutral"}
                                                    size="sm"
                                                >
                                                    {item.enable ? "已启用" : "已禁用"}
                                                </Badge>
                                            </div>
                                        </td>
                                        <td>
                                            <div className={styles.statusCell}>
                                                <Badge
                                                    color={protocolColor(item.protocol)}
                                                    size="sm"
                                                >
                                                    {protocolLabel(item.protocol)}
                                                </Badge>
                                                <div className={styles.listenCell}>
                                                    <span className={styles.listenAddr}>{listenText}</span>
                                                    <CopyButton
                                                        value={listenText}
                                                        label={`复制 ${listenText}`}
                                                        iconOnly
                                                        variant="plain"
                                                        onCopied={() =>
                                                            message.success("已复制监听地址")
                                                        }
                                                    />
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className={styles.upstreamCell}>
                                                <div className={styles.upstreamPreview}>
                                                    {preview.map((u, idx) => (
                                                        <span
                                                            key={`${u.host}:${u.port}-${idx}`}
                                                            className={styles.upstreamChip}
                                                        >
                                                            <span>
                                                                {u.host}:{u.port}
                                                            </span>
                                                            <span className={styles.upstreamWeight}>
                                                                (w:{u.weight})
                                                            </span>
                                                        </span>
                                                    ))}
                                                    {remaining > 0 ? (
                                                        <Badge tone="neutral" size="sm">
                                                            +{remaining}
                                                        </Badge>
                                                    ) : null}
                                                </div>
                                                <div className={styles.policyBadges}>
                                                    <Badge tone="neutral" outline size="sm">
                                                        {lbLabel(item.loadBalancing)}
                                                    </Badge>
                                                    {item.enableBlacklist ? (
                                                        <Badge tone="warning" size="sm">
                                                            黑名单
                                                        </Badge>
                                                    ) : null}
                                                    {item.enableWhitelist ? (
                                                        <Badge tone="info" size="sm">
                                                            白名单
                                                        </Badge>
                                                    ) : null}
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className={styles.metricsCell}>
                                                {item.onLine ? (
                                                    <>
                                                        <span className={styles.metricLine}>
                                                            TCP {item.activeConnections}
                                                        </span>
                                                        <span className={styles.metricMuted}>
                                                            UDP {item.udpSessions}
                                                        </span>
                                                    </>
                                                ) : (
                                                    <span className={styles.metricMuted}>未运行</span>
                                                )}
                                            </div>
                                        </td>
                                        <td className={styles.alignRight}>
                                            <div className={styles.rowActions}>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    loading={toggling}
                                                    disabled={!id || busy}
                                                    onClick={() => onToggleOnline(item)}
                                                >
                                                    {item.onLine ? (
                                                        <>
                                                            <Square
                                                                size={13}
                                                                className={styles.iconInline}
                                                            />
                                                            停止
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Play
                                                                size={13}
                                                                className={styles.iconInline}
                                                            />
                                                            启动
                                                        </>
                                                    )}
                                                </Button>

                                                <DropdownMenu
                                                    label="更多"
                                                    items={[
                                                        {
                                                            label: "编辑配置",
                                                            icon: <Settings size={14} />,
                                                            onSelect: () => onEdit(item),
                                                        },
                                                        {
                                                            label: item.enable ? "禁用" : "启用",
                                                            icon: <Shield size={14} />,
                                                            disabled: !id || busy || toggling,
                                                            onSelect: () => onToggleEnable(item),
                                                        },
                                                        {
                                                            label: "重载规则",
                                                            icon: <RefreshCw size={14} />,
                                                            disabled: !id || busy || toggling,
                                                            onSelect: () => onReloadRule(item),
                                                        },
                                                        {
                                                            label: "删除",
                                                            icon: <Trash2 size={14} />,
                                                            destructive: true,
                                                            separatorBefore: true,
                                                            disabled: !id || busy || toggling,
                                                            onSelect: () => onDelete(item),
                                                        },
                                                    ]}
                                                />
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
}
