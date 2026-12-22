import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Ban, Eye, RefreshCw } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { Pagination } from "@/components/arc/pagination/pagination";
import { SearchField } from "@/components/arc/search-field/search-field";
import { Select } from "@/components/arc/select/select";
import { AddAbnormalIpToBlacklist } from "@/services/AbnormalIpService";
import { getStatisticsRequests } from "@/services/StatisticsService";
import { useDashboardStore } from "@/pages/dashboard/store";
import type { RequestLogItem } from "@/pages/dashboard/types";
import { message } from "@/utils/toast";
import {
  blockReasonLabel,
  blockReasonTone,
  formatTs,
  statusTone,
} from "../shared/utils";
import { SecurityFilterBar } from "../shared/FilterBar";
import pageStyles from "@/styles/page.module.css";
import styles from "../security.module.css";

const PAGE_SIZE = 20;
const ALL_STATUS = "all";

const STATUS_OPTIONS = [
  { value: ALL_STATUS, label: "全部状态码" },
  { value: "403", label: "403" },
  { value: "429", label: "429" },
  { value: "400", label: "400" },
  { value: "500", label: "500" },
  { value: "502", label: "502" },
  { value: "503", label: "503" },
];

export default function BlockedLogPage() {
  const { range, host } = useDashboardStore();
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<RequestLogItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [ipInput, setIpInput] = useState("");
  const [ipFilter, setIpFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState(ALL_STATUS);
  const [banningIp, setBanningIp] = useState<string | null>(null);
  const [selected, setSelected] = useState<RequestLogItem | null>(null);
  const drawerLog = useDrawerItem(selected);

  const ipFilterRef = useRef(ipFilter);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    ipFilterRef.current = ipFilter;
  }, [ipFilter]);

  const filterKey = `${range}|${host ?? ""}|${statusFilter}|${ipFilter}`;
  const [pageState, setPageState] = useState<{ key: string; page: number }>({
    key: filterKey,
    page: 1,
  });
  const page = pageState.key === filterKey ? pageState.page : 1;

  const setPage = useCallback(
    (next: number | ((prev: number) => number)) => {
      setPageState((prev) => {
        const current = prev.key === filterKey ? prev.page : 1;
        const resolved = typeof next === "function" ? next(current) : next;
        return { key: filterKey, page: resolved };
      });
    },
    [filterKey],
  );

  // Debounce backend IP search slightly so typing stays responsive
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = ipInput.trim();
      if (next !== ipFilterRef.current) {
        ipFilterRef.current = next;
        setIpFilter(next);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [ipInput]);

  const loadData = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    const parsedStatus = statusFilter === ALL_STATUS ? undefined : Number(statusFilter);
    getStatisticsRequests(range, {
      host,
      ip: ipFilter || undefined,
      status: parsedStatus,
      blocked: true,
      page,
      pageSize: PAGE_SIZE,
    })
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        const payload = res as { success?: boolean; message?: string; data?: { items?: RequestLogItem[]; total?: number } } | undefined;
        if (payload?.success === false) {
          message.error(payload.message || "加载拦截日志失败");
          return;
        }
        const result = payload?.data;
        setItems(Array.isArray(result?.items) ? result.items : []);
        setTotal(Number(result?.total) || 0);
      })
      .catch((error) => {
        if (seq === requestSeqRef.current) {
          message.error(error instanceof Error && error.message ? error.message : "加载拦截日志失败");
        }
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });
  }, [range, host, ipFilter, statusFilter, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleBanIp(ip: string) {
    setBanningIp(ip);
    try {
      const res = (await AddAbnormalIpToBlacklist(ip)) as { success?: boolean; message?: string } | undefined;
      if (res?.success === false) {
        message.error(res.message || "封禁 IP 失败");
        return;
      }
      message.success(`已将 ${ip} 加入黑名单`);
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : "封禁 IP 失败");
    } finally {
      setBanningIp(null);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>拦截日志</h1>
          <p className={pageStyles.subtitle}>
            按时间范围、域名、来源 IP 与状态码追溯每一条被拦截请求，支持快速封禁与审计复盘。
          </p>
        </div>
        <div className={pageStyles.actions}>
          <Button type="button" variant="secondary" onClick={loadData} disabled={loading}>
            <RefreshCw size={15} aria-hidden="true" />
            刷新
          </Button>
        </div>
      </header>

      <div className={pageStyles.toolbar}>
        <SecurityFilterBar />
        <div className={pageStyles.toolbarGroup}>
          <div className={styles.searchWrap}>
            <SearchField
              label="来源 IP"
              value={ipInput}
              onValueChange={setIpInput}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const next = ipInput.trim();
                  if (next !== ipFilterRef.current) {
                    ipFilterRef.current = next;
                    setIpFilter(next);
                  }
                }
              }}
              placeholder="精确查询 IP"
            />
          </div>
          <div className={styles.statusSelectWrap}>
            <Select
              label="状态码"
              value={statusFilter}
              onValueChange={setStatusFilter}
              options={STATUS_OPTIONS}
            />
          </div>
        </div>
      </div>

      <section className={pageStyles.tableCard}>
        <div className={styles.cardHeaderBar}>
          <div className={styles.cardTitleGroup}>
            <h2 className={styles.cardTitle}>被拦截请求</h2>
            <p className={styles.cardDesc}>共 {total} 条拦截记录</p>
          </div>
        </div>

        <div className={pageStyles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>时间</th>
                <th>IP</th>
                <th>归属地</th>
                <th>Host</th>
                <th>请求路径</th>
                <th>状态</th>
                <th>拦截原因</th>
                <th className={styles.numCol}>耗时</th>
                <th className={styles.actionsCol}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className={styles.loadingCell}>加载中...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className={styles.emptyCell}>当前筛选条件下暂无拦截日志</td>
                </tr>
              ) : (
                items.map((item) => {
                  const geo = [item.country, item.province].filter(Boolean).join(" · ") || "-";
                  const busy = banningIp === item.ip;
                  return (
                    <tr key={item.id}>
                      <td>
                        <span className={`${styles.monoText} ${styles.cellMuted}`}>{formatTs(item.ts)}</span>
                      </td>
                      <td>
                        <div className={styles.ipCell}>
                          <span className={styles.monoText}>{item.ip}</span>
                          <CopyButton value={item.ip} iconOnly variant="plain" label={`复制 ${item.ip}`} />
                        </div>
                      </td>
                      <td>
                        <span className={styles.cellSub}>{geo}</span>
                      </td>
                      <td>
                        <span className={`${styles.monoText} ${styles.truncate}`} title={item.host}>
                          {item.host || "-"}
                        </span>
                      </td>
                      <td>
                        <div className={styles.ipCell}>
                          <Badge tone="neutral" size="sm">{item.method}</Badge>
                          <span className={`${styles.monoText} ${styles.truncateWide}`} title={item.path}>
                            {item.path || "/"}
                          </span>
                        </div>
                      </td>
                      <td>
                        <Badge tone={statusTone(item.status)} size="sm">{item.status}</Badge>
                      </td>
                      <td>
                        <Badge tone={blockReasonTone(item.blocked)} size="sm">
                          {blockReasonLabel(item.blocked)}
                        </Badge>
                      </td>
                      <td className={styles.numCol}>
                        <span className={styles.monoText}>{item.elapsedMs} ms</span>
                      </td>
                      <td className={styles.actionsCol}>
                        <div className={styles.rowActions}>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(item)}>
                            <Eye size={14} aria-hidden="true" />
                            详情
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleBanIp(item.ip)}
                          >
                            <Ban size={14} aria-hidden="true" />
                            封禁 IP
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
            <Pagination page={safePage} pageCount={pageCount} onPageChange={setPage} label="拦截日志分页" />
          </div>
        )}
      </section>

      <Drawer open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DrawerContent
          title={drawerLog ? `拦截详情 · #${drawerLog.id}` : "拦截详情"}
          description="单次被拦截请求的完整上下文信息。"
          side="right"
        >
          {drawerLog && (
            <div className={styles.drawerStack}>
              <div className={styles.detailGrid}>
                {[
                  ["来源 IP", drawerLog.ip],
                  ["归属地", [drawerLog.country, drawerLog.province].filter(Boolean).join(" · ") || "-"],
                  ["请求时间", formatTs(drawerLog.ts)],
                  ["状态码", String(drawerLog.status)],
                  ["拦截原因", blockReasonLabel(drawerLog.blocked)],
                  ["处理耗时", `${drawerLog.elapsedMs} ms`],
                  ["Host", drawerLog.host || "-"],
                  ["请求方法", drawerLog.method || "-"],
                  ["完整路径", drawerLog.path || "/"],
                  ["来源页面 (Referer)", drawerLog.refererUrl || "-"],
                  ["操作系统", drawerLog.os || "-"],
                  ["浏览器", drawerLog.browser || "-"],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className={`${styles.detailItem} ${label === "完整路径" || label === "来源页面 (Referer)" ? styles.detailItemFull : ""}`}
                  >
                    <span className={styles.detailLabel}>{label}</span>
                    <span className={`${styles.detailValue} ${styles.monoText}`}>{value}</span>
                  </div>
                ))}
              </div>

              <div className={pageStyles.dialogFooter}>
                <Link className={styles.inlineLink} to="/security/visitors">
                  前往访客详情查看画像
                </Link>
                <Button
                  type="button"
                  variant="danger"
                  disabled={banningIp === drawerLog.ip}
                  onClick={() => handleBanIp(drawerLog.ip)}
                >
                  <Ban size={15} aria-hidden="true" />
                  封禁该 IP
                </Button>
              </div>
            </div>
          )}
        </DrawerContent>
      </Drawer>
    </div>
  );
}
