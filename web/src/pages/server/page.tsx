import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
    Add01Icon,
    ArrowRight01Icon,
    Cancel01Icon,
    CheckListIcon,
    Delete02Icon,
    Edit02Icon,
    FlashIcon,
    MoreVerticalIcon,
    PlayIcon,
    Refresh01Icon,
    Search01Icon,
    ServerStack01Icon,
    Shield01Icon,
} from "@hugeicons/core-free-icons";

import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { DropdownMenu, type DropdownItem } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon, StopGlyph } from "@/components/arc/lib/icons";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { SearchField } from "@/components/arc/search-field/search-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Switch } from "@/components/arc/switch/switch";
import {
    deleteServer,
    enableServer,
    getServers,
    onlineServer,
    reloadServer,
} from "@/services/ServerService";
import { useServerStore } from "@/store/server";
import pageStyles from "@/styles/page.module.css";
import { getClientIpSourceShortLabel, type Server } from "@/types";
import { toast } from "@/utils/toast";

import ServerDrawer from "./features/ServerDrawer";
import styles from "./server.module.css";

type StatusFilter = "all" | "online" | "offline";

const STATUS_OPTIONS = [
    { value: "all", label: "全部" },
    { value: "online", label: "在线" },
    { value: "offline", label: "离线" },
];

const ServerPage = memo(() => {
    const navigate = useNavigate();
    const { servers, setServers, loadingServers, setLoadingServers } = useServerStore();

    const [isLoading, setIsLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
    const [enabledOnly, setEnabledOnly] = useState(false);
    const [batchMode, setBatchMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [batchActing, setBatchActing] = useState(false);
    const [togglingOnlineIds, setTogglingOnlineIds] = useState<Record<string, boolean>>({});
    const [drawerState, setDrawerState] = useState<{
        open: boolean;
        mode: "create" | "edit";
        server: Server | null;
    }>({ open: false, mode: "create", server: null });
    const [deleteDialog, setDeleteDialog] = useState<{
        open: boolean;
        items: Server[];
    }>({ open: false, items: [] });
    const [deleting, setDeleting] = useState(false);

    const loadServers = useCallback(() => {
        setIsLoading(true);
        setLoadError(null);
        getServers()
            .then((res) => {
                if (res?.success === false) {
                    const msg = res.message || "获取服务列表失败，请稍后重试。";
                    setLoadError(msg);
                    toast.error(msg);
                    return;
                }
                setServers(res?.data ?? []);
            })
            .catch(() => {
                setLoadError("获取服务列表失败，请稍后重试。");
                toast.error("获取服务列表失败");
            })
            .finally(() => {
                setIsLoading(false);
            });
    }, [setServers]);

    useEffect(() => {
        loadServers();
    }, [loadServers, loadingServers]);

    const stats = useMemo(() => {
        const total = servers.length;
        const enabled = servers.filter((s) => s.enable).length;
        const online = servers.filter((s) => s.onLine).length;
        const offline = total - online;
        const onlinePercent = total ? Math.round((online / total) * 100) : 0;
        const httpsCount = servers.filter((s) => s.isHttps).length;
        const tunnelCount = servers.filter((s) => s.enableTunnel).length;

        return {
            total,
            enabled,
            online,
            offline,
            onlinePercent,
            httpsCount,
            tunnelCount,
        };
    }, [servers]);

    const filteredServers = useMemo(() => {
        const q = query.trim().toLowerCase();
        return servers
            .filter((server) => {
                if (statusFilter === "online" && !server.onLine) return false;
                if (statusFilter === "offline" && server.onLine) return false;
                if (enabledOnly && !server.enable) return false;
                if (!q) return true;

                const haystack = [server.name, server.description ?? "", String(server.listen)]
                    .join(" ")
                    .toLowerCase();
                return haystack.includes(q);
            })
            .sort((a, b) => {
                if (a.onLine !== b.onLine) return a.onLine ? -1 : 1;
                if (a.enable !== b.enable) return a.enable ? -1 : 1;
                return a.name.localeCompare(b.name, "zh-CN");
            });
    }, [enabledOnly, query, servers, statusFilter]);

    const selectableIds = useMemo(
        () => filteredServers.map((s) => s.id).filter((id): id is string => Boolean(id)),
        [filteredServers]
    );

    const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const selectedServers = useMemo(
        () => servers.filter((s) => s.id && selectedIdSet.has(s.id)),
        [selectedIdSet, servers]
    );

    const allSelected =
        selectableIds.length > 0 && selectableIds.every((id) => selectedIdSet.has(id));
    const someSelected =
        selectableIds.some((id) => selectedIdSet.has(id)) && !allSelected;

    useEffect(() => {
        if (!batchMode) return;
        const allowed = new Set(selectableIds);
        setSelectedIds((prev) => prev.filter((id) => allowed.has(id)));
    }, [batchMode, selectableIds]);

    const hasActiveFilters = Boolean(query.trim()) || statusFilter !== "all" || enabledOnly;

    const clearFilters = () => {
        setQuery("");
        setStatusFilter("all");
        setEnabledOnly(false);
    };

    const toggleBatchMode = () => {
        setBatchMode((prev) => {
            const next = !prev;
            if (!next) setSelectedIds([]);
            return next;
        });
    };

    const toggleSelected = (id: string) => {
        setSelectedIds((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
        );
    };

    const handleToggleOnline = async (server: Server) => {
        if (!server.id) return;
        const id = server.id;
        setTogglingOnlineIds((prev) => ({ ...prev, [id]: true }));
        try {
            const res = await onlineServer(id);
            if (res?.success === false) {
                toast.error(res.message || (server.onLine ? "停止服务失败" : "启动服务失败"));
                return;
            }
            toast.success(server.onLine ? `已停止「${server.name}」` : `已启动「${server.name}」`);
            loadServers();
        } catch {
            toast.error(server.onLine ? "停止服务失败" : "启动服务失败");
        } finally {
            setTogglingOnlineIds((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
            });
        }
    };

    const handleToggleEnable = async (server: Server) => {
        if (!server.id) return;
        try {
            const res = await enableServer(server.id);
            if (res?.success === false) {
                toast.error(res.message || "切换服务启用状态失败");
                return;
            }
            toast.success(server.enable ? `已禁用「${server.name}」` : `已启用「${server.name}」`);
            loadServers();
        } catch {
            toast.error("切换服务启用状态失败");
        }
    };

    const handleReload = async (server: Server) => {
        if (!server.id) return;
        try {
            const res = await reloadServer(server.id);
            if (res?.success === false) {
                toast.error(res.message || "刷新路由失败");
                return;
            }
            toast.success(`已刷新「${server.name}」路由`);
        } catch {
            toast.error("刷新路由失败");
        }
    };

    const runBatchAction = async (
        label: string,
        targets: Server[],
        action: (id: string) => Promise<{ success?: boolean; message?: string } | undefined>
    ) => {
        if (selectedIds.length === 0) {
            toast.error("请先选择服务");
            return;
        }
        const ids = targets.map((item) => item.id).filter((id): id is string => Boolean(id));
        if (ids.length === 0) {
            toast.info(`没有需要${label}的服务`);
            return;
        }

        setBatchActing(true);
        const failures: string[] = [];
        let successCount = 0;

        for (const item of targets) {
            if (!item.id) continue;
            try {
                const res = await action(item.id);
                if (res?.success === false) {
                    failures.push(item.name);
                } else {
                    successCount += 1;
                }
            } catch {
                failures.push(item.name);
            }
        }

        setBatchActing(false);
        setSelectedIds([]);
        loadServers();

        if (failures.length === 0) {
            toast.success(`${label}成功: ${successCount} 个`);
        } else {
            const preview = failures.slice(0, 3).join("、");
            toast.error(
                `${label}部分失败`,
                `成功 ${successCount} 个，失败 ${failures.length} 个 (${preview}${failures.length > 3 ? " 等" : ""})`
            );
        }
    };

    const handleConfirmDelete = async () => {
        const targets = deleteDialog.items.filter((item) => Boolean(item.id));
        if (targets.length === 0) {
            toast.error("服务 ID 无效");
            setDeleteDialog({ open: false, items: [] });
            return;
        }

        setDeleting(true);
        const failures: string[] = [];
        const succeededIds = new Set<string>();
        let successCount = 0;

        for (const item of targets) {
            try {
                const res = await deleteServer(item.id as string);
                if (res?.success === false) {
                    failures.push(item.name);
                } else {
                    succeededIds.add(item.id as string);
                    successCount += 1;
                }
            } catch {
                failures.push(item.name);
            }
        }

        setDeleting(false);
        setDeleteDialog({ open: false, items: [] });
        setSelectedIds((prev) => prev.filter((id) => !succeededIds.has(id)));
        loadServers();

        if (failures.length === 0) {
            toast.success(`已删除 ${successCount} 个服务`);
        } else {
            toast.error(
                "删除部分失败",
                `成功 ${successCount} 个，失败 ${failures.length} 个 (${failures.slice(0, 3).join("、")})`
            );
        }
    };

    const hostname = typeof window !== "undefined" ? window.location.hostname : "localhost";

    return (
        <div className={pageStyles.page}>
            <header className={pageStyles.header}>
                <div className={pageStyles.titleGroup}>
                    <h1 className={pageStyles.title}>服务管理</h1>
                    <p className={pageStyles.subtitle}>
                        创建、启停并监控您的反向代理与隧道监听节点
                    </p>
                </div>
                <div className={pageStyles.actions}>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={isLoading}
                        onClick={() => setLoadingServers(!loadingServers)}
                    >
                        <Icon icon={Refresh01Icon} size={14} />
                        刷新列表
                    </Button>
                    <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() =>
                            setDrawerState({ open: true, mode: "create", server: null })
                        }
                    >
                        <Icon icon={Add01Icon} size={14} />
                        新增服务
                    </Button>
                </div>
            </header>

            <section className={pageStyles.kpiGrid} aria-label="服务节点统计">
                <MetricCard
                    label="总节点"
                    value={stats.total}
                    context={`${stats.enabled} 个已启用`}
                />
                <MetricCard
                    label="在线节点"
                    value={stats.online}
                    context={`${stats.onlinePercent}% 在线 · ${stats.offline} 离线`}
                />
                <MetricCard
                    label="HTTPS 终端"
                    value={stats.httpsCount}
                    context={stats.httpsCount > 0 ? "TLS 监听已配置" : "暂无 TLS 节点"}
                />
                <MetricCard
                    label="隧道转发"
                    value={stats.tunnelCount}
                    context={stats.tunnelCount > 0 ? "已挂载穿透端点" : "未启用隧道"}
                />
            </section>

            {loadError ? (
                <Alert tone="danger" title="加载异常">
                    {loadError}
                </Alert>
            ) : null}

            <section className={styles.toolbarCard} aria-label="服务列表">
                <div className={styles.toolbarTop}>
                    <div className={styles.toolbarLeft}>
                        <div className={styles.searchWrap}>
                            <SearchField
                                label="搜索服务"
                                value={query}
                                onValueChange={setQuery}
                                placeholder="名称、描述或端口"
                            />
                        </div>

                        <SegmentedControl
                            label="运行状态筛选"
                            options={STATUS_OPTIONS}
                            value={statusFilter}
                            onValueChange={(next) => setStatusFilter(next as StatusFilter)}
                        />

                        <div className={styles.controlInline}>
                            <Switch
                                label="仅已启用"
                                checked={enabledOnly}
                                onCheckedChange={setEnabledOnly}
                            />
                        </div>
                    </div>

                    <div className={styles.toolbarRight}>
                        <Badge tone="neutral" size="md">
                            {filteredServers.length} / {servers.length}
                        </Badge>

                        {hasActiveFilters ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={clearFilters}
                            >
                                <Icon icon={Cancel01Icon} size={14} />
                                清除筛选
                            </Button>
                        ) : null}

                        <Button
                            type="button"
                            variant={batchMode ? "primary" : "secondary"}
                            size="sm"
                            onClick={toggleBatchMode}
                        >
                            <Icon icon={CheckListIcon} size={14} />
                            {batchMode ? "完成批量" : "批量模式"}
                        </Button>
                    </div>
                </div>

                {batchMode ? (
                    <div className={styles.batchBar}>
                        <div className={styles.batchLeft}>
                            <Checkbox
                                label="全选当前筛选结果"
                                checked={
                                    allSelected ? true : someSelected ? "indeterminate" : false
                                }
                                onCheckedChange={(checked) => {
                                    if (checked === "indeterminate") return;
                                    setSelectedIds(checked ? selectableIds : []);
                                }}
                                disabled={batchActing || selectableIds.length === 0}
                            />
                            <span className={styles.batchCount}>
                                已选 {selectedIds.length} / {selectableIds.length}
                            </span>
                            {selectedIds.length > 0 ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled={batchActing}
                                    onClick={() => setSelectedIds([])}
                                >
                                    清空
                                </Button>
                            ) : null}
                        </div>

                        <div className={styles.batchActions}>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedIds.length === 0 || batchActing}
                                onClick={() =>
                                    void runBatchAction(
                                        "启用",
                                        selectedServers.filter((s) => !s.enable),
                                        enableServer
                                    )
                                }
                            >
                                启用
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedIds.length === 0 || batchActing}
                                onClick={() =>
                                    void runBatchAction(
                                        "禁用",
                                        selectedServers.filter((s) => s.enable),
                                        enableServer
                                    )
                                }
                            >
                                禁用
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedIds.length === 0 || batchActing}
                                onClick={() =>
                                    void runBatchAction(
                                        "启动",
                                        selectedServers.filter((s) => !s.onLine),
                                        onlineServer
                                    )
                                }
                            >
                                启动
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedIds.length === 0 || batchActing}
                                onClick={() =>
                                    void runBatchAction(
                                        "停止",
                                        selectedServers.filter((s) => s.onLine),
                                        onlineServer
                                    )
                                }
                            >
                                停止
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedIds.length === 0 || batchActing}
                                onClick={() =>
                                    void runBatchAction("刷新路由", selectedServers, reloadServer)
                                }
                            >
                                刷新路由
                            </Button>
                            <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                disabled={selectedIds.length === 0 || deleting || batchActing}
                                onClick={() => setDeleteDialog({ open: true, items: selectedServers })}
                            >
                                删除
                            </Button>
                        </div>
                    </div>
                ) : null}

                <div className={styles.listBody}>
                    {isLoading && servers.length === 0 ? (
                        <div className={styles.loadingList}>
                            <Skeleton label="正在加载服务列表" lines={3} avatar />
                            <Skeleton label="正在加载服务列表" lines={2} avatar />
                            <Skeleton label="正在加载服务列表" lines={2} avatar />
                        </div>
                    ) : servers.length === 0 ? (
                        <div className={styles.emptyWrap}>
                            <EmptyState
                                icon={<Icon icon={ServerStack01Icon} size={20} />}
                                title="还没有服务节点"
                                description="创建第一个反向代理监听节点，开始配置域名路由与安全策略。"
                                action={
                                    <Button
                                        type="button"
                                        variant="primary"
                                        size="sm"
                                        onClick={() =>
                                            setDrawerState({
                                                open: true,
                                                mode: "create",
                                                server: null,
                                            })
                                        }
                                    >
                                        <Icon icon={Add01Icon} size={14} />
                                        新增服务
                                    </Button>
                                }
                            />
                        </div>
                    ) : filteredServers.length === 0 ? (
                        <div className={styles.emptyWrap}>
                            <EmptyState
                                icon={<Icon icon={Search01Icon} size={20} />}
                                title="没有匹配的服务"
                                description="请尝试调整搜索关键词或清除当前筛选条件。"
                                action={
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        onClick={clearFilters}
                                    >
                                        清除筛选
                                    </Button>
                                }
                            />
                        </div>
                    ) : (
                        filteredServers.map((server) => {
                            const selected = Boolean(server.id && selectedIdSet.has(server.id));
                            const toggling = Boolean(server.id && togglingOnlineIds[server.id]);
                            const stateMismatch =
                                (server.enable && !server.onLine) ||
                                (!server.enable && server.onLine);
                            const endpoint = `${server.isHttps ? "https" : "http"}://${hostname}:${server.listen}`;

                            const menuItems: DropdownItem[] = [
                                {
                                    label: "编辑配置",
                                    icon: <Icon icon={Edit02Icon} size={14} />,
                                    onSelect: () =>
                                        setDrawerState({
                                            open: true,
                                            mode: "edit",
                                            server,
                                        }),
                                },
                                {
                                    label: server.enable ? "禁用服务" : "启用服务",
                                    icon: <Icon icon={Shield01Icon} size={14} />,
                                    disabled: !server.id,
                                    onSelect: () => void handleToggleEnable(server),
                                },
                                {
                                    label: "刷新路由",
                                    icon: <Icon icon={FlashIcon} size={14} />,
                                    disabled: !server.id,
                                    separatorBefore: true,
                                    onSelect: () => void handleReload(server),
                                },
                                {
                                    label: "删除",
                                    icon: <Icon icon={Delete02Icon} size={14} />,
                                    destructive: true,
                                    disabled: !server.id,
                                    separatorBefore: true,
                                    onSelect: () =>
                                        setDeleteDialog({ open: true, items: [server] }),
                                },
                            ];

                            return (
                                <article
                                    key={server.id ?? `${server.name}-${server.listen}`}
                                    className={[
                                        styles.serverRow,
                                        selected ? styles.serverRowSelected : "",
                                        !server.enable ? styles.serverRowDisabled : "",
                                    ]
                                        .filter(Boolean)
                                        .join(" ")}
                                >
                                    <div className={styles.rowMain}>
                                        {batchMode ? (
                                            <div className={styles.rowCheckbox}>
                                                <Checkbox
                                                    aria-label={`选择服务 ${server.name}`}
                                                    checked={selected}
                                                    disabled={!server.id || batchActing}
                                                    onCheckedChange={() => {
                                                        if (server.id) toggleSelected(server.id);
                                                    }}
                                                />
                                            </div>
                                        ) : null}

                                        <div
                                            className={[
                                                styles.rowIcon,
                                                server.onLine ? styles.rowIconOnline : "",
                                            ]
                                                .filter(Boolean)
                                                .join(" ")}
                                            aria-hidden="true"
                                        >
                                            <Icon icon={ServerStack01Icon} size={18} />
                                        </div>

                                        <div className={styles.rowContent}>
                                            <div className={styles.rowHead}>
                                                <button
                                                    type="button"
                                                    className={styles.serverNameBtn}
                                                    disabled={!server.id || batchMode}
                                                    onClick={() => {
                                                        if (server.id) navigate(`/server/${server.id}`);
                                                    }}
                                                >
                                                    {server.name}
                                                </button>
                                                <StatusDot
                                                    status={server.onLine ? "online" : "offline"}
                                                    label={server.onLine ? "在线" : "离线"}
                                                    size="sm"
                                                />
                                                <Badge
                                                    tone={server.enable ? "success" : "neutral"}
                                                    size="sm"
                                                >
                                                    {server.enable ? "已启用" : "已禁用"}
                                                </Badge>
                                                {stateMismatch ? (
                                                    <Badge tone="warning" size="sm">
                                                        {server.enable && !server.onLine
                                                            ? "已启用未运行"
                                                            : "已禁用仍在运行"}
                                                    </Badge>
                                                ) : null}
                                            </div>

                                            <p className={styles.serverDesc}>
                                                {server.description ||
                                                    "暂无描述信息，点击进入路由管理以配置域名与转发规则。"}
                                            </p>

                                            <div className={styles.metaRow}>
                                                <span className={styles.endpointGroup}>
                                                    <Badge tone="neutral" variant="outline" size="sm">
                                                        <span className={`${pageStyles.mono} ${pageStyles.tabular}`}>
                                                            :{server.listen}
                                                        </span>
                                                    </Badge>
                                                    <CopyButton
                                                        value={endpoint}
                                                        label={`复制 ${endpoint}`}
                                                        iconOnly
                                                        variant="plain"
                                                    />
                                                </span>

                                                <Badge
                                                    tone={server.isHttps ? "info" : "neutral"}
                                                    size="sm"
                                                >
                                                    {server.isHttps ? "HTTPS" : "HTTP"}
                                                </Badge>

                                                <Badge tone="neutral" size="sm">
                                                    IP: {getClientIpSourceShortLabel(server.clientIpSource)}
                                                </Badge>

                                                {server.redirectHttps ? (
                                                    <Badge color="sky" size="sm">
                                                        强制 HTTPS
                                                    </Badge>
                                                ) : null}
                                                {server.staticCompress ? (
                                                    <Badge color="teal" size="sm">
                                                        静态压缩
                                                    </Badge>
                                                ) : null}
                                                {server.enableBlacklist ? (
                                                    <Badge tone="danger" size="sm">
                                                        黑名单
                                                    </Badge>
                                                ) : null}
                                                {server.enableWhitelist ? (
                                                    <Badge tone="success" size="sm">
                                                        白名单
                                                    </Badge>
                                                ) : null}
                                                {server.enableTunnel ? (
                                                    <Badge color="violet" size="sm">
                                                        隧道
                                                    </Badge>
                                                ) : null}
                                                {server.enableRequestFailover ? (
                                                    <Badge color="amber" size="sm">
                                                        故障转移
                                                    </Badge>
                                                ) : null}
                                            </div>
                                        </div>
                                    </div>

                                    {batchMode ? null : (
                                        <div className={styles.rowActions}>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                disabled={!server.id}
                                                onClick={() => {
                                                    if (server.id) navigate(`/server/${server.id}`);
                                                }}
                                            >
                                                路由管理
                                                <Icon icon={ArrowRight01Icon} size={14} />
                                            </Button>

                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                disabled={!server.id}
                                                loading={toggling}
                                                onClick={() => void handleToggleOnline(server)}
                                            >
                                                {server.onLine ? (
                                                    <>
                                                        <Icon icon={StopGlyph} size={14} />
                                                        停止
                                                    </>
                                                ) : (
                                                    <>
                                                        <Icon icon={PlayIcon} size={14} />
                                                        启动
                                                    </>
                                                )}
                                            </Button>

                                            <DropdownMenu
                                                label="更多"
                                                icon={<Icon icon={MoreVerticalIcon} size={14} />}
                                                items={menuItems}
                                            />
                                        </div>
                                    )}
                                </article>
                            );
                        })
                    )}
                </div>
            </section>

            <ServerDrawer
                open={drawerState.open}
                mode={drawerState.mode}
                server={drawerState.server}
                onOpenChange={(open) =>
                    setDrawerState((prev) => ({ ...prev, open }))
                }
                onSaved={loadServers}
            />

            <Dialog
                open={deleteDialog.open}
                onOpenChange={(open) => {
                    if (!open && !deleting) {
                        setDeleteDialog({ open: false, items: [] });
                    }
                }}
            >
                <DialogContent
                    title="确认删除服务"
                    description="此操作将永久删除所选服务节点配置，无法撤销。"
                >
                    <div className={styles.dialogBody}>
                        {deleteDialog.items.length > 0 ? (
                            <div className={styles.deleteList}>
                                <span className={styles.deleteListLabel}>
                                    待删除 ({deleteDialog.items.length})
                                </span>
                                {deleteDialog.items.slice(0, 5).map((item) => (
                                    <div
                                        key={item.id ?? `${item.name}-${item.listen}`}
                                        className={styles.deleteItem}
                                    >
                                        <div className={styles.deleteItemInfo}>
                                            <span className={styles.deleteItemName}>
                                                {item.name}
                                            </span>
                                            <span className={styles.deleteItemMeta}>
                                                :{item.listen}
                                            </span>
                                        </div>
                                        <Badge
                                            tone={item.enable ? "success" : "neutral"}
                                            size="sm"
                                        >
                                            {item.enable ? "已启用" : "已禁用"}
                                        </Badge>
                                    </div>
                                ))}
                                {deleteDialog.items.length > 5 ? (
                                    <span className={styles.deleteItemMeta}>
                                        以及另外 {deleteDialog.items.length - 5} 个服务
                                    </span>
                                ) : null}
                            </div>
                        ) : null}

                        <div className={styles.dialogFooter}>
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={deleting}
                                onClick={() => setDeleteDialog({ open: false, items: [] })}
                            >
                                取消
                            </Button>
                            <Button
                                type="button"
                                variant="danger"
                                loading={deleting}
                                onClick={() => void handleConfirmDelete()}
                            >
                                确认删除
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
});

ServerPage.displayName = "ServerPage";

export default ServerPage;
