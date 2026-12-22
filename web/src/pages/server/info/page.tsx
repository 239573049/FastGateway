import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
    Add01Icon,
    ArrowLeft01Icon,
    Cancel01Icon,
    CheckListIcon,
    Delete02Icon,
    Edit02Icon,
    File01Icon,
    FlashIcon,
    HeartCheckIcon,
    InformationCircleIcon,
    Layers01Icon,
    PowerIcon,
    Refresh01Icon,
    Route01Icon,
    Search01Icon,
    ServerStack01Icon,
    Shield01Icon,
} from "@hugeicons/core-free-icons";

import { Alert } from "@/components/arc/alert/alert";
import { Badge, type BadgeColor } from "@/components/arc/badge/badge";
import { Breadcrumb } from "@/components/arc/breadcrumb/breadcrumb";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { ChipGroup } from "@/components/arc/chip-group/chip-group";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/arc/lib/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { SearchField } from "@/components/arc/search-field/search-field";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Switch } from "@/components/arc/switch/switch";
import {
    deleteDomain,
    enableService,
    getDomains,
} from "@/services/DomainNameService";
import { getServerHealth, getServers, reloadServer } from "@/services/ServerService";
import { useDomainStore, useRouteStore, useServerStore } from "@/store/server";
import pageStyles from "@/styles/page.module.css";
import {
    ServiceType,
    type ClusterHealth,
    type DomainName,
    type ServerHealthSnapshot,
} from "@/types";
import { toast } from "@/utils/toast";

import RouteDrawer from "./features/RouteDrawer";
import { TrafficPipelineVisualizer } from "./features/TrafficPipelineVisualizer";
import UpstreamNodeStatus, { ClusterHealthSummary } from "./features/UpstreamNodeStatus";
import {
    computeEffectiveHealth,
    getClusterHealthMap,
    parseDestinationHealth,
    takeDestination,
} from "./health";
import styles from "./info.module.css";

function getServiceMeta(type: ServiceType): {
    label: string;
    color: BadgeColor;
    icon: typeof ServerStack01Icon;
} {
    switch (type) {
        case ServiceType.Service:
            return { label: "单一服务", color: "sky", icon: ServerStack01Icon };
        case ServiceType.ServiceCluster:
            return { label: "服务集群", color: "teal", icon: Layers01Icon };
        case ServiceType.StaticFile:
            return { label: "静态文件", color: "amber", icon: File01Icon };
        default:
            return { label: "未知类型", color: "violet", icon: InformationCircleIcon };
    }
}

function ClusterNodesBlock({
    item,
    cluster,
    gatewayOnline,
    healthLoading,
    hasHealth,
}: {
    item: DomainName;
    cluster: ClusterHealth | undefined;
    gatewayOnline: boolean;
    healthLoading: boolean;
    hasHealth: boolean;
}) {
    const used = new Set<string>();
    const nodes = (item.upStreams ?? []).map((upstream) => {
        const destination = takeDestination(cluster, upstream.service, used);
        const probe = parseDestinationHealth(destination?.health?.active);
        const proxy = parseDestinationHealth(destination?.health?.passive);
        return {
            service: upstream.service,
            weight: upstream.weight,
            destination,
            effective: computeEffectiveHealth(probe, proxy),
        };
    });

    const healthCheckEnabled =
        item.enableHealthCheck || Boolean(cluster?.healthCheck?.enabled);
    const healthy = nodes.filter((node) => node.effective === "Healthy").length;
    const unhealthy = nodes.filter((node) => node.effective === "Unhealthy").length;
    const unknown = nodes.length - healthy - unhealthy;

    return (
        <div className={styles.routeTargets}>
            <div className={styles.clusterHeader}>
                <span className={styles.metaLabel}>集群节点 ({nodes.length})</span>
                <ClusterHealthSummary
                    total={nodes.length}
                    healthy={healthy}
                    unhealthy={unhealthy}
                    unknown={unknown}
                    healthCheckEnabled={healthCheckEnabled}
                    healthCheckPath={cluster?.healthCheck?.path ?? item.healthCheckPath}
                    gatewayOnline={gatewayOnline}
                />
            </div>
            <div className={styles.nodesWrap}>
                {nodes.map((node, index) => (
                    <UpstreamNodeStatus
                        key={`${node.service}-${index}`}
                        address={
                            node.weight && node.weight !== 1
                                ? `${node.service} (×${node.weight})`
                                : node.service
                        }
                        destination={node.destination}
                        healthCheckEnabled={healthCheckEnabled}
                        gatewayOnline={gatewayOnline}
                        loading={healthLoading && !hasHealth}
                    />
                ))}
            </div>
        </div>
    );
}

const ServerInfoPage = memo(() => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();

    const { servers, setServers } = useServerStore();
    const { domains: storeDomains, setDomains, loadingDomains, setLoadingDomains } =
        useDomainStore();
    const { loading: reloading, setLoading: setReloading } = useRouteStore();

    const domains = storeDomains as DomainName[];

    const [health, setHealth] = useState<ServerHealthSnapshot | null>(null);
    const [healthLoading, setHealthLoading] = useState(false);
    const [healthError, setHealthError] = useState<string | null>(null);
    const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

    const [isLoadingDomains, setIsLoadingDomains] = useState(false);
    const [domainsError, setDomainsError] = useState<string | null>(null);
    const healthSeqRef = useRef(0);
    const domainsSeqRef = useRef(0);

    const [query, setQuery] = useState("");
    const [enabledOnly, setEnabledOnly] = useState(false);
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [batchMode, setBatchMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [batchActing, setBatchActing] = useState(false);
    const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});

    const [drawerState, setDrawerState] = useState<{
        open: boolean;
        mode: "create" | "edit";
        domain: DomainName | null;
    }>({ open: false, mode: "create", domain: null });

    const [deleteDialog, setDeleteDialog] = useState<{
        open: boolean;
        items: DomainName[];
    }>({ open: false, items: [] });
    const [deleting, setDeleting] = useState(false);

    const currentServer = useMemo(
        () => servers.find((s) => s.id === id),
        [servers, id]
    );

    // Ensure currentServer metadata is available when opening the detail route directly.
    useEffect(() => {
        if (!id || currentServer) return;
        let cancelled = false;
        getServers()
            .then((res) => {
                if (!cancelled && res?.success !== false && res?.data) {
                    setServers(res.data);
                }
            })
            .catch(() => {
                // Non-blocking fallback; page still loads routes by id.
            });
        return () => {
            cancelled = true;
        };
    }, [currentServer, id, setServers]);

    // Clear stale route/health state whenever the active server ID changes.
    useEffect(() => {
        healthSeqRef.current += 1;
        domainsSeqRef.current += 1;
        setDomains([]);
        setDomainsError(null);
        setHealth(null);
        setHealthError(null);
        setLastCheckedAt(null);
        setSelectedIds([]);
    }, [id, setDomains]);

    const loadHealth = useCallback(() => {
        if (!id) return;
        const seq = ++healthSeqRef.current;
        setHealthLoading(true);
        getServerHealth(id)
            .then((res) => {
                if (seq !== healthSeqRef.current) return;
                if (res?.success === false) {
                    setHealthError(res.message || "无法获取最新健康快照，将在页面可见时自动重试。");
                    return;
                }
                setHealth(res?.data ?? null);
                setHealthError(null);
                setLastCheckedAt(Date.now());
            })
            .catch(() => {
                if (seq !== healthSeqRef.current) return;
                setHealthError("无法获取最新健康快照，将在页面可见时自动重试。");
            })
            .finally(() => {
                if (seq === healthSeqRef.current) {
                    setHealthLoading(false);
                }
            });
    }, [id]);

    // Visibility-aware 10s polling: pauses when the tab is hidden and refreshes when visible again.
    useEffect(() => {
        if (!id) return;
        loadHealth();

        const timer = window.setInterval(() => {
            if (!document.hidden) {
                loadHealth();
            }
        }, 10_000);

        const handleVisibility = () => {
            if (!document.hidden) {
                loadHealth();
            }
        };

        document.addEventListener("visibilitychange", handleVisibility);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", handleVisibility);
        };
    }, [id, loadHealth]);

    const loadDomains = useCallback(() => {
        if (!id) return;
        const seq = ++domainsSeqRef.current;
        setIsLoadingDomains(true);
        setDomainsError(null);
        getDomains(id)
            .then((res) => {
                if (seq !== domainsSeqRef.current) return;
                if (res?.success === false) {
                    const msg = res.message || "获取路由列表失败，请稍后重试。";
                    setDomainsError(msg);
                    toast.error(msg);
                    return;
                }
                setDomains(res?.data ?? []);
            })
            .catch(() => {
                if (seq !== domainsSeqRef.current) return;
                setDomainsError("获取路由列表失败，请稍后重试。");
                toast.error("获取路由列表失败");
            })
            .finally(() => {
                if (seq === domainsSeqRef.current) {
                    setIsLoadingDomains(false);
                }
            });
    }, [id, setDomains]);

    useEffect(() => {
        loadDomains();
    }, [loadDomains, loadingDomains]);

    const handleReloadRoutes = async () => {
        if (!id) {
            toast.error("服务 ID 无效");
            return;
        }
        setReloading(true);
        try {
            const res = await reloadServer(id);
            if (res?.success === false) {
                toast.error(res.message || "刷新路由失败");
                return;
            }
            toast.success("路由已刷新");
            setLoadingDomains(!loadingDomains);
            loadHealth();
        } catch {
            toast.error("刷新路由失败");
        } finally {
            setReloading(false);
        }
    };

    const clusterById = useMemo(() => getClusterHealthMap(health), [health]);
    const gatewayOnline = health ? health.online : (currentServer?.onLine ?? true);

    const tagOptions = useMemo(() => {
        const values = domains.flatMap((item) => item.domains ?? []);
        return Array.from(new Set(values))
            .sort((a, b) => a.localeCompare(b, "zh-CN"))
            .map((tag) => ({ value: tag, label: tag }));
    }, [domains]);

    const filteredDomains = useMemo(() => {
        const q = query.trim().toLowerCase();
        return domains
            .filter((item) => {
                if (enabledOnly && !item.enable) return false;
                if (
                    selectedTags.length > 0 &&
                    !item.domains.some((domain) => selectedTags.includes(domain))
                ) {
                    return false;
                }
                if (!q) return true;

                const haystack = [
                    item.path ?? "",
                    item.service ?? "",
                    item.root ?? "",
                    (item.domains ?? []).join(" "),
                    item.upStreams?.map((x) => x.service).join(" ") ?? "",
                ]
                    .join(" ")
                    .toLowerCase();
                return haystack.includes(q);
            })
            .sort((a, b) => {
                if (a.enable !== b.enable) return a.enable ? -1 : 1;
                return String(a.path).localeCompare(String(b.path), "zh-CN");
            });
    }, [domains, enabledOnly, query, selectedTags]);

    const selectableIds = useMemo(
        () => filteredDomains.map((item) => item.id).filter((x): x is string => Boolean(x)),
        [filteredDomains]
    );
    const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const selectedDomains = useMemo(
        () => domains.filter((item) => item.id && selectedIdSet.has(item.id)),
        [domains, selectedIdSet]
    );

    const allSelected =
        selectableIds.length > 0 && selectableIds.every((item) => selectedIdSet.has(item));
    const someSelected =
        selectableIds.some((item) => selectedIdSet.has(item)) && !allSelected;

    useEffect(() => {
        if (!batchMode) return;
        const allowed = new Set(selectableIds);
        setSelectedIds((prev) => prev.filter((item) => allowed.has(item)));
    }, [batchMode, selectableIds]);

    const hasActiveFilters =
        Boolean(query.trim()) || enabledOnly || selectedTags.length > 0;

    const clearFilters = () => {
        setQuery("");
        setEnabledOnly(false);
        setSelectedTags([]);
    };

    const toggleBatchMode = () => {
        setBatchMode((prev) => {
            const next = !prev;
            if (!next) setSelectedIds([]);
            return next;
        });
    };

    const toggleSelected = (domainId: string) => {
        setSelectedIds((prev) =>
            prev.includes(domainId)
                ? prev.filter((item) => item !== domainId)
                : [...prev, domainId]
        );
    };

    const handleToggleRoute = async (item: DomainName) => {
        if (!item.id) return;
        const routeId = item.id;
        setTogglingIds((prev) => ({ ...prev, [routeId]: true }));
        try {
            const res = await enableService(routeId);
            if (res?.success === false) {
                toast.error(res.message || "切换路由启用状态失败");
                return;
            }
            toast.success(
                item.enable ? `已禁用路由「${item.path}」` : `已启用路由「${item.path}」`
            );
            loadDomains();
        } catch {
            toast.error("切换路由启用状态失败");
        } finally {
            setTogglingIds((prev) => {
                const next = { ...prev };
                delete next[routeId];
                return next;
            });
        }
    };

    const runBatchAction = async (
        label: string,
        targets: DomainName[],
        action: (routeId: string) => Promise<{ success?: boolean; message?: string } | undefined>
    ) => {
        if (selectedIds.length === 0) {
            toast.error("请先选择路由");
            return;
        }
        const valid = targets.filter((item) => Boolean(item.id));
        if (valid.length === 0) {
            toast.info(`没有需要${label}的路由`);
            return;
        }

        setBatchActing(true);
        const failures: string[] = [];
        let successCount = 0;

        for (const item of valid) {
            try {
                const res = await action(item.id as string);
                if (res?.success === false) {
                    failures.push(item.path);
                } else {
                    successCount += 1;
                }
            } catch {
                failures.push(item.path);
            }
        }

        setBatchActing(false);
        setSelectedIds([]);
        loadDomains();

        if (failures.length === 0) {
            toast.success(`${label}成功: ${successCount} 条`);
        } else {
            toast.error(
                `${label}部分失败`,
                `成功 ${successCount} 条，失败 ${failures.length} 条 (${failures.slice(0, 3).join(", ")})`
            );
        }
    };

    const handleConfirmDelete = async () => {
        const targets = deleteDialog.items.filter((item) => Boolean(item.id));
        if (targets.length === 0) {
            toast.error("路由 ID 无效");
            setDeleteDialog({ open: false, items: [] });
            return;
        }

        setDeleting(true);
        const failures: string[] = [];
        const succeededIds = new Set<string>();
        let successCount = 0;

        for (const item of targets) {
            try {
                const res = await deleteDomain(item.id as string);
                if (res?.success === false) {
                    failures.push(item.path);
                } else {
                    succeededIds.add(item.id as string);
                    successCount += 1;
                }
            } catch {
                failures.push(item.path);
            }
        }

        setDeleting(false);
        setDeleteDialog({ open: false, items: [] });
        setSelectedIds((prev) => prev.filter((item) => !succeededIds.has(item)));
        loadDomains();

        if (failures.length === 0) {
            toast.success(`已删除 ${successCount} 条路由`);
        } else {
            toast.error(
                "删除部分失败",
                `成功 ${successCount} 条，失败 ${failures.length} 条 (${failures.slice(0, 3).join(", ")})`
            );
        }
    };

    const pageTitle = currentServer?.name || "网关路由";

    return (
        <div className={pageStyles.page}>
            <header className={pageStyles.header}>
                <div className={styles.headerLeft}>
                    <Breadcrumb
                        ariaLabel="路由管理导航"
                        items={[
                            {
                                label: "服务管理",
                                onClick: () => navigate("/server"),
                            },
                            {
                                label: pageTitle,
                            },
                        ]}
                    />

                    <div className={styles.headerMeta}>
                        <h1 className={pageStyles.title}>{pageTitle}</h1>
                        {currentServer ? (
                            <>
                                <Badge tone="neutral" variant="outline" size="md">
                                    <span className={`${pageStyles.mono} ${pageStyles.tabular}`}>
                                        :{currentServer.listen}
                                    </span>
                                </Badge>
                                <Badge
                                    tone={currentServer.isHttps ? "info" : "neutral"}
                                    size="md"
                                >
                                    {currentServer.isHttps ? "HTTPS" : "HTTP"}
                                </Badge>
                                <StatusDot
                                    status={currentServer.onLine ? "online" : "offline"}
                                    label={currentServer.onLine ? "在线" : "离线"}
                                    size="sm"
                                />
                            </>
                        ) : null}
                        <Badge tone="neutral" size="md">
                            {domains.length} 条路由
                        </Badge>
                    </div>

                    <p className={pageStyles.subtitle}>
                        {currentServer?.description || "为该节点配置域名、路径转发、健康探测与安全策略"}
                    </p>
                </div>

                <div className={pageStyles.actions}>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => navigate("/server")}
                    >
                        <Icon icon={ArrowLeft01Icon} size={14} />
                        返回服务列表
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!id}
                        loading={reloading}
                        onClick={() => void handleReloadRoutes()}
                    >
                        <Icon icon={Refresh01Icon} size={14} />
                        刷新路由
                    </Button>
                    <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={!id}
                        onClick={() =>
                            setDrawerState({ open: true, mode: "create", domain: null })
                        }
                    >
                        <Icon icon={Add01Icon} size={14} />
                        新增路由
                    </Button>
                </div>
            </header>

            <TrafficPipelineVisualizer
                server={currentServer}
                domainCount={domains.length}
                health={health}
                healthLoading={healthLoading}
                healthError={healthError}
                lastCheckedAt={lastCheckedAt}
                onRefreshHealth={loadHealth}
                hasServerId={Boolean(id)}
            />

            {domainsError ? (
                <Alert tone="danger" title="加载异常">
                    {domainsError}
                </Alert>
            ) : null}

            <section className={styles.routesCard} aria-label="路由规则列表">
                <div className={styles.toolbar}>
                    <div className={styles.toolbarRow}>
                        <div className={styles.toolbarLeft}>
                            <div className={styles.searchWrap}>
                                <SearchField
                                    label="搜索路由"
                                    value={query}
                                    onValueChange={setQuery}
                                    placeholder="路径、域名或上游地址"
                                />
                            </div>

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
                                {filteredDomains.length} / {domains.length}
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

                    {tagOptions.length > 0 ? (
                        <ChipGroup
                            label="按域名筛选"
                            options={tagOptions}
                            value={selectedTags}
                            onValueChange={setSelectedTags}
                            multiple
                            maxVisible={8}
                        />
                    ) : null}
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
                                        selectedDomains.filter((x) => !x.enable),
                                        enableService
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
                                        selectedDomains.filter((x) => x.enable),
                                        enableService
                                    )
                                }
                            >
                                禁用
                            </Button>
                            <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                disabled={selectedIds.length === 0 || deleting || batchActing}
                                onClick={() =>
                                    setDeleteDialog({ open: true, items: selectedDomains })
                                }
                            >
                                删除
                            </Button>
                        </div>
                    </div>
                ) : null}

                <div>
                    {isLoadingDomains && domains.length === 0 ? (
                        <div className={styles.loadingList}>
                            <Skeleton label="正在加载路由列表" lines={3} />
                            <Skeleton label="正在加载路由列表" lines={3} />
                            <Skeleton label="正在加载路由列表" lines={2} />
                        </div>
                    ) : domains.length === 0 ? (
                        <div className={styles.emptyWrap}>
                            <EmptyState
                                icon={<Icon icon={Route01Icon} size={20} />}
                                title="暂无路由配置"
                                description="添加第一条域名转发规则，将入站流量路由到上游服务或静态目录。"
                                action={
                                    <Button
                                        type="button"
                                        variant="primary"
                                        size="sm"
                                        disabled={!id}
                                        onClick={() =>
                                            setDrawerState({
                                                open: true,
                                                mode: "create",
                                                domain: null,
                                            })
                                        }
                                    >
                                        <Icon icon={Add01Icon} size={14} />
                                        新增路由
                                    </Button>
                                }
                            />
                        </div>
                    ) : filteredDomains.length === 0 ? (
                        <div className={styles.emptyWrap}>
                            <EmptyState
                                icon={<Icon icon={Search01Icon} size={20} />}
                                title="没有匹配的路由"
                                description="尝试调整搜索关键词或清除当前筛选条件。"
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
                        filteredDomains.map((item) => {
                            const serviceMeta = getServiceMeta(item.serviceType);
                            const selected = Boolean(item.id && selectedIdSet.has(item.id));
                            const toggling = Boolean(item.id && togglingIds[item.id]);
                            const domainsPreview = (item.domains ?? []).slice(0, 4);
                            const extraDomains = (item.domains ?? []).slice(4);
                            const cluster = item.id ? clusterById.get(item.id) : undefined;
                            const headerCount = item.headers?.length ?? 0;
                            const tryFilesCount = item.tryFiles?.length ?? 0;

                            return (
                                <article
                                    key={item.id ?? item.path}
                                    className={[
                                        styles.routeRow,
                                        selected ? styles.routeRowSelected : "",
                                        !item.enable ? styles.routeRowDisabled : "",
                                    ]
                                        .filter(Boolean)
                                        .join(" ")}
                                >
                                    <div className={styles.routeMain}>
                                        <div className={styles.routeHead}>
                                            {batchMode ? (
                                                <Checkbox
                                                    aria-label={`选择路由 ${item.path}`}
                                                    checked={selected}
                                                    disabled={!item.id || batchActing}
                                                    onCheckedChange={() => {
                                                        if (item.id) toggleSelected(item.id);
                                                    }}
                                                />
                                            ) : null}

                                            <span className={styles.routePath}>{item.path}</span>

                                            <Badge
                                                color={serviceMeta.color}
                                                size="sm"
                                                icon={<Icon icon={serviceMeta.icon} size={14} />}
                                            >
                                                {serviceMeta.label}
                                            </Badge>

                                            <Badge
                                                tone={item.enable ? "success" : "neutral"}
                                                size="sm"
                                            >
                                                {item.enable ? "已启用" : "已禁用"}
                                            </Badge>
                                        </div>

                                        {item.serviceType === ServiceType.Service ? (
                                            <div className={styles.targetInline}>
                                                <span className={styles.metaLabel}>上游:</span>
                                                {item.service ? (
                                                    <UpstreamNodeStatus
                                                        address={item.service}
                                                        destination={takeDestination(
                                                            cluster,
                                                            item.service,
                                                            new Set()
                                                        )}
                                                        healthCheckEnabled={
                                                            item.enableHealthCheck ||
                                                            Boolean(cluster?.healthCheck?.enabled)
                                                        }
                                                        gatewayOnline={gatewayOnline}
                                                        loading={healthLoading && !health}
                                                    />
                                                ) : (
                                                    <code className={styles.codePill}>-</code>
                                                )}
                                            </div>
                                        ) : null}

                                        {item.serviceType === ServiceType.StaticFile ? (
                                            <div className={styles.targetInline}>
                                                <span className={styles.metaLabel}>目录:</span>
                                                <code className={styles.codePill}>
                                                    {item.root || "-"}
                                                </code>
                                            </div>
                                        ) : null}

                                        {item.serviceType === ServiceType.ServiceCluster ? (
                                            <ClusterNodesBlock
                                                item={item}
                                                cluster={cluster}
                                                gatewayOnline={gatewayOnline}
                                                healthLoading={healthLoading}
                                                hasHealth={Boolean(health)}
                                            />
                                        ) : null}

                                        <div className={styles.domainsStrip}>
                                            <span className={styles.metaLabel}>
                                                域名 ({item.domains?.length ?? 0}):
                                            </span>
                                            {domainsPreview.length === 0 ? (
                                                <Badge tone="neutral" variant="outline" size="sm">
                                                    任意域名
                                                </Badge>
                                            ) : (
                                                domainsPreview.map((domainName) => (
                                                    <Badge
                                                        key={domainName}
                                                        tone="neutral"
                                                        variant="outline"
                                                        size="sm"
                                                    >
                                                        {domainName}
                                                    </Badge>
                                                ))
                                            )}

                                            {extraDomains.length > 0 ? (
                                                <Popover>
                                                    <PopoverTrigger asChild>
                                                        <button
                                                            type="button"
                                                            className={styles.moreDomainsBtn}
                                                            aria-label={`查看其余 ${extraDomains.length} 个域名`}
                                                        >
                                                            +{extraDomains.length}
                                                        </button>
                                                    </PopoverTrigger>
                                                    <PopoverContent align="start">
                                                        <div className={styles.popoverDomainList}>
                                                            {item.domains.map((d) => (
                                                                <Badge
                                                                    key={d}
                                                                    tone="neutral"
                                                                    variant="outline"
                                                                    size="sm"
                                                                >
                                                                    {d}
                                                                </Badge>
                                                            ))}
                                                        </div>
                                                    </PopoverContent>
                                                </Popover>
                                            ) : null}
                                        </div>

                                        <div className={styles.featuresRow}>
                                            {item.peerAcceleration?.enable ? (
                                                <Badge
                                                    color="amber"
                                                    size="sm"
                                                    icon={<Icon icon={FlashIcon} size={14} />}
                                                >
                                                    FG-Link 加速
                                                </Badge>
                                            ) : null}
                                            {item.enableHealthCheck ? (
                                                <Badge
                                                    tone="neutral"
                                                    variant="outline"
                                                    size="sm"
                                                    icon={<Icon icon={HeartCheckIcon} size={14} />}
                                                >
                                                    健康检查
                                                </Badge>
                                            ) : null}
                                            {item.accessNodeId ? (
                                                <Badge color="violet" size="sm">
                                                    接入节点
                                                </Badge>
                                            ) : null}
                                            {item.enableBotProtection ? (
                                                <Badge color="orchid" size="sm">
                                                    机器人防护
                                                </Badge>
                                            ) : null}
                                            {item.riskProtection?.enable ? (
                                                <Badge
                                                    color="rose"
                                                    size="sm"
                                                    icon={<Icon icon={Shield01Icon} size={14} />}
                                                >
                                                    登录风控
                                                </Badge>
                                            ) : null}
                                            {headerCount > 0 ? (
                                                <Badge tone="neutral" variant="outline" size="sm">
                                                    Headers {headerCount}
                                                </Badge>
                                            ) : null}
                                            {tryFilesCount > 0 ? (
                                                <Badge tone="neutral" variant="outline" size="sm">
                                                    try_files {tryFilesCount}
                                                </Badge>
                                            ) : null}
                                        </div>
                                    </div>

                                    {batchMode ? null : (
                                        <div className={styles.routeActions}>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                onClick={() =>
                                                    setDrawerState({
                                                        open: true,
                                                        mode: "edit",
                                                        domain: item,
                                                    })
                                                }
                                            >
                                                <Icon icon={Edit02Icon} size={14} />
                                                编辑
                                            </Button>

                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                disabled={!item.id}
                                                loading={toggling}
                                                onClick={() => void handleToggleRoute(item)}
                                            >
                                                <Icon icon={PowerIcon} size={14} />
                                                {item.enable ? "禁用" : "启用"}
                                            </Button>

                                            <Button
                                                type="button"
                                                variant="danger"
                                                size="sm"
                                                iconOnly
                                                disabled={!item.id}
                                                aria-label={`删除路由 ${item.path}`}
                                                onClick={() =>
                                                    setDeleteDialog({
                                                        open: true,
                                                        items: [item],
                                                    })
                                                }
                                            >
                                                <Icon icon={Delete02Icon} size={14} />
                                            </Button>
                                        </div>
                                    )}
                                </article>
                            );
                        })
                    )}
                </div>
            </section>

            <RouteDrawer
                open={drawerState.open}
                mode={drawerState.mode}
                serverId={id ?? ""}
                domain={drawerState.domain}
                onOpenChange={(open) =>
                    setDrawerState((prev) => ({ ...prev, open }))
                }
                onSaved={() => {
                    loadDomains();
                    loadHealth();
                }}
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
                    title="确认删除路由"
                    description="此操作将永久删除所选路由配置记录，无法撤销。"
                >
                    <div className={styles.dialogBody}>
                        {deleteDialog.items.length > 0 ? (
                            <div className={styles.deleteList}>
                                <span className={styles.deleteListLabel}>
                                    待删除 ({deleteDialog.items.length})
                                </span>
                                {deleteDialog.items.slice(0, 5).map((item) => (
                                    <div
                                        key={item.id ?? item.path}
                                        className={styles.deleteItem}
                                    >
                                        <div className={styles.deleteItemInfo}>
                                            <span className={styles.deleteItemPath}>
                                                {item.path}
                                            </span>
                                            <div className={styles.featuresRow}>
                                                {(item.domains ?? []).slice(0, 2).map((d) => (
                                                    <Badge
                                                        key={d}
                                                        tone="neutral"
                                                        variant="outline"
                                                        size="sm"
                                                    >
                                                        {d}
                                                    </Badge>
                                                ))}
                                                {(item.domains?.length ?? 0) > 2 ? (
                                                    <Badge tone="neutral" size="sm">
                                                        +{item.domains.length - 2}
                                                    </Badge>
                                                ) : null}
                                            </div>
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
                                    <span className={styles.metaLabel}>
                                        以及另外 {deleteDialog.items.length - 5} 条路由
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

ServerInfoPage.displayName = "ServerInfoPage";

export default ServerInfoPage;
