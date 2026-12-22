import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { useDrawerItem } from "@/components/arc/drawer/drawer";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { Pagination } from "@/components/arc/pagination/pagination";
import { Switch } from "@/components/arc/switch/switch";
import {
  DeleteRateLimit,
  GetRateLimit,
  UpdateRateLimit,
} from "@/services/RateLimitService";
import { formatPeriod } from "@/pages/security/shared/utils";
import type { RateLimit } from "@/types";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "@/pages/security/security.module.css";
import CreateRateLimitDrawer from "./feautres/CreateRateLimit";

const PAGE_SIZE = 10;

interface RateLimitPageResponse {
  success?: boolean;
  message?: string;
  data?: {
    items?: RateLimit[];
    total?: number;
  };
}

export default function RateLimitPage() {
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [data, setData] = useState<RateLimit[]>([]);
  const [loading, setLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<RateLimit | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RateLimit | null>(null);
  const dialogDeleteTarget = useDrawerItem(deleteTarget);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const loadData = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    GetRateLimit(page, PAGE_SIZE)
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        const payload = res as RateLimitPageResponse | undefined;
        if (payload?.success === false) {
          message.error(payload.message || "加载限流策略失败");
          return;
        }
        const result = payload?.data;
        setData(Array.isArray(result?.items) ? result.items : []);
        setTotal(Number(result?.total) || 0);
      })
      .catch((error) => {
        if (seq === requestSeqRef.current) {
          message.error(error instanceof Error && error.message ? error.message : "加载限流策略失败");
        }
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });
  }, [page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleToggleEnable(row: RateLimit, next: boolean) {
    if (!row.id) return;
    setTogglingId(row.id);
    setData((prev) =>
      prev.map((item) => (item.id === row.id ? { ...item, enable: next } : item)),
    );
    try {
      const res = (await UpdateRateLimit(row.id, { ...row, enable: next })) as
        | { success?: boolean; message?: string }
        | undefined;
      if (res?.success === false) {
        setData((prev) =>
          prev.map((item) => (item.id === row.id ? { ...item, enable: !next } : item)),
        );
        message.error(res.message || "更新状态失败");
        return;
      }
      message.success(next ? `已启用「${row.name}」` : `已禁用「${row.name}」`);
    } catch (error) {
      setData((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, enable: !next } : item)),
      );
      message.error(error instanceof Error && error.message ? error.message : "更新状态失败");
    } finally {
      setTogglingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget?.id) return;
    setDeleting(true);
    try {
      const res = (await DeleteRateLimit(deleteTarget.id)) as
        | { success?: boolean; message?: string }
        | undefined;
      if (res?.success === false) {
        message.error(res.message || "删除失败");
        return;
      }
      message.success("删除成功");
      setDeleteTarget(null);
      if (data.length === 1 && page > 1) {
        setPage((prev) => prev - 1);
      } else {
        loadData();
      }
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  const pageEnabledCount = data.filter((item) => item.enable).length;
  const pageDisabledCount = data.length - pageEnabledCount;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>限流策略</h1>
          <p className={pageStyles.subtitle}>
            基于端点与时间窗口控制请求速率，降低突发流量与恶意刷接口风险。
          </p>
        </div>
        <div className={pageStyles.actions}>
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              setEditing(null);
              setDrawerOpen(true);
            }}
          >
            <Plus size={15} aria-hidden="true" />
            新增策略
          </Button>
        </div>
      </header>

      <Alert tone="warning" title="变更需重载网关生效">
        限流规则在网关构建时绑定。新增、修改或切换开关后，请重载或重建对应网关实例。
      </Alert>

      <section className={pageStyles.kpiGrid} aria-label="限流策略统计">
        <MetricCard label="规则总数" value={total} context="所有分页中的限流策略总数" />
        <MetricCard label="当前页已启用" value={pageEnabledCount} context={`当前页共 ${data.length} 条策略`} />
        <MetricCard label="当前页已禁用" value={pageDisabledCount} context="禁用后不参与限流判定" />
      </section>

      <section className={pageStyles.tableCard}>
        <div className={styles.cardHeaderBar}>
          <div className={styles.cardTitleGroup}>
            <h2 className={styles.cardTitle}>策略列表</h2>
            <p className={styles.cardDesc}>支持快捷启停、编辑与删除操作</p>
          </div>
          <span className={pageStyles.paginationMeta}>共 {total} 条策略</span>
        </div>

        <div className={pageStyles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>策略名称</th>
                <th>启用状态</th>
                <th>限流端点</th>
                <th>限流周期</th>
                <th className={styles.numCol}>限流阈值</th>
                <th>白名单</th>
                <th className={styles.actionsCol}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className={styles.loadingCell}>加载中...</td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={7} className={styles.emptyCell}>暂无限流策略</td>
                </tr>
              ) : (
                data.map((row) => {
                  const epCount = row.endpointWhitelist?.length ?? 0;
                  const ipCount = row.ipWhitelist?.length ?? 0;
                  const key = row.id ?? row.name;
                  return (
                    <tr key={key}>
                      <td>
                        <span className={styles.cellPrimary}>{row.name}</span>
                      </td>
                      <td>
                        <Switch
                          checked={row.enable}
                          disabled={!row.id || togglingId === row.id}
                          onCheckedChange={(checked) => handleToggleEnable(row, checked)}
                          aria-label={`切换策略 ${row.name}`}
                        />
                      </td>
                      <td>
                        <span className={styles.monoText}>{row.endpoint}</span>
                      </td>
                      <td>
                        <Badge tone="neutral" size="sm">{formatPeriod(row.period)}</Badge>
                      </td>
                      <td className={styles.numCol}>
                        <span className={styles.monoText}>{row.limit} 次</span>
                      </td>
                      <td>
                        {epCount === 0 && ipCount === 0 ? (
                          <span className={styles.cellMuted}>无</span>
                        ) : (
                          <div className={styles.badgeList}>
                            {epCount > 0 && (
                              <Badge tone="info" size="sm">端点 {epCount}</Badge>
                            )}
                            {ipCount > 0 && (
                              <Badge tone="neutral" size="sm">IP {ipCount}</Badge>
                            )}
                          </div>
                        )}
                      </td>
                      <td className={styles.actionsCol}>
                        <div className={styles.rowActions}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditing(row);
                              setDrawerOpen(true);
                            }}
                          >
                            <Pencil size={14} aria-hidden="true" />
                            编辑
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={!row.id}
                            onClick={() => setDeleteTarget(row)}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            删除
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {total > 0 && (
          <div className={pageStyles.paginationRow}>
            <span className={pageStyles.paginationMeta}>
              第 {(safePage - 1) * PAGE_SIZE + 1}-{Math.min(safePage * PAGE_SIZE, total)} 条 / 共 {total} 条
            </span>
            <Pagination page={safePage} pageCount={pageCount} onPageChange={setPage} label="限流策略分页" />
          </div>
        )}
      </section>

      <CreateRateLimitDrawer
        visible={drawerOpen}
        editing={editing}
        onClose={() => setDrawerOpen(false)}
        onOk={() => {
          setDrawerOpen(false);
          loadData();
        }}
      />

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}>
        <DialogContent
          title="确认删除限流策略"
          description={dialogDeleteTarget ? `即将删除「${dialogDeleteTarget.name}」` : undefined}
        >
          <p className={styles.confirmText}>
            删除后需重载对应网关实例以完全移除限流配置，此操作不可撤销。
          </p>
          <div className={pageStyles.dialogFooter}>
            <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              取消
            </Button>
            <Button type="button" variant="danger" onClick={confirmDelete} loading={deleting}>
              确认删除
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
