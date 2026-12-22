import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { useDrawerItem } from "@/components/arc/drawer/drawer";
import { Pagination } from "@/components/arc/pagination/pagination";
import { SearchField } from "@/components/arc/search-field/search-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import CreateBlacklistAndWhitelist from "@/pages/protect-config/features/CreateBlacklistAndWhitelist";
import { DeleteBlacklist, GetBlacklist } from "@/services/BlacklistAndWhitelistService";
import type { BlacklistAndWhitelistItem } from "@/types";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../security.module.css";

type AccessKind = "deny" | "allow";
const PAGE_SIZE = 10;

interface PagedResponse {
  success?: boolean;
  message?: string;
  data?: {
    items?: BlacklistAndWhitelistItem[];
    total?: number;
  };
}

export default function AccessControlPage() {
  const [kind, setKind] = useState<AccessKind>("deny");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<BlacklistAndWhitelistItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<BlacklistAndWhitelistItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BlacklistAndWhitelistItem | null>(null);
  const dialogDeleteTarget = useDrawerItem(deleteTarget);
  const [deleting, setDeleting] = useState(false);
  const requestSeqRef = useRef(0);

  const isBlacklist = kind === "deny";

  const loadData = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    GetBlacklist(isBlacklist, page, PAGE_SIZE)
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        const payload = res as PagedResponse | undefined;
        if (payload?.success === false) {
          message.error(payload.message || "加载访问控制规则失败");
          return;
        }
        const result = payload?.data;
        setItems(Array.isArray(result?.items) ? result.items : []);
        setTotal(Number(result?.total) || 0);
      })
      .catch((error) => {
        if (seq === requestSeqRef.current) {
          message.error(error instanceof Error && error.message ? error.message : "加载访问控制规则失败");
        }
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });
  }, [isBlacklist, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      if (item.name?.toLowerCase().includes(q)) return true;
      if (item.description?.toLowerCase().includes(q)) return true;
      if ((item.ips ?? []).some((ip) => ip.toLowerCase().includes(q))) return true;
      if ((item.regions ?? []).some((region) => region.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [items, query]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);

  function handleKindChange(next: string) {
    if (next === kind) return;
    setKind(next as AccessKind);
    setPage(1);
    setQuery("");
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = (await DeleteBlacklist(deleteTarget.id)) as { success?: boolean; message?: string } | undefined;
      if (res?.success === false) {
        message.error(res.message || "删除失败");
        return;
      }
      message.success("删除成功");
      setDeleteTarget(null);
      if (items.length === 1 && page > 1) {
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

  const colCount = isBlacklist ? 6 : 5;

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>访问控制</h1>
          <p className={pageStyles.subtitle}>
            统一管理 IP 黑名单、白名单与地区封禁规则，控制哪些来源可访问网关。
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
            {isBlacklist ? "新增黑名单" : "新增白名单"}
          </Button>
        </div>
      </header>

      <section className={styles.flowStrip} aria-label="生效优先级">
        <div className={styles.flowSteps}>
          <span className={styles.flowLabel}>生效顺序</span>
          <span className={styles.flowStep}>请求 IP</span>
          <span className={styles.flowArrow} aria-hidden="true"><ArrowRight size={14} /></span>
          <span className={`${styles.flowStep} ${styles.flowStepAllow}`}>若白名单启用且非空：命中放行 / 未命中 403</span>
          <span className={styles.flowArrow} aria-hidden="true"><ArrowRight size={14} /></span>
          <span className={`${styles.flowStep} ${styles.flowStepBlock}`}>否则：黑名单 / 地区拦截 (403)</span>
          <span className={styles.flowArrow} aria-hidden="true"><ArrowRight size={14} /></span>
          <span className={styles.flowStep}>默认放行</span>
        </div>
        <p className={styles.flowHint}>黑名单强制生效且不可关闭；白名单启用且非空时，未命中白名单的 IP 会直接返回 403，不再进入黑名单或默认放行。</p>
      </section>

      <div className={pageStyles.toolbar}>
        <SegmentedControl
          label="名单类型"
          value={kind}
          onValueChange={handleKindChange}
          options={[
            { value: "deny", label: "黑名单" },
            { value: "allow", label: "白名单" },
          ]}
        />
        <div className={styles.searchWrap}>
          <SearchField
            label="筛选当前页"
            value={query}
            onValueChange={setQuery}
            placeholder="按名称、IP 或地区筛选"
          />
        </div>
      </div>

      <section className={pageStyles.tableCard}>
        <div className={styles.cardHeaderBar}>
          <div className={styles.cardTitleGroup}>
            <h2 className={styles.cardTitle}>{isBlacklist ? "IP 黑名单" : "IP 白名单"}</h2>
            <p className={styles.cardDesc}>
              {isBlacklist
                ? "阻断已知恶意来源及指定 IPv4 地区访问"
                : "仅允许可信 IP 或网段绕过后续拦截规则"}
            </p>
          </div>
          <span className={pageStyles.paginationMeta}>共 {total} 条规则</span>
        </div>

        <div className={pageStyles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>规则名称</th>
                <th>状态</th>
                <th>IP 规则数</th>
                {isBlacklist && <th>封禁地区</th>}
                <th>描述</th>
                <th className={styles.actionsCol}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={colCount} className={styles.loadingCell}>加载中...</td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={styles.emptyCell}>
                    {query.trim() ? "当前页没有匹配的规则" : `暂无${isBlacklist ? "黑名单" : "白名单"}规则`}
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const ipList = item.ips ?? [];
                  const regionList = item.regions ?? [];
                  return (
                    <tr key={item.id}>
                      <td>
                        <span className={styles.cellPrimary}>{item.name}</span>
                      </td>
                      <td>
                        {isBlacklist ? (
                          <Badge tone="danger" size="sm" dot>强制生效</Badge>
                        ) : (
                          <Badge tone={item.enable ? "success" : "neutral"} size="sm" dot>
                            {item.enable ? "已启用" : "已禁用"}
                          </Badge>
                        )}
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <span className={`${styles.cellPrimary} ${pageStyles.tabular}`}>
                            {ipList.length} 条
                          </span>
                          {ipList.length > 0 && (
                            <span className={`${styles.cellMuted} ${styles.monoText} ${styles.truncate}`}>
                              {ipList.slice(0, 2).join(", ")}
                              {ipList.length > 2 ? ` +${ipList.length - 2}` : ""}
                            </span>
                          )}
                        </div>
                      </td>
                      {isBlacklist && (
                        <td>
                          {regionList.length === 0 ? (
                            <span className={styles.cellMuted}>-</span>
                          ) : (
                            <div className={styles.badgeList}>
                              {regionList.slice(0, 3).map((region) => (
                                <Badge key={region} tone="neutral" size="sm">
                                  {region.replace("|", " · ")}
                                </Badge>
                              ))}
                              {regionList.length > 3 && (
                                <Badge tone="neutral" size="sm">
                                  +{regionList.length - 3}
                                </Badge>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                      <td>
                        <span className={`${styles.cellSub} ${styles.truncate}`} title={item.description || undefined}>
                          {item.description || "-"}
                        </span>
                      </td>
                      <td className={styles.actionsCol}>
                        <div className={styles.rowActions}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditing(item);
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
                            onClick={() => setDeleteTarget(item)}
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
            <Pagination page={safePage} pageCount={pageCount} onPageChange={setPage} label="访问控制分页" />
          </div>
        )}
      </section>

      <CreateBlacklistAndWhitelist
        isBlacklist={isBlacklist}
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
          title="确认删除规则"
          description={dialogDeleteTarget ? `即将删除「${dialogDeleteTarget.name}」` : undefined}
        >
          <p className={styles.confirmText}>
            删除后该规则将不再参与网关访问控制判定，此操作不可撤销。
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
