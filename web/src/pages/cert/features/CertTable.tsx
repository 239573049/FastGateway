import { RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Pagination } from "@/components/arc/pagination/pagination";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import pageStyles from "@/styles/page.module.css";
import { message } from "@/utils/toast";
import {
    formatDateTime,
    getDaysLeft,
    isAutoRenewEnabled,
    isCustomCert,
    isWildcardDomain,
    normalizeRenewStats,
    type CertItem,
} from "../types";
import styles from "../cert.module.css";

interface CertTableProps {
    items: CertItem[];
    totalItemsOnPage: number;
    loading: boolean;
    hasFilters: boolean;
    total: number;
    page: number;
    pageSize: number;
    applyingIds: Record<string, boolean>;
    onPageChange: (page: number) => void;
    onClearFilters: () => void;
    onCreateClick: () => void;
    onReupload: (item: CertItem) => void;
    onOpenDns: (item: CertItem) => void;
    onApply: (item: CertItem) => void;
    onDelete: (item: CertItem) => void;
}

const RENEW_STATUS_META = {
    0: { label: "未续期", tone: "neutral" as const },
    1: { label: "成功", tone: "success" as const },
    2: { label: "失败", tone: "danger" as const },
};

export default function CertTable({
    items,
    totalItemsOnPage,
    loading,
    hasFilters,
    total,
    page,
    pageSize,
    applyingIds,
    onPageChange,
    onClearFilters,
    onCreateClick,
    onReupload,
    onOpenDns,
    onApply,
    onDelete,
}: CertTableProps) {
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
    const endItem = Math.min(page * pageSize, total);

    return (
        <>
            <div className={styles.tableHeaderMeta}>
                <span>筛选仅作用于当前页数据</span>
                <span className={pageStyles.tabular}>
                    当前展示 {items.length} / {totalItemsOnPage} 条
                </span>
            </div>

            {loading && totalItemsOnPage === 0 ? (
                <div className={styles.skeletonBody}>
                    <Skeleton lines={5} label="正在加载证书列表" />
                </div>
            ) : items.length === 0 ? (
                <div className={styles.emptyBody}>
                    {hasFilters && totalItemsOnPage > 0 ? (
                        <EmptyState
                            title="没有匹配的证书"
                            description="尝试调整关键词或重置筛选条件以查看当前页全部证书。"
                            icon={<RotateCcw size={20} />}
                            action={
                                <Button variant="secondary" size="sm" onClick={onClearFilters}>
                                    清除筛选
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="暂无证书记录"
                            description="点击申请证书创建 ACME 自动签发任务，或直接上传已有 TLS 证书。"
                            icon={<ShieldCheck size={20} />}
                            action={
                                <Button variant="primary" size="sm" onClick={onCreateClick}>
                                    申请证书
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
                                <th>域名</th>
                                <th>通知邮箱</th>
                                <th>自动续期</th>
                                <th>续期状态</th>
                                <th>上次续期时间</th>
                                <th>有效期</th>
                                <th className={styles.alignRight}>操作</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item) => {
                                const custom = isCustomCert(item);
                                const wildcard = isWildcardDomain(item.domain);
                                const autoRenew = isAutoRenewEnabled(item.autoRenew);
                                const status = normalizeRenewStats(item.renewStats);
                                const statusMeta = RENEW_STATUS_META[status];
                                const daysLeft = getDaysLeft(item.notAfter);
                                const isExpired = daysLeft !== null && daysLeft < 0;
                                const isExpiringSoon =
                                    daysLeft !== null && daysLeft >= 0 && daysLeft <= 15;
                                const applying = Boolean(applyingIds[item.id]);

                                return (
                                    <tr key={item.id}>
                                        <td>
                                            <div className={styles.domainCell}>
                                                <span className={styles.domainText}>
                                                    {item.domain || "-"}
                                                </span>
                                                {item.domain ? (
                                                    <CopyButton
                                                        value={item.domain}
                                                        label="复制域名"
                                                        iconOnly
                                                        variant="plain"
                                                        onCopied={() => message.success("已复制域名")}
                                                    />
                                                ) : null}
                                                {custom ? (
                                                    <Badge tone="info" color="violet" size="sm">
                                                        自定义
                                                    </Badge>
                                                ) : null}
                                                {wildcard ? (
                                                    <Badge tone="info" color="sky" size="sm">
                                                        泛域名
                                                    </Badge>
                                                ) : null}
                                            </div>
                                        </td>
                                        <td>
                                            <span className={styles.emailText}>
                                                {item.email || "-"}
                                            </span>
                                        </td>
                                        <td>
                                            <Badge
                                                tone={autoRenew ? "info" : "neutral"}
                                                size="sm"
                                            >
                                                {autoRenew ? "自动续期" : "手动"}
                                            </Badge>
                                        </td>
                                        <td>
                                            <Badge tone={statusMeta.tone} dot size="sm">
                                                {statusMeta.label}
                                            </Badge>
                                        </td>
                                        <td>
                                            <span className={styles.mutedText}>
                                                {formatDateTime(item.renewTime)}
                                            </span>
                                        </td>
                                        <td>
                                            {daysLeft === null ? (
                                                <span className={styles.mutedText}>-</span>
                                            ) : (
                                                <div className={styles.expiryCell}>
                                                    <span
                                                        className={
                                                            isExpired
                                                                ? `${styles.expiryDate} ${styles.expiryDateExpired}`
                                                                : styles.expiryDate
                                                        }
                                                    >
                                                        {formatDateTime(item.notAfter, "yyyy-MM-dd")}
                                                    </span>
                                                    <Badge
                                                        tone={
                                                            isExpired
                                                                ? "danger"
                                                                : isExpiringSoon
                                                                  ? "warning"
                                                                  : "neutral"
                                                        }
                                                        size="sm"
                                                    >
                                                        {isExpired ? "已过期" : `剩余 ${daysLeft} 天`}
                                                    </Badge>
                                                </div>
                                            )}
                                        </td>
                                        <td className={styles.alignRight}>
                                            <div className={styles.rowActions}>
                                                {custom ? (
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        disabled={loading}
                                                        onClick={() => onReupload(item)}
                                                    >
                                                        <Upload size={14} className={styles.iconInline} />
                                                        重新上传
                                                    </Button>
                                                ) : wildcard ? (
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        disabled={loading}
                                                        onClick={() => onOpenDns(item)}
                                                    >
                                                        DNS 验证
                                                    </Button>
                                                ) : (
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        loading={applying}
                                                        disabled={loading}
                                                        onClick={() => onApply(item)}
                                                    >
                                                        申请/续期
                                                    </Button>
                                                )}
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={loading || applying}
                                                    aria-label={`删除 ${item.domain}`}
                                                    onClick={() => onDelete(item)}
                                                >
                                                    <Trash2 size={14} className={styles.iconInline} />
                                                    删除
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {total > 0 ? (
                <div className={pageStyles.paginationRow}>
                    <span className={pageStyles.paginationMeta}>
                        第 {startItem}-{endItem} 条，共 {total} 条
                    </span>
                    <div className={styles.paginationRight}>
                        <Pagination
                            page={page}
                            pageCount={pageCount}
                            onPageChange={onPageChange}
                            label="证书列表分页"
                        />
                    </div>
                </div>
            ) : null}
        </>
    );
}
