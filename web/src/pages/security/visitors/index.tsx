import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Ban, BrainCircuit, Eye, RefreshCw, Undo2 } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { Pagination } from "@/components/arc/pagination/pagination";
import { Select } from "@/components/arc/select/select";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import {
  AddAbnormalIpToBlacklist,
  RemoveAbnormalIpFromBlacklist,
} from "@/services/AbnormalIpService";
import { getJevThreatStatus, startJevThreatScan } from "@/services/RiskService";
import {
  getStatisticsRequests,
  getStatisticsVisitors,
  type JevBanInfo,
  type VisitorSummary,
} from "@/services/StatisticsService";
import type { RequestLogItem, StatRange } from "@/pages/dashboard/types";
import type { JevThreatRunStatus } from "@/types";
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

const DEFAULT_PAGE_SIZE = 20;
const PAGE_SIZE_STORAGE_KEY = "fastgateway.security.visitors.pageSize";
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];
// Only system-managed groups can be unbanned via API; custom groups are managed on /security/access
const UNBANNABLE_GROUPS = ["自动黑名单", "Jev 自动封禁"];

function canUnban(item: VisitorSummary): boolean {
  return (
    Boolean(item.jevBan) ||
    item.blacklistNames.some((name) => UNBANNABLE_GROUPS.includes(name))
  );
}

function describeJevBan(ban: JevBanInfo): string {
  const risk = ban.risk == null ? "-" : `${Math.round(ban.risk * 100)}%`;
  const expiry = ban.expiresAt ? `${formatTs(ban.expiresAt)} 到期` : "永久";
  return `风险 ${risk}，第 ${ban.offenseCount} 次封禁，${expiry}`;
}

function readStoredPageSize(): number {
  try {
    const stored = Number(window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY));
    if (PAGE_SIZE_OPTIONS.includes(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_PAGE_SIZE;
}

export default function VisitorDetailsPage() {
  // Local range and host so this page never overwrites the global dashboard store
  const [range, setRange] = useState<StatRange>("1h");
  const [host, setHost] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() => readStoredPageSize());
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<VisitorSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [banningIp, setBanningIp] = useState<string | null>(null);

  const [jevScanning, setJevScanning] = useState(false);
  const [jevLastRun, setJevLastRun] = useState<JevThreatRunStatus | null>(null);

  const [selected, setSelected] = useState<VisitorSummary | null>(null);
  const drawerVisitor = useDrawerItem(selected);
  const [historyItems, setHistoryItems] = useState<RequestLogItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Poll Jev scan status every 5s, skipping polls while tab is hidden
  useEffect(() => {
    let live = true;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await getJevThreatStatus();
        if (!live) return;
        const status = res?.data ?? null;
        setJevScanning(status?.status === "queued" || status?.status === "running");
        setJevLastRun(status);
      } catch {
        // Scan status failures should not block visitor rendering
      }
    };

    const handleVisibility = () => {
      if (!document.hidden) void poll();
    };

    void poll();
    const timer = window.setInterval(poll, 5000);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    getStatisticsVisitors(range, { host, page, pageSize })
      .then((res) => {
        if (!live) return;
        const payload = res as { success?: boolean; message?: string; data?: { items?: VisitorSummary[]; total?: number } } | undefined;
        if (payload?.success === false) {
          message.error(payload.message || "加载访客详情失败");
          return;
        }
        const data = payload?.data;
        setItems(Array.isArray(data?.items) ? data.items : []);
        setTotal(Number(data?.total) || 0);
      })
      .catch((error) => {
        if (live) message.error(error instanceof Error && error.message ? error.message : "加载访客详情失败");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [range, host, page, pageSize, refreshKey]);

  // Load recent 20 requests whenever the detail drawer opens for a visitor
  useEffect(() => {
    if (!selected) return;
    let live = true;
    setHistoryLoading(true);
    setHistoryItems([]);
    setHistoryTotal(0);
    getStatisticsRequests(range, {
      host,
      ip: selected.ip,
      page: 1,
      pageSize: 20,
    })
      .then((res) => {
        if (!live) return;
        const data = (res as { data?: { items?: RequestLogItem[]; total?: number } } | undefined)?.data;
        setHistoryItems(Array.isArray(data?.items) ? data.items : []);
        setHistoryTotal(Number(data?.total) || 0);
      })
      .catch(() => {
        if (live) message.error("加载访客最近请求失败");
      })
      .finally(() => {
        if (live) setHistoryLoading(false);
      });
    return () => {
      live = false;
    };
  }, [selected, range, host]);

  const handleRangeChange = useCallback((next: StatRange) => {
    setRange(next);
    setPage(1);
  }, []);

  const handleHostChange = useCallback((next: string | undefined) => {
    setHost(next);
    setPage(1);
  }, []);

  function handlePageSizeChange(value: string) {
    const next = Number(value);
    if (!PAGE_SIZE_OPTIONS.includes(next)) return;
    setPageSize(next);
    setPage(1);
    try {
      window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage access errors
    }
  }

  async function handleBan(ip: string) {
    setBanningIp(ip);
    try {
      const res = (await AddAbnormalIpToBlacklist(ip)) as { success?: boolean; message?: string } | undefined;
      if (res?.success === false) {
        message.error(res.message || "封禁失败");
        return;
      }
      message.success(`已封禁 ${ip}`);
      setRefreshKey((prev) => prev + 1);
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : "封禁失败");
    } finally {
      setBanningIp(null);
    }
  }

  async function handleUnban(ip: string) {
    setBanningIp(ip);
    try {
      const res = (await RemoveAbnormalIpFromBlacklist(ip)) as { success?: boolean; message?: string } | undefined;
      if (res?.success === false) {
        throw new Error(res.message || "解封失败");
      }
      message.success(res?.message || `已解封 ${ip}`);
      setRefreshKey((prev) => prev + 1);
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : "解封失败");
    } finally {
      setBanningIp(null);
    }
  }

  async function handleJevScan() {
    setJevScanning(true);
    try {
      const started = await startJevThreatScan();
      if (!started?.success || !started.data) {
        setJevScanning(false);
        message.error(started?.message || "启动 Jev 威胁扫描失败");
        return;
      }
      setJevLastRun(started.data);
      message.success("Jev 威胁扫描已转入后台运行");
    } catch (error) {
      setJevScanning(false);
      message.error(error instanceof Error && error.message ? error.message : "启动 Jev 威胁扫描失败");
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>访客详情</h1>
          <p className={pageStyles.subtitle}>
            按访客 IP 汇总最近访问记录、安全信号与封禁状态（独立时间范围，不影响安全总览与日志）。
          </p>
        </div>
        <div className={pageStyles.actions}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setRefreshKey((prev) => prev + 1)}
            disabled={loading}
          >
            <RefreshCw size={15} aria-hidden="true" />
            刷新
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={handleJevScan}
            loading={jevScanning}
          >
            <BrainCircuit size={15} aria-hidden="true" />
            {jevScanning ? "扫描中..." : "Jev 威胁扫描"}
          </Button>
        </div>
      </header>

      <div className={pageStyles.toolbar}>
        <SecurityFilterBar
          range={range}
          onRangeChange={handleRangeChange}
          host={host}
          onHostChange={handleHostChange}
        />
        <div className={styles.pageSizeWrap}>
          <Select
            label="每页条数"
            value={String(pageSize)}
            onValueChange={handlePageSizeChange}
            options={PAGE_SIZE_OPTIONS.map((size) => ({
              value: String(size),
              label: `${size} 条 / 页`,
            }))}
          />
        </div>
      </div>

      {jevLastRun && (
        <section className={styles.statusBar} aria-label="Jev 扫描状态">
          <div className={styles.statusBarMain}>
            <StatusDot
              status={
                jevLastRun.status === "failed"
                  ? "degraded"
                  : jevLastRun.status === "running" || jevLastRun.status === "queued"
                    ? "online"
                    : jevLastRun.shadow
                      ? "away"
                      : "online"
              }
              pulse={jevLastRun.status === "running" || jevLastRun.status === "queued"}
              size="sm"
              label={
                jevLastRun.status === "running" || jevLastRun.status === "queued"
                  ? "Jev 后台扫描运行中"
                  : jevLastRun.status === "failed"
                    ? "Jev 上次扫描失败"
                    : jevLastRun.shadow
                      ? "Jev 观察模式完成"
                      : "Jev 扫描已完成"
              }
            />
            {jevLastRun.status === "completed" && (
              <span>
                {jevLastRun.shadow
                  ? `评估 ${jevLastRun.evaluatedIps} 个 IP，命中阈值 ${jevLastRun.highRiskIps} 个（未封禁）`
                  : `评估 ${jevLastRun.evaluatedIps} 个 IP，自动封禁 ${jevLastRun.blockedIps} 个`}
              </span>
            )}
            {jevLastRun.status === "failed" && jevLastRun.error && (
              <span className={styles.fieldError}>{jevLastRun.error}</span>
            )}
          </div>
          {jevLastRun.batchId && (
            <span className={styles.monoText}>批次 {jevLastRun.batchId}</span>
          )}
        </section>
      )}

      <section className={pageStyles.tableCard}>
        <div className={styles.cardHeaderBar}>
          <div className={styles.cardTitleGroup}>
            <h2 className={styles.cardTitle}>访客汇总</h2>
            <p className={styles.cardDesc}>共 {total} 个独立 IP，点击「详情」查看完整画像与最近 20 条请求。</p>
          </div>
        </div>

        <div className={pageStyles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>最近访问时间</th>
                <th>访客 IP</th>
                <th>归属地</th>
                <th>最近请求</th>
                <th>安全信号</th>
                <th className={styles.numCol}>请求数</th>
                <th className={styles.actionsCol}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className={styles.loadingCell}>加载中...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className={styles.emptyCell}>当前范围暂无访客数据</td>
                </tr>
              ) : (
                items.map((item) => {
                  const busy = banningIp === item.ip;
                  const geo = [item.country, item.province].filter(Boolean).join(" · ") || "-";
                  const unbannable = item.blacklisted && canUnban(item);
                  const customBanned = item.blacklisted && !unbannable;
                  const hasSignals = item.blocked || item.riskTriggered || item.rateLimited;

                  return (
                    <tr key={item.ip}>
                      <td>
                        <span className={`${styles.monoText} ${styles.cellMuted}`}>
                          {formatTs(item.lastVisitAt)}
                        </span>
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <div className={styles.ipCell}>
                            <span className={styles.monoText}>{item.ip}</span>
                            <CopyButton value={item.ip} iconOnly variant="plain" label={`复制 ${item.ip}`} />
                          </div>
                          {item.blacklisted && (
                            <div className={styles.badgeList}>
                              <Badge
                                tone="danger"
                                size="sm"
                                title={
                                  [
                                    `所在分组：${item.blacklistNames.join("、")}`,
                                    item.jevBan ? describeJevBan(item.jevBan) : "",
                                  ]
                                    .filter(Boolean)
                                    .join("\n")
                                }
                              >
                                {item.jevBan ? "Jev 封禁" : "黑名单"}
                              </Badge>
                            </div>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className={styles.cellSub}>{geo}</span>
                      </td>
                      <td>
                        <div className={styles.cellStack}>
                          <div className={styles.ipCell}>
                            <Badge tone={statusTone(item.status)} size="sm">
                              {item.status || "-"}
                            </Badge>
                            <span className={`${styles.monoText} ${styles.truncate}`} title={`${item.host}${item.path}`}>
                              {item.host || "-"}
                            </span>
                          </div>
                          <span className={`${styles.monoText} ${styles.cellMuted} ${styles.truncate}`} title={item.path}>
                            {item.path || "/"}
                          </span>
                        </div>
                      </td>
                      <td>
                        {hasSignals ? (
                          <div className={styles.badgeList}>
                            {item.blocked && (
                              <Badge tone={blockReasonTone(item.blockReason)} size="sm">
                                {item.blockReason ? blockReasonLabel(item.blockReason) : "已拦截"}
                              </Badge>
                            )}
                            {item.riskTriggered && <Badge tone="warning" size="sm">风控</Badge>}
                            {item.rateLimited && <Badge tone="warning" size="sm">限流</Badge>}
                          </div>
                        ) : (
                          <Badge tone="success" size="sm">正常</Badge>
                        )}
                      </td>
                      <td className={styles.numCol}>
                        <span className={styles.monoText}>{item.requestCount}</span>
                      </td>
                      <td className={styles.actionsCol}>
                        <div className={styles.rowActions}>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(item)}>
                            <Eye size={14} aria-hidden="true" />
                            详情
                          </Button>
                          {unbannable ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              title={item.jevBan ? describeJevBan(item.jevBan) : `分组：${item.blacklistNames.join("、")}`}
                              onClick={() => handleUnban(item.ip)}
                            >
                              <Undo2 size={14} aria-hidden="true" />
                              {busy ? "处理中" : "解封"}
                            </Button>
                          ) : customBanned ? (
                            <Link className={styles.inlineLink} to="/security/access" title={`分组：${item.blacklistNames.join("、")}`}>
                              去访问控制管理
                            </Link>
                          ) : (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleBan(item.ip)}
                            >
                              <Ban size={14} aria-hidden="true" />
                              {busy ? "处理中" : "封禁"}
                            </Button>
                          )}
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
              第 {(safePage - 1) * pageSize + 1}-{Math.min(safePage * pageSize, total)} 条 / 共 {total} 条
            </span>
            <Pagination page={safePage} pageCount={pageCount} onPageChange={setPage} label="访客分页" />
          </div>
        )}
      </section>

      <Drawer open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DrawerContent
          title={drawerVisitor ? `访客画像 · ${drawerVisitor.ip}` : "访客详情"}
          description="完整聚合属性、Jev 判定依据以及该 IP 最近 20 条访问请求。"
          side="right"
          className={styles.drawerWide}
        >
          {drawerVisitor && (
            <div className={styles.drawerStack}>
              <section className={styles.drawerSection}>
                <h3 className={styles.drawerSectionTitle}>聚合信息</h3>
                <div className={styles.detailGrid}>
                  {[
                    ["访客 IP", drawerVisitor.ip],
                    ["当前封禁状态", drawerVisitor.blacklisted ? "已封禁" : "正常"],
                    ["所在黑名单", drawerVisitor.blacklistNames.join("、") || "-"],
                    ["最近访问时间", formatTs(drawerVisitor.lastVisitAt)],
                    ["IP 归属地", [drawerVisitor.country, drawerVisitor.province].filter(Boolean).join(" · ") || "-"],
                    ["状态码", String(drawerVisitor.status || "-")],
                    ["范围请求总数", String(drawerVisitor.requestCount)],
                    ["最近来源域名", drawerVisitor.refererHost || "-"],
                    ["最近来源页面", drawerVisitor.refererUrl || "-"],
                    ["最近受访域名", drawerVisitor.host || "-"],
                    ["最近受访页面", drawerVisitor.path || "-"],
                    ["是否被拦截", drawerVisitor.blocked ? "是" : "否"],
                    ["拦截原因", blockReasonLabel(drawerVisitor.blockReason)],
                    ["触发风控", drawerVisitor.riskTriggered ? "是" : "否"],
                    ["触发限流", drawerVisitor.rateLimited ? "是" : "否"],
                  ].map(([label, value]) => (
                    <div key={label} className={styles.detailItem}>
                      <span className={styles.detailLabel}>{label}</span>
                      <span className={`${styles.detailValue} ${styles.monoText}`}>{value}</span>
                    </div>
                  ))}
                </div>
              </section>

              {drawerVisitor.jevBan && (
                <section className={styles.jevCard}>
                  <h3 className={styles.jevTitle}>Jev 封禁依据</h3>
                  <div className={styles.detailGrid}>
                    {[
                      ["封禁主体", drawerVisitor.jevBan.subject],
                      ["判定风险", drawerVisitor.jevBan.risk == null ? "-" : `${Math.round(drawerVisitor.jevBan.risk * 100)}%`],
                      ["违规次数", String(drawerVisitor.jevBan.offenseCount)],
                      ["封禁时间", drawerVisitor.jevBan.bannedAt ? formatTs(drawerVisitor.jevBan.bannedAt) : "-"],
                      ["到期时间", drawerVisitor.jevBan.expiresAt ? formatTs(drawerVisitor.jevBan.expiresAt) : "永久"],
                      ["判定批次", drawerVisitor.jevBan.batchId || "-"],
                    ].map(([label, value]) => (
                      <div key={label} className={styles.detailItem}>
                        <span className={styles.detailLabel}>{label}</span>
                        <span className={`${styles.detailValue} ${styles.monoText}`}>{value}</span>
                      </div>
                    ))}
                  </div>
                  {drawerVisitor.jevBan.evidence.length > 0 && (
                    <div className={styles.drawerSection}>
                      <span className={styles.detailLabel}>可疑请求路径证据</span>
                      <ul className={styles.evidenceList}>
                        {drawerVisitor.jevBan.evidence.map((path) => (
                          <li key={path}>{path}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              <section className={styles.drawerSection}>
                <div className={pageStyles.sectionHeader}>
                  <h3 className={styles.drawerSectionTitle}>最近 20 条请求</h3>
                  <span className={pageStyles.paginationMeta}>共 {historyTotal} 条</span>
                </div>
                {historyLoading ? (
                  <p className={styles.fieldHint}>正在加载请求记录...</p>
                ) : historyItems.length === 0 ? (
                  <p className={styles.fieldHint}>当前时间范围内暂无请求记录。</p>
                ) : (
                  <div className={styles.historyList}>
                    {historyItems.map((req) => (
                      <div key={req.id} className={styles.historyRow}>
                        <div className={styles.historyTop}>
                          <div className={styles.badgeList}>
                            <Badge tone="neutral" size="sm">{req.method}</Badge>
                            <Badge tone={statusTone(req.status)} size="sm">{req.status}</Badge>
                            {req.blocked ? (
                              <Badge tone={blockReasonTone(req.blocked)} size="sm">
                                {blockReasonLabel(req.blocked)}
                              </Badge>
                            ) : null}
                          </div>
                          <span className={`${styles.monoText} ${styles.cellMuted}`}>
                            {formatTs(req.ts)} · {req.elapsedMs} ms
                          </span>
                        </div>
                        <div className={styles.historyPath}>
                          {req.host}{req.path || "/"}
                        </div>
                        {(req.refererUrl || req.os || req.browser) && (
                          <div className={styles.historyMeta}>
                            {[req.os, req.browser, req.refererUrl].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </DrawerContent>
      </Drawer>
    </div>
  );
}
