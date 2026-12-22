import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { SearchField } from "@/components/arc/search-field/search-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import {
    deleteStreamForward,
    enableStreamForward,
    getStreamForwards,
    onlineStreamForward,
    reloadStreamForward,
} from "@/services/StreamForwardService";
import pageStyles from "@/styles/page.module.css";
import { StreamProtocol, type StreamForward } from "@/types";
import { message } from "@/utils/toast";
import StreamForwardDrawer from "./features/StreamForwardDrawer";
import StreamForwardTable from "./features/StreamForwardTable";
import {
    protocolLabel,
    type StreamProtocolFilter,
    type StreamStatusFilter,
} from "./utils";
import styles from "./stream-forward.module.css";

const STATUS_OPTIONS = [
    { value: "all", label: "全部" },
    { value: "online", label: "转发中" },
    { value: "offline", label: "已停止" },
];

const PROTOCOL_OPTIONS = [
    { value: "all", label: "全部" },
    { value: "tcp", label: "TCP" },
    { value: "udp", label: "UDP" },
    { value: "both", label: "TCP+UDP" },
];

export default function StreamForwardPage() {
    const [items, setItems] = useState<StreamForward[]>([]);
    const [loading, setLoading] = useState(false);

    const [query, setQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState<StreamStatusFilter>("all");
    const [protocolFilter, setProtocolFilter] = useState<StreamProtocolFilter>("all");

    const [drawerOpen, setDrawerOpen] = useState(false);
    const [editing, setEditing] = useState<StreamForward | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<StreamForward | null>(null);
    const [deleting, setDeleting] = useState(false);

    const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
    const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const res = await getStreamForwards();
            if (res?.success === false) {
                message.error(res.message || "获取端口转发列表失败");
                return;
            }
            setItems((res?.data ?? []) as StreamForward[]);
        } catch {
            message.error("获取端口转发列表失败");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const filteredItems = useMemo(() => {
        const q = query.trim().toLowerCase();
        return items
            .filter((item) => {
                if (statusFilter === "online" && !item.onLine) return false;
                if (statusFilter === "offline" && item.onLine) return false;

                if (protocolFilter === "tcp" && item.protocol !== StreamProtocol.Tcp) return false;
                if (protocolFilter === "udp" && item.protocol !== StreamProtocol.Udp) return false;
                if (protocolFilter === "both" && item.protocol !== StreamProtocol.Both) return false;

                if (!q) return true;
                const upstreamText = (item.upStreams ?? [])
                    .map((u) => `${u.host}:${u.port}`)
                    .join(" ");
                const haystack = [
                    item.name,
                    item.description ?? "",
                    `${item.listenAddress}:${item.listenPort}`,
                    String(item.listenPort),
                    upstreamText,
                ]
                    .join(" ")
                    .toLowerCase();
                return haystack.includes(q);
            })
            .sort((a, b) => {
                if (a.onLine !== b.onLine) return a.onLine ? -1 : 1;
                return a.name.localeCompare(b.name, "zh-CN");
            });
    }, [items, protocolFilter, query, statusFilter]);

    const stats = useMemo(() => {
        const total = items.length;
        const onlineItems = items.filter((item) => item.onLine);
        const onlineCount = onlineItems.length;
        const tcpConnections = onlineItems.reduce(
            (sum, item) => sum + (item.activeConnections || 0),
            0
        );
        const udpSessions = onlineItems.reduce((sum, item) => sum + (item.udpSessions || 0), 0);
        return { total, onlineCount, tcpConnections, udpSessions };
    }, [items]);

    const hasFilters = Boolean(
        query.trim() || statusFilter !== "all" || protocolFilter !== "all"
    );

    const clearFilters = useCallback(() => {
        setQuery("");
        setStatusFilter("all");
        setProtocolFilter("all");
    }, []);

    const handleToggleOnline = useCallback(
        async (item: StreamForward) => {
            if (!item.id) return;
            const id = item.id;
            setTogglingIds((prev) => ({ ...prev, [id]: true }));
            try {
                const res = await onlineStreamForward(id);
                if (res && res.success === false) {
                    message.error(res.message || "切换运行状态失败");
                    return;
                }
                message.success(item.onLine ? "已停止转发规则" : "已启动转发规则");
                await loadData();
            } catch {
                message.error("切换运行状态失败");
            } finally {
                setTogglingIds((prev) => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
        },
        [loadData]
    );

    const handleToggleEnable = useCallback(
        async (item: StreamForward) => {
            if (!item.id) return;
            const id = item.id;
            setBusyIds((prev) => ({ ...prev, [id]: true }));
            try {
                const res = await enableStreamForward(id);
                if (res && res.success === false) {
                    message.error(res.message || "更新启用状态失败");
                    return;
                }
                message.success(item.enable ? "已禁用规则" : "已启用规则");
                await loadData();
            } catch {
                message.error("更新启用状态失败");
            } finally {
                setBusyIds((prev) => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
        },
        [loadData]
    );

    const handleReloadRule = useCallback(
        async (item: StreamForward) => {
            if (!item.id) return;
            const id = item.id;
            setBusyIds((prev) => ({ ...prev, [id]: true }));
            try {
                const res = await reloadStreamForward(id);
                if (res && res.success === false) {
                    message.error(res.message || "重载规则失败");
                    return;
                }
                message.success("规则已重载");
                await loadData();
            } catch {
                message.error("重载规则失败");
            } finally {
                setBusyIds((prev) => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
        },
        [loadData]
    );

    const handleConfirmDelete = useCallback(async () => {
        if (!deleteTarget?.id) return;
        setDeleting(true);
        try {
            const res = await deleteStreamForward(deleteTarget.id);
            if (res && res.success === false) {
                message.error(res.message || "删除失败");
                return;
            }
            message.success("已删除转发规则");
            setDeleteTarget(null);
            await loadData();
        } catch {
            message.error("删除失败");
        } finally {
            setDeleting(false);
        }
    }, [deleteTarget, loadData]);

    return (
        <div className={pageStyles.page}>
            <header className={pageStyles.header}>
                <div className={pageStyles.titleGroup}>
                    <h1 className={pageStyles.title}>端口转发</h1>
                    <p className={pageStyles.subtitle}>
                        配置 TCP/UDP 四层端口转发，将监听端口流量裸转发至上游目标节点。
                    </p>
                </div>

                <div className={pageStyles.actions}>
                    <Button
                        variant="secondary"
                        onClick={loadData}
                        loading={loading && items.length > 0}
                    >
                        <RefreshCw size={15} className={styles.iconInline} />
                        刷新
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => {
                            setEditing(null);
                            setDrawerOpen(true);
                        }}
                    >
                        <Plus size={15} className={styles.iconInline} />
                        新增转发
                    </Button>
                </div>
            </header>

            <section className={pageStyles.kpiGrid} aria-label="端口转发统计概览">
                <MetricCard
                    label="转发规则总数"
                    value={stats.total}
                    context="已配置的全部四层规则"
                />
                <MetricCard
                    label="运行中规则"
                    value={stats.onlineCount}
                    context="当前处于监听转发状态"
                />
                <MetricCard
                    label="当前 TCP 连接总数"
                    value={stats.tcpConnections}
                    context="运行中规则活跃连接合计"
                />
                <MetricCard
                    label="当前 UDP 会话总数"
                    value={stats.udpSessions}
                    context="运行中规则活跃 UDP 会话合计"
                />
            </section>

            <section className={pageStyles.tableCard} aria-label="端口转发规则列表">
                <div className={styles.toolbarCard}>
                    <div className={styles.toolbarLeft}>
                        <div className={styles.searchWrap}>
                            <SearchField
                                label="搜索规则、端口或上游"
                                value={query}
                                onValueChange={setQuery}
                                placeholder="名称、描述、端口或 host:port"
                            />
                        </div>

                        <div className={styles.filterField}>
                            <span className={styles.filterLabel}>运行状态</span>
                            <SegmentedControl
                                label="按运行状态筛选"
                                options={STATUS_OPTIONS}
                                value={statusFilter}
                                onValueChange={(next) =>
                                    setStatusFilter(next as StreamStatusFilter)
                                }
                            />
                        </div>

                        <div className={styles.filterField}>
                            <span className={styles.filterLabel}>协议</span>
                            <SegmentedControl
                                label="按协议筛选"
                                options={PROTOCOL_OPTIONS}
                                value={protocolFilter}
                                onValueChange={(next) =>
                                    setProtocolFilter(next as StreamProtocolFilter)
                                }
                            />
                        </div>
                    </div>

                    {hasFilters ? (
                        <div className={styles.toolbarRight}>
                            <Button variant="ghost" size="sm" onClick={clearFilters}>
                                清除筛选
                            </Button>
                        </div>
                    ) : null}
                </div>

                <StreamForwardTable
                    items={filteredItems}
                    totalCount={items.length}
                    loading={loading}
                    hasFilters={hasFilters}
                    togglingIds={togglingIds}
                    busyIds={busyIds}
                    onClearFilters={clearFilters}
                    onCreateClick={() => {
                        setEditing(null);
                        setDrawerOpen(true);
                    }}
                    onToggleOnline={handleToggleOnline}
                    onEdit={(item) => {
                        setEditing(item);
                        setDrawerOpen(true);
                    }}
                    onToggleEnable={handleToggleEnable}
                    onReloadRule={handleReloadRule}
                    onDelete={(item) => setDeleteTarget(item)}
                />
            </section>

            <StreamForwardDrawer
                open={drawerOpen}
                streamForward={editing}
                onClose={() => setDrawerOpen(false)}
                onSaved={() => {
                    setDrawerOpen(false);
                    loadData();
                }}
            />

            <Dialog
                open={Boolean(deleteTarget)}
                onOpenChange={(next) => !next && !deleting && setDeleteTarget(null)}
            >
                <DialogContent
                    title="确认删除端口转发？"
                    description="此操作将停止监听并删除该转发规则，无法恢复。"
                    className={styles.dialogMedium}
                >
                    <div className={styles.dialogBody}>
                        {deleteTarget ? (
                            <div className={styles.summaryBox}>
                                <span className={styles.summaryLabel}>规则名称</span>
                                <span className={styles.summaryValue}>{deleteTarget.name}</span>
                                <span className={styles.summarySub}>
                                    {protocolLabel(deleteTarget.protocol)}{" "}
                                    {deleteTarget.listenAddress}:{deleteTarget.listenPort}
                                </span>
                            </div>
                        ) : null}

                        <div className={pageStyles.dialogFooter}>
                            <Button
                                variant="secondary"
                                onClick={() => setDeleteTarget(null)}
                                disabled={deleting}
                            >
                                取消
                            </Button>
                            <Button
                                variant="danger"
                                onClick={handleConfirmDelete}
                                loading={deleting}
                            >
                                确认删除
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
