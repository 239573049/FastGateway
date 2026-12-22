import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Add01Icon,
  Clock01Icon,
  Delete02Icon,
  EyeIcon,
  Globe02Icon,
  Refresh01Icon,
  ServerStack01Icon,
} from "@hugeicons/core-free-icons";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { Button } from "@/components/arc/button/button";
import { Badge } from "@/components/arc/badge/badge";
import { SearchField } from "@/components/arc/search-field/search-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { useDrawerItem } from "@/components/arc/drawer/drawer";
import { Icon } from "@/components/arc/lib/icons";
import { message } from "@/utils/toast";
import { deleteTunnel, getTunnelList, type TunnelNode } from "@/services/TunnelService";
import { CreateNodeWizard } from "./components/CreateNodeWizard";
import { NodeDetailSheet } from "./components/NodeDetailSheet";
import pageStyles from "@/styles/page.module.css";
import styles from "./tunnel.module.css";

const POLL_INTERVAL_MS = 10_000;

type StatusFilter = "all" | "online" | "offline" | "disabled";
type ViewMode = "cards" | "list";

const formatTime = (value?: string) =>
  value ? new Date(value).toLocaleString("zh-CN") : "从未连接";

const STATUS_OPTIONS = [
  { value: "all", label: "全部" },
  { value: "online", label: "在线" },
  { value: "offline", label: "离线" },
  { value: "disabled", label: "已禁用" },
];

const VIEW_OPTIONS = [
  { value: "cards", label: "卡片" },
  { value: "list", label: "列表" },
];

const TunnelPage = () => {
  const [nodes, setNodes] = useState<TunnelNode[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [createOpen, setCreateOpen] = useState(false);
  const [detailNode, setDetailNode] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TunnelNode | null>(null);
  const displayDeleteTarget = useDrawerItem(deleteTarget);
  const [deleting, setDeleting] = useState(false);
  const loadSeqRef = useRef(0);

  const loadNodes = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) setRefreshing(true);
    try {
      const response = await getTunnelList();
      if (seq !== loadSeqRef.current) return;
      if (!response || response.success === false) {
        throw new Error(response?.message || "加载节点列表失败");
      }
      setNodes(response.data || []);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      if (!silent) {
        message.error(`加载节点列表失败: ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setInitialLoading(false);
        if (!silent) setRefreshing(false);
      }
    }
  }, []);

  // Visibility-aware 10s silent polling
  useEffect(() => {
    void loadNodes(true);

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadNodes(true);
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadNodes(true);
      }
    };
    const handleFocus = () => {
      void loadNodes(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
    };
  }, [loadNodes]);

  const metrics = useMemo(() => {
    let onlineCount = 0;
    let proxyTotal = 0;
    let autoRegisteredCount = 0;

    for (const node of nodes) {
      if (node.isOnline) onlineCount += 1;
      proxyTotal += node.proxyCount;
      if (node.autoRegistered) autoRegisteredCount += 1;
    }

    return {
      total: nodes.length,
      onlineCount,
      proxyTotal,
      autoRegisteredCount,
    };
  }, [nodes]);

  const filteredNodes = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return nodes.filter((node) => {
      if (statusFilter === "online" && !node.isOnline) return false;
      if (statusFilter === "offline" && node.isOnline) return false;
      if (statusFilter === "disabled" && node.enabled) return false;

      if (!keyword) return true;
      return (
        node.name.toLowerCase().includes(keyword) ||
        node.description.toLowerCase().includes(keyword)
      );
    });
  }, [nodes, search, statusFilter]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const response = await deleteTunnel(deleteTarget.name);
      if (!response || response.success === false) {
        throw new Error(response?.message || "删除节点失败");
      }
      message.success(`节点 ${deleteTarget.name} 已删除`);
      if (detailNode === deleteTarget.name) {
        setDetailNode(null);
      }
      setDeleteTarget(null);
      void loadNodes(true);
    } catch (error) {
      message.error(`删除节点失败: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>隧道节点</h1>
          <p className={pageStyles.subtitle}>
            管理内网穿透节点、一次性接入密钥及客户端上报的代理规则
          </p>
        </div>

        <div className={pageStyles.actions}>
          <Button
            type="button"
            variant="secondary"
            disabled={refreshing}
            onClick={() => void loadNodes(false)}
          >
            <Icon
              icon={Refresh01Icon}
              size={16}
              className={refreshing ? styles.iconSpin : undefined}
            />
            刷新
          </Button>
          <Button type="button" variant="primary" onClick={() => setCreateOpen(true)}>
            <Icon icon={Add01Icon} size={16} />
            新建节点
          </Button>
        </div>
      </header>

      <section className={pageStyles.kpiGrid} aria-label="隧道节点概览">
        <MetricCard
          label="节点总数"
          value={metrics.total}
          context="已登记的隧道节点"
        />
        <MetricCard
          label="在线节点"
          value={metrics.onlineCount}
          context={metrics.total > 0 ? `共 ${metrics.total} 个节点` : "暂无在线连接"}
        />
        <MetricCard
          label="上报代理总数"
          value={metrics.proxyTotal}
          context="汇总客户端上报规则"
        />
        <MetricCard
          label="自动注册节点数"
          value={metrics.autoRegisteredCount}
          context="由客户端首次接入自动创建"
        />
      </section>

      <div className={pageStyles.toolbar}>
        <div className={styles.searchWrap}>
          <SearchField
            label="搜索节点"
            placeholder="按名称或描述搜索..."
            value={search}
            onValueChange={setSearch}
          />
        </div>

        <div className={styles.toolbarMeta}>
          <SegmentedControl
            label="节点状态筛选"
            options={STATUS_OPTIONS}
            value={statusFilter}
            onValueChange={(value) => setStatusFilter(value as StatusFilter)}
          />
          <SegmentedControl
            label="视图模式"
            options={VIEW_OPTIONS}
            value={viewMode}
            onValueChange={(value) => setViewMode(value as ViewMode)}
          />
        </div>
      </div>

      {initialLoading ? (
        <div className={styles.loadingCard}>
          <Skeleton label="正在加载隧道节点" lines={5} />
        </div>
      ) : nodes.length === 0 ? (
        <div className={styles.emptyCard}>
          <EmptyState
            icon={<Icon icon={ServerStack01Icon} size={20} />}
            title="还没有隧道节点"
            description="请先在「服务管理」中为某个监听服务开启「启用隧道」，再创建节点并获取一次性密钥，在内网机器上启动 TunnelClient 即可接入。"
            action={
              <Button type="button" variant="primary" onClick={() => setCreateOpen(true)}>
                <Icon icon={Add01Icon} size={16} />
                新建节点
              </Button>
            }
          />
        </div>
      ) : filteredNodes.length === 0 ? (
        <div className={styles.emptyCard}>
          <EmptyState
            title="没有符合条件的节点"
            description="尝试调整搜索关键词或切换状态筛选条件。"
            action={
              <Button type="button" variant="secondary" onClick={resetFilters}>
                清除筛选
              </Button>
            }
          />
        </div>
      ) : viewMode === "cards" ? (
        <section className={styles.cardGrid} aria-label="节点卡片列表">
          {filteredNodes.map((node) => (
            <article key={node.name} className={styles.nodeCard}>
              <div className={styles.nodeCardHeader}>
                <div className={styles.nodeIdentity}>
                  <div className={styles.nodeNameRow}>
                    <h2 className={styles.nodeName} title={node.name}>
                      {node.name}
                    </h2>
                    <CopyButton
                      value={node.name}
                      label={`复制节点名 ${node.name}`}
                      iconOnly
                      variant="plain"
                      onCopied={() => message.success("已复制节点名称")}
                    />
                  </div>
                  <p className={styles.nodeDesc} title={node.description || "暂无描述"}>
                    {node.description || "暂无描述"}
                  </p>
                </div>

                <StatusDot
                  status={node.isOnline ? "online" : "offline"}
                  label={node.isOnline ? "在线" : "离线"}
                  size="sm"
                />
              </div>

              <div className={styles.nodeMetaList}>
                <div className={styles.nodeMetaRow}>
                  <span className={styles.metaLabel}>
                    <Icon icon={Clock01Icon} size={14} />
                    最近连接
                  </span>
                  <span className={styles.metaValue}>{formatTime(node.lastConnectTime)}</span>
                </div>
                <div className={styles.nodeMetaRow}>
                  <span className={styles.metaLabel}>
                    <Icon icon={Globe02Icon} size={14} />
                    代理规则
                  </span>
                  <span className={styles.metaValue}>{node.proxyCount} 条</span>
                </div>
              </div>

              <div className={styles.nodeFooter}>
                <div className={styles.badgeRow}>
                  {!node.enabled ? <Badge tone="danger" size="sm">已禁用</Badge> : null}
                  {node.autoRegistered ? <Badge tone="info" size="sm">自动注册</Badge> : null}
                  {node.enabled && !node.autoRegistered ? (
                    <Badge tone="neutral" size="sm">手动创建</Badge>
                  ) : null}
                </div>

                <div className={styles.cardActions}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setDetailNode(node.name)}
                  >
                    <Icon icon={EyeIcon} size={14} />
                    管理详情
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label={`删除节点 ${node.name}`}
                    onClick={() => setDeleteTarget(node)}
                  >
                    <Icon icon={Delete02Icon} size={14} />
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </section>
      ) : (
        <section className={pageStyles.tableCard} aria-label="节点表格列表">
          <div className={pageStyles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>节点</th>
                  <th>状态</th>
                  <th>属性</th>
                  <th>代理规则</th>
                  <th>最近连接</th>
                  <th className={styles.tableAlignRight}>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredNodes.map((node) => (
                  <tr key={node.name}>
                    <td>
                      <div className={styles.tableNameCell}>
                        <div className={styles.tableNameLine}>
                          <span className={styles.tableNameText} title={node.name}>
                            {node.name}
                          </span>
                          <CopyButton
                            value={node.name}
                            label={`复制节点名 ${node.name}`}
                            iconOnly
                            variant="plain"
                            onCopied={() => message.success("已复制节点名称")}
                          />
                        </div>
                        <span className={styles.tableDescText} title={node.description || "暂无描述"}>
                          {node.description || "暂无描述"}
                        </span>
                      </div>
                    </td>
                    <td>
                      <StatusDot
                        status={node.isOnline ? "online" : "offline"}
                        label={node.isOnline ? "在线" : "离线"}
                        size="sm"
                      />
                    </td>
                    <td>
                      <div className={styles.badgeRow}>
                        {!node.enabled ? <Badge tone="danger" size="sm">已禁用</Badge> : null}
                        {node.autoRegistered ? <Badge tone="info" size="sm">自动注册</Badge> : null}
                        {node.enabled && !node.autoRegistered ? (
                          <Badge tone="neutral" size="sm">手动创建</Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className={pageStyles.tabular}>{node.proxyCount} 条</td>
                    <td className={pageStyles.tabular}>{formatTime(node.lastConnectTime)}</td>
                    <td className={styles.tableAlignRight}>
                      <div className={styles.tableActions}>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setDetailNode(node.name)}
                        >
                          管理详情
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => setDeleteTarget(node)}
                        >
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <CreateNodeWizard
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadNodes(true)}
      />

      <NodeDetailSheet
        nodeName={detailNode}
        open={detailNode !== null}
        onClose={() => setDetailNode(null)}
        onChanged={() => void loadNodes(true)}
      />

      <Dialog open={deleteTarget !== null} onOpenChange={(next) => !next && setDeleteTarget(null)}>
        <DialogContent
          title="删除隧道节点"
          description="删除操作不可撤销，请确认影响范围。"
        >
          <p className={styles.helperText}>
            确认删除节点 <span className={styles.deleteHighlight}>{displayDeleteTarget?.name}</span> 吗?
            在线客户端将被立即断开，其上报的所有代理路由也会同步清理，且节点密钥不可恢复。
          </p>
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={deleting}
              onClick={() => void handleDelete()}
            >
              确认删除
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default TunnelPage;
