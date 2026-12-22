import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, RefreshCw, Upload } from "lucide-react";
import { Accordion } from "@/components/arc/accordion/accordion";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { SearchField } from "@/components/arc/search-field/search-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Select } from "@/components/arc/select/select";
import { Switch } from "@/components/arc/switch/switch";
import { ApplyCert, DeleteCert, GetCert } from "@/services/CertService";
import pageStyles from "@/styles/page.module.css";
import { message } from "@/utils/toast";
import CertTable from "./features/CertTable";
import CreateCertDialog from "./features/CreateCert";
import DnsChallengeDialog from "./features/DnsChallenge";
import UploadCertDialog from "./features/UploadCert";
import {
    getDaysLeft,
    isAutoRenewEnabled,
    normalizeRenewStats,
    safeParseDate,
    type CertItem,
    type RenewFilter,
} from "./types";
import styles from "./cert.module.css";

const RENEW_FILTER_OPTIONS = [
    { value: "all", label: "全部" },
    { value: "none", label: "未续期" },
    { value: "success", label: "成功" },
    { value: "failed", label: "失败" },
];

const PAGE_SIZE_OPTIONS = [
    { value: "10", label: "10 条/页" },
    { value: "20", label: "20 条/页" },
    { value: "50", label: "50 条/页" },
];

const GUIDE_ITEMS = [
    {
        title: "ACME HTTP-01 / DNS-01 与自定义上传说明",
        content: (
            <ul className={styles.guideList}>
                <li>
                    <span className={styles.guideStrong}>HTTP-01 自动签发：</span>
                    适用于单域名，确保域名已解析至本网关且 80 端口可达，点击「申请/续期」即可完成验证与自动续期。
                </li>
                <li>
                    <span className={styles.guideStrong}>DNS-01 泛域名验证：</span>
                    包含通配符（如 *.example.com）的证书需点击「DNS 验证」，按引导添加 TXT 记录并等待解析生效后签发。
                </li>
                <li>
                    <span className={styles.guideStrong}>自定义证书上传：</span>
                    支持上传 PFX / P12 或 PEM / CRT + KEY 证书，自定义证书不会自动续期，到期前请点击「重新上传」替换。
                </li>
            </ul>
        ),
    },
];

export default function CertPage() {
    const [createOpen, setCreateOpen] = useState(false);
    const [uploadOpen, setUploadOpen] = useState(false);
    const [uploadItem, setUploadItem] = useState<CertItem | null>(null);
    const [dnsDialog, setDnsDialog] = useState<{ open: boolean; item: CertItem | null }>({
        open: false,
        item: null,
    });
    const [deleteDialog, setDeleteDialog] = useState<{ open: boolean; item: CertItem | null }>({
        open: false,
        item: null,
    });

    const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0 });
    const [data, setData] = useState<CertItem[]>([]);
    const [loading, setLoading] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [applyingIds, setApplyingIds] = useState<Record<string, boolean>>({});

    const [query, setQuery] = useState("");
    const [renewFilter, setRenewFilter] = useState<RenewFilter>("all");
    const [autoRenewOnly, setAutoRenewOnly] = useState(false);

    const loadSeqRef = useRef(0);

    const loadData = useCallback(async () => {
        const seq = ++loadSeqRef.current;
        setLoading(true);
        try {
            const res = await GetCert(pagination.page, pagination.pageSize);
            if (seq !== loadSeqRef.current) return;
            if (res?.success === false) {
                message.error(res.message || "获取证书列表失败");
                return;
            }
            const result = res?.data ?? {};
            setData((result.items ?? []) as CertItem[]);
            setPagination((prev) => ({
                ...prev,
                total: Number(result.total ?? 0),
            }));
        } catch {
            if (seq !== loadSeqRef.current) return;
            message.error("获取证书列表失败");
        } finally {
            if (seq === loadSeqRef.current) {
                setLoading(false);
            }
        }
    }, [pagination.page, pagination.pageSize]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const filteredData = useMemo(() => {
        const q = query.trim().toLowerCase();
        return data
            .filter((item) => {
                if (autoRenewOnly && !isAutoRenewEnabled(item.autoRenew)) return false;
                if (renewFilter !== "all") {
                    const status = normalizeRenewStats(item.renewStats);
                    if (renewFilter === "none" && status !== 0) return false;
                    if (renewFilter === "success" && status !== 1) return false;
                    if (renewFilter === "failed" && status !== 2) return false;
                }
                if (!q) return true;
                return `${item.domain ?? ""} ${item.email ?? ""}`.toLowerCase().includes(q);
            })
            .sort((a, b) => {
                const aDate = safeParseDate(a.notAfter);
                const bDate = safeParseDate(b.notAfter);
                if (aDate && bDate) return aDate.getTime() - bDate.getTime();
                if (aDate) return -1;
                if (bDate) return 1;
                return String(a.domain ?? "").localeCompare(String(b.domain ?? ""), "zh-CN");
            });
    }, [autoRenewOnly, data, query, renewFilter]);

    const stats = useMemo(() => {
        const now = new Date();
        const pageTotal = data.length;
        const autoRenewCount = data.filter((item) => isAutoRenewEnabled(item.autoRenew)).length;
        const failedCount = data.filter((item) => normalizeRenewStats(item.renewStats) === 2).length;
        const expiringCount = data.filter((item) => {
            const days = getDaysLeft(item.notAfter, now);
            return days !== null && days <= 15;
        }).length;
        const riskCount = data.filter((item) => {
            const days = getDaysLeft(item.notAfter, now);
            return (days !== null && days <= 15) || normalizeRenewStats(item.renewStats) === 2;
        }).length;

        return { pageTotal, autoRenewCount, failedCount, expiringCount, riskCount };
    }, [data]);

    const hasFilters = Boolean(query.trim() || renewFilter !== "all" || autoRenewOnly);

    const clearFilters = useCallback(() => {
        setQuery("");
        setRenewFilter("all");
        setAutoRenewOnly(false);
    }, []);

    const handleApply = useCallback(
        async (item: CertItem) => {
            setApplyingIds((prev) => ({ ...prev, [item.id]: true }));
            try {
                const res = await ApplyCert(item.id);
                if (res?.success) {
                    message.success("证书申请/续期成功");
                    loadData();
                    return;
                }
                message.error(res?.message ?? "申请/续期失败");
            } catch {
                message.error("申请/续期失败");
            } finally {
                setApplyingIds((prev) => {
                    const next = { ...prev };
                    delete next[item.id];
                    return next;
                });
            }
        },
        [loadData]
    );

    const handleConfirmDelete = useCallback(async () => {
        if (!deleteDialog.item) return;
        setDeleting(true);
        try {
            const res = await DeleteCert(deleteDialog.item.id);
            if (res && res.success === false) {
                message.error(res.message || "删除失败");
                return;
            }
            message.success("已删除证书");
            setDeleteDialog({ open: false, item: null });

            if (data.length <= 1 && pagination.page > 1) {
                setPagination((prev) => ({
                    ...prev,
                    page: Math.max(1, prev.page - 1),
                }));
                return;
            }
            loadData();
        } catch {
            message.error("删除失败");
        } finally {
            setDeleting(false);
        }
    }, [data.length, deleteDialog.item, loadData, pagination.page]);

    return (
        <div className={pageStyles.page}>
            <header className={pageStyles.header}>
                <div className={pageStyles.titleGroup}>
                    <h1 className={pageStyles.title}>证书管理</h1>
                    <p className={pageStyles.subtitle}>
                        管理 ACME 自动签发、DNS-01 泛域名验证与自定义 TLS 证书，追踪到期与续期状态。
                    </p>
                </div>

                <div className={pageStyles.actions}>
                    <Button variant="secondary" onClick={loadData} loading={loading && data.length > 0}>
                        <RefreshCw size={15} className={styles.iconInline} />
                        刷新
                    </Button>
                    <Button
                        variant="secondary"
                        onClick={() => {
                            setUploadItem(null);
                            setUploadOpen(true);
                        }}
                    >
                        <Upload size={15} className={styles.iconInline} />
                        上传证书
                    </Button>
                    <Button variant="primary" onClick={() => setCreateOpen(true)}>
                        <Plus size={15} className={styles.iconInline} />
                        申请证书
                    </Button>
                </div>
            </header>

            <section className={pageStyles.kpiGrid} aria-label="证书统计概览">
                <MetricCard
                    label="证书总数"
                    value={pagination.total}
                    context="服务端分页统计全部记录"
                />
                <MetricCard
                    label="本页证书"
                    value={stats.pageTotal}
                    context={`当前第 ${pagination.page} 页已加载条数`}
                />
                <MetricCard
                    label="本页自动续期"
                    value={stats.autoRenewCount}
                    context="仅统计当前页已启用策略"
                />
                <MetricCard
                    label="本页风险预警"
                    value={stats.riskCount}
                    context={`当前页：临期/过期 ${stats.expiringCount}，续期失败 ${stats.failedCount}`}
                />
            </section>

            <div className={styles.guideWrap}>
                <Accordion items={GUIDE_ITEMS} defaultOpen={-1} />
            </div>

            <section className={pageStyles.tableCard} aria-label="证书列表">
                <div className={styles.toolbarCard}>
                    <div className={styles.toolbarLeft}>
                        <div className={styles.searchWrap}>
                            <SearchField
                                label="搜索域名或邮箱"
                                value={query}
                                onValueChange={setQuery}
                                placeholder="输入域名或邮箱（当前页）"
                            />
                        </div>

                        <div className={styles.filterField}>
                            <span className={styles.filterLabel}>续期状态</span>
                            <SegmentedControl
                                label="按续期状态筛选"
                                options={RENEW_FILTER_OPTIONS}
                                value={renewFilter}
                                onValueChange={(next) => setRenewFilter(next as RenewFilter)}
                            />
                        </div>
                    </div>

                    <div className={styles.toolbarRight}>
                        <div className={styles.switchWrap}>
                            <Switch
                                label="仅自动续期"
                                checked={autoRenewOnly}
                                onCheckedChange={setAutoRenewOnly}
                            />
                        </div>

                        <div className={styles.pageSizeWrap}>
                            <Select
                                label="每页条数"
                                value={String(pagination.pageSize)}
                                options={PAGE_SIZE_OPTIONS}
                                onValueChange={(next) => {
                                    const size = Number(next);
                                    if (!Number.isFinite(size)) return;
                                    setPagination((prev) => ({ ...prev, page: 1, pageSize: size }));
                                }}
                            />
                        </div>

                        {hasFilters ? (
                            <Button variant="ghost" size="sm" onClick={clearFilters}>
                                清除筛选
                            </Button>
                        ) : null}
                    </div>
                </div>

                <CertTable
                    items={filteredData}
                    totalItemsOnPage={data.length}
                    loading={loading}
                    hasFilters={hasFilters}
                    total={pagination.total}
                    page={pagination.page}
                    pageSize={pagination.pageSize}
                    applyingIds={applyingIds}
                    onPageChange={(nextPage) =>
                        setPagination((prev) => ({ ...prev, page: nextPage }))
                    }
                    onClearFilters={clearFilters}
                    onCreateClick={() => setCreateOpen(true)}
                    onReupload={(item) => {
                        setUploadItem(item);
                        setUploadOpen(true);
                    }}
                    onOpenDns={(item) => setDnsDialog({ open: true, item })}
                    onApply={handleApply}
                    onDelete={(item) => setDeleteDialog({ open: true, item })}
                />
            </section>

            <CreateCertDialog
                open={createOpen}
                onClose={() => setCreateOpen(false)}
                onCreated={() => {
                    setCreateOpen(false);
                    loadData();
                }}
            />

            <UploadCertDialog
                open={uploadOpen}
                editItem={uploadItem}
                onClose={() => setUploadOpen(false)}
                onUploaded={() => {
                    setUploadOpen(false);
                    loadData();
                }}
            />

            <DnsChallengeDialog
                open={dnsDialog.open}
                item={dnsDialog.item}
                onClose={() => setDnsDialog({ open: false, item: null })}
                onValidated={() => {
                    setDnsDialog({ open: false, item: null });
                    loadData();
                }}
            />

            <Dialog
                open={deleteDialog.open}
                onOpenChange={(next) => !next && !deleting && setDeleteDialog({ open: false, item: null })}
            >
                <DialogContent
                    title="确认删除证书？"
                    description="此操作将移除该证书配置记录且无法恢复。"
                    className={styles.dialogMedium}
                >
                    <div className={styles.dialogBody}>
                        {deleteDialog.item ? (
                            <div className={styles.summaryBox}>
                                <span className={styles.summaryLabel}>域名</span>
                                <span className={styles.summaryValue}>{deleteDialog.item.domain}</span>
                                <span className={styles.summarySub}>
                                    {deleteDialog.item.email || "未配置通知邮箱"}
                                </span>
                            </div>
                        ) : null}

                        <div className={pageStyles.dialogFooter}>
                            <Button
                                variant="secondary"
                                onClick={() => setDeleteDialog({ open: false, item: null })}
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
