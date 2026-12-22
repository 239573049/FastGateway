import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CrownIcon,
  Delete02Icon,
  Link01Icon,
  Logout01Icon,
  Refresh01Icon,
  SentIcon,
  ServerStack01Icon,
  Unlink02Icon,
} from "@hugeicons/core-free-icons";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { Button } from "@/components/arc/button/button";
import { Badge } from "@/components/arc/badge/badge";
import { Input } from "@/components/arc/input/input";
import { Alert } from "@/components/arc/alert/alert";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { useDrawerItem } from "@/components/arc/drawer/drawer";
import { Icon } from "@/components/arc/lib/icons";
import { message } from "@/utils/toast";
import {
  ClusterRole,
  type ClusterNode,
  type ClusterState,
  dissolveCluster,
  generateInvite,
  getClusterState,
  joinCluster,
  leaveCluster,
  pushConfig,
  removeNode,
} from "@/services/ClusterService";
import pageStyles from "@/styles/page.module.css";
import styles from "./cluster.module.css";

const POLL_INTERVAL_MS = 5_000;

const formatTime = (value?: string) =>
  value ? new Date(value).toLocaleString("zh-CN") : "-";

const errMsg = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const ClusterPage = () => {
  const [searchParams] = useSearchParams();
  const [state, setState] = useState<ClusterState | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Server-safe origin lookup inside useEffect
  const [origin, setOrigin] = useState("");
  const endpointEdited = useRef(false);

  // Master / Standalone invite generation
  const [endpoint, setEndpoint] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [inviteExpiresAt, setInviteExpiresAt] = useState("");
  const [generating, setGenerating] = useState(false);

  // Standalone join flow
  const [joinCode, setJoinCode] = useState(() => searchParams.get("code") ?? "");
  const [nodeName, setNodeName] = useState("");
  const [joining, setJoining] = useState(false);

  // Master push state
  const [pushing, setPushing] = useState(false);

  // Explicit confirmation dialogs for destructive actions
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ClusterNode | null>(null);
  const displayRemoveTarget = useDrawerItem(removeTarget);
  const [removing, setRemoving] = useState(false);
  const [dissolveOpen, setDissolveOpen] = useState(false);
  const [dissolving, setDissolving] = useState(false);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    const currentOrigin = window.location.origin;
    setOrigin(currentOrigin);
    if (!endpointEdited.current) {
      setEndpoint(currentOrigin);
    }
  }, []);

  useEffect(() => {
    const queryCode = searchParams.get("code");
    if (queryCode) {
      setJoinCode(queryCode);
    }
  }, [searchParams]);

  const loadState = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) setRefreshing(true);
    try {
      const next = await getClusterState();
      if (seq !== loadSeqRef.current) return;
      setState(next);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      if (!silent) {
        message.error(`加载集群状态失败: ${errMsg(error)}`);
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setInitialLoading(false);
        if (!silent) setRefreshing(false);
      }
    }
  }, []);

  // Visibility-aware 5s polling
  useEffect(() => {
    void loadState(true);

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadState(true);
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadState(true);
      }
    };
    const handleFocus = () => {
      void loadState(true);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
    };
  }, [loadState]);

  const inviteUrl = useMemo(() => {
    if (!inviteCode || !origin) return "";
    return `${origin}/cluster?code=${encodeURIComponent(inviteCode)}`;
  }, [inviteCode, origin]);

  const masterStats = useMemo(() => {
    if (!state || state.role !== ClusterRole.Master) {
      return { online: 0, total: 0, synced: 0, pending: 0 };
    }
    const total = state.nodes.length;
    let online = 0;
    let pending = 0;
    for (const node of state.nodes) {
      if (node.online) online += 1;
      if (node.syncedVersion < state.syncedVersion) pending += 1;
    }
    return {
      online,
      total,
      synced: total - pending,
      pending,
    };
  }, [state]);

  const handleGenerateInvite = async () => {
    const trimmed = endpoint.trim();
    if (!trimmed) {
      message.error("请填写本网关对外地址");
      return;
    }
    setGenerating(true);
    try {
      const invite = await generateInvite(trimmed);
      setInviteCode(invite.code);
      setInviteExpiresAt(invite.expiresAt);
      message.success("接入码已生成，24 小时内有效");
      void loadState(true);
    } catch (error) {
      message.error(`生成接入码失败: ${errMsg(error)}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleJoin = async () => {
    const code = joinCode.trim();
    if (!code) {
      message.error("请粘贴主网关生成的接入码");
      return;
    }
    setJoining(true);
    try {
      await joinCluster(code, nodeName.trim());
      message.success("已加入集群，正在同步主网关配置");
      setJoinCode("");
      setNodeName("");
      void loadState(true);
    } catch (error) {
      message.error(`加入集群失败: ${errMsg(error)}`);
    } finally {
      setJoining(false);
    }
  };

  const handlePush = async () => {
    setPushing(true);
    try {
      await pushConfig();
      message.success("已向所有在线从节点推送配置");
      void loadState(true);
    } catch (error) {
      message.error(`推送配置失败: ${errMsg(error)}`);
    } finally {
      setPushing(false);
    }
  };

  const handleConfirmLeave = async () => {
    setLeaving(true);
    try {
      await leaveCluster();
      message.success("已退出集群，本网关恢复独立运行");
      setLeaveOpen(false);
      void loadState(true);
    } catch (error) {
      message.error(`退出集群失败: ${errMsg(error)}`);
    } finally {
      setLeaving(false);
    }
  };

  const handleConfirmRemoveNode = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await removeNode(removeTarget.id);
      message.success(`已移除节点 ${removeTarget.name}`);
      setRemoveTarget(null);
      void loadState(true);
    } catch (error) {
      message.error(`移除节点失败: ${errMsg(error)}`);
    } finally {
      setRemoving(false);
    }
  };

  const handleConfirmDissolve = async () => {
    setDissolving(true);
    try {
      await dissolveCluster();
      message.success("集群已解散，本网关恢复独立节点");
      setInviteCode("");
      setInviteExpiresAt("");
      setDissolveOpen(false);
      void loadState(true);
    } catch (error) {
      message.error(`解散集群失败: ${errMsg(error)}`);
    } finally {
      setDissolving(false);
    }
  };

  const renderRoleBadge = () => {
    if (!state) return null;
    switch (state.role) {
      case ClusterRole.Master:
        return <Badge tone="warning" size="sm">主网关 Master</Badge>;
      case ClusterRole.Worker:
        return <Badge tone="info" size="sm">从节点 Worker</Badge>;
      default:
        return <Badge tone="neutral" size="sm">独立节点</Badge>;
    }
  };

  const renderInviteResult = () => {
    if (!inviteCode) return null;
    return (
      <div className={styles.inviteBox}>
        <div className={styles.inviteHeader}>
          <span className={styles.inviteLabel}>接入码</span>
          <span className={styles.inviteExpiry}>有效期至 {formatTime(inviteExpiresAt)}</span>
        </div>
        <div className={styles.codeRow}>
          <code className={styles.codeValue}>{inviteCode}</code>
          <CopyButton
            value={inviteCode}
            label="复制接入码"
            onCopied={() => message.success("接入码已复制")}
          />
        </div>

        {inviteUrl ? (
          <>
            <div className={styles.inviteHeader}>
              <span className={styles.inviteLabel}>快捷加入链接</span>
            </div>
            <div className={styles.codeRow}>
              <a
                className={styles.inviteLinkValue}
                href={inviteUrl}
                target="_blank"
                rel="noreferrer"
              >
                {inviteUrl}
              </a>
              <CopyButton
                value={inviteUrl}
                label="复制链接"
                onCopied={() => message.success("加入链接已复制")}
              />
            </div>
          </>
        ) : null}

        <p className={styles.helperText}>
          若目标从节点通过其他域名访问，请将其地址前缀替换为从节点控制台地址并保留 ?code= 参数。
        </p>
      </div>
    );
  };

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <div className={pageStyles.titleRow}>
            <h1 className={pageStyles.title}>集群管理</h1>
            {renderRoleBadge()}
          </div>
          <p className={pageStyles.subtitle}>
            多节点分布式网关: 主网关统一管理配置，从节点自动同步并本地转发
          </p>
        </div>

        <div className={pageStyles.actions}>
          <Button
            type="button"
            variant="secondary"
            disabled={refreshing}
            onClick={() => void loadState(false)}
          >
            <Icon
              icon={Refresh01Icon}
              size={16}
              className={refreshing ? styles.iconSpin : undefined}
            />
            刷新状态
          </Button>
          {state?.role === ClusterRole.Master ? (
            <>
              <Button
                type="button"
                variant="primary"
                loading={pushing}
                onClick={() => void handlePush()}
              >
                <Icon icon={SentIcon} size={16} />
                推送配置
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={() => setDissolveOpen(true)}
              >
                <Icon icon={Delete02Icon} size={16} />
                解散集群
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {initialLoading || !state ? (
        <div className={styles.loadingCard}>
          <Skeleton label="正在加载集群状态" lines={5} />
        </div>
      ) : state.role === ClusterRole.Standalone ? (
        <section className={styles.dualGrid} aria-label="集群初始化与加入">
          <article className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>
                <Icon icon={CrownIcon} size={18} />
                升级为主网关
              </h2>
              <p className={styles.panelDesc}>
                生成节点接入码后，本网关将成为主网关；其他 FastGateway 凭接入码加入并自动同步全部配置。
              </p>
            </div>
            <div className={styles.panelBody}>
              <Input
                id="cluster-endpoint-standalone"
                label="本网关对外地址 (从节点回连用)"
                placeholder="https://gw-a.example.com:8080"
                value={endpoint}
                onChange={(event) => {
                  endpointEdited.current = true;
                  setEndpoint(event.target.value);
                }}
              />
              <div className={styles.panelActions}>
                <Button
                  type="button"
                  variant="primary"
                  loading={generating}
                  onClick={() => void handleGenerateInvite()}
                >
                  <Icon icon={Link01Icon} size={16} />
                  生成接入码
                </Button>
              </div>
              {renderInviteResult()}
            </div>
          </article>

          <article className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>
                <Icon icon={Unlink02Icon} size={18} />
                加入已有集群
              </h2>
              <p className={styles.panelDesc}>
                粘贴主网关生成的接入码，本网关将成为从节点并持续同步主网关的配置变更。
              </p>
            </div>
            <div className={styles.panelBody}>
              <Input
                id="cluster-join-code"
                label="接入码"
                placeholder="粘贴主网关生成的接入码"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value)}
                autoComplete="off"
              />
              <Input
                id="cluster-node-name"
                label="节点名称 (可选)"
                placeholder="默认使用主机名，如 gw-b"
                value={nodeName}
                onChange={(event) => setNodeName(event.target.value)}
              />
              <Alert tone="warning" title="本地配置将被主网关覆盖">
                加入集群后，本网关现有路由与安全配置将立即由主网关统一下发并覆盖。
              </Alert>
              <div className={styles.panelActions}>
                <Button
                  type="button"
                  variant="primary"
                  loading={joining}
                  onClick={() => void handleJoin()}
                >
                  <Icon icon={ServerStack01Icon} size={16} />
                  加入集群
                </Button>
              </div>
            </div>
          </article>
        </section>
      ) : state.role === ClusterRole.Master ? (
        <div className={pageStyles.section}>
          <section className={pageStyles.kpiGrid} aria-label="集群运行概览">
            <MetricCard
              label="在线从节点"
              value={masterStats.online}
              context={masterStats.total > 0 ? `共 ${masterStats.total} 个从节点` : "等待从节点接入"}
            />
            <MetricCard
              label="从节点总数"
              value={masterStats.total}
              context="已注册到当前主网关"
            />
            <MetricCard
              label="当前配置版本"
              value={state.syncedVersion}
              context="主网关最新配置版本号"
            />
            <MetricCard
              label="节点版本状态"
              value={masterStats.synced}
              suffix={` / ${masterStats.total}`}
              context={
                masterStats.total === 0
                  ? "暂无从节点"
                  : masterStats.pending > 0
                    ? `${masterStats.pending} 个节点待同步`
                    : "所有节点版本已对齐"
              }
            />
          </section>

          <section className={pageStyles.surfaceCard} aria-label="生成节点接入码">
            <div className={pageStyles.formStack}>
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>
                  <Icon icon={CrownIcon} size={18} />
                  生成节点接入码
                </h2>
                <p className={styles.panelDesc}>
                  在其他 FastGateway 的集群页面粘贴接入码，或通过快捷链接自动填充加入。
                </p>
              </div>
              <div className={styles.formInline}>
                <div className={styles.formGrow}>
                  <Input
                    id="cluster-endpoint-master"
                    label="本网关对外地址 (从节点回连用)"
                    placeholder="https://gw-a.example.com:8080"
                    value={endpoint}
                    onChange={(event) => {
                      endpointEdited.current = true;
                      setEndpoint(event.target.value);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="primary"
                  loading={generating}
                  onClick={() => void handleGenerateInvite()}
                >
                  <Icon icon={Link01Icon} size={16} />
                  生成接入码
                </Button>
              </div>
              {renderInviteResult()}
            </div>
          </section>

          <section className={pageStyles.section} aria-label="从节点列表">
            <div className={pageStyles.sectionHeader}>
              <div>
                <h2 className={pageStyles.sectionTitle}>从节点列表</h2>
                <p className={pageStyles.sectionDesc}>
                  配置变更后自动推送到所有在线从节点，也可手动点击右上角「推送配置」立即同步。
                </p>
              </div>
            </div>

            <div className={pageStyles.tableCard}>
              {state.nodes.length === 0 ? (
                <div className={styles.emptyTable}>
                  <EmptyState
                    icon={<Icon icon={ServerStack01Icon} size={20} />}
                    title="暂无从节点"
                    description="生成接入码后，在需要加入的网关打开 /cluster 页面粘贴即可完成接入。"
                  />
                </div>
              ) : (
                <div className={pageStyles.tableScroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>节点名称</th>
                        <th>在线状态</th>
                        <th>已同步版本</th>
                        <th>最后心跳</th>
                        <th>注册时间</th>
                        <th className={styles.tableAlignRight}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.nodes.map((node) => {
                        const needsSync = node.syncedVersion < state.syncedVersion;
                        return (
                          <tr key={node.id}>
                            <td className={styles.nodeName}>{node.name}</td>
                            <td>
                              <StatusDot
                                status={node.online ? "online" : "offline"}
                                label={node.online ? "在线" : "离线"}
                                size="sm"
                              />
                            </td>
                            <td>
                              <div className={styles.versionCell}>
                                <span>{node.online ? node.syncedVersion : "-"}</span>
                                {node.online && needsSync ? (
                                  <Badge tone="warning" size="sm">待同步</Badge>
                                ) : null}
                              </div>
                            </td>
                            <td className={styles.timeCell}>
                              {node.online ? formatTime(node.lastSeen) : "-"}
                            </td>
                            <td className={styles.timeCell}>{formatTime(node.registeredAt)}</td>
                            <td className={styles.tableAlignRight}>
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                onClick={() => setRemoveTarget(node)}
                              >
                                移除节点
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        <section className={styles.workerWrap} aria-label="从节点状态">
          <div className={pageStyles.group}>
            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <span className={pageStyles.rowTitle}>同步连接状态</span>
                <p className={pageStyles.rowHint}>
                  本网关的配置由主网关统一下发，本地修改将在下次同步时被覆盖。
                </p>
              </div>
              <StatusDot
                status={state.connected ? "online" : "away"}
                label={state.connected ? "同步通道在线" : "连接同步中"}
                pulse={!state.connected}
                announce
              />
            </div>

            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <span className={pageStyles.rowTitle}>节点名称</span>
              </div>
              <span className={styles.nodeName}>{state.nodeName || "-"}</span>
            </div>

            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <span className={pageStyles.rowTitle}>主网关地址</span>
              </div>
              <div className={styles.workerEndpoint}>
                <code className={styles.endpointCode}>{state.masterEndpoint || "-"}</code>
                {state.masterEndpoint ? (
                  <CopyButton
                    value={state.masterEndpoint}
                    label="复制主网关地址"
                    iconOnly
                    variant="plain"
                    onCopied={() => message.success("已复制主网关地址")}
                  />
                ) : null}
              </div>
            </div>

            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <span className={pageStyles.rowTitle}>已同步配置版本</span>
              </div>
              <span className={`${pageStyles.mono} ${pageStyles.tabular}`}>
                {state.syncedVersion || "-"}
              </span>
            </div>

            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <span className={pageStyles.rowTitle}>最后同步时间</span>
              </div>
              <span className={styles.timeCell}>{formatTime(state.lastSyncTime)}</span>
            </div>

            <div className={styles.workerFooter}>
              <p className={styles.helperText}>
                退出后保留最后一次同步的配置，本网关将恢复独立运行。
              </p>
              <Button
                type="button"
                variant="danger"
                onClick={() => setLeaveOpen(true)}
              >
                <Icon icon={Logout01Icon} size={16} />
                退出集群
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Confirmation: Worker leave cluster */}
      <Dialog open={leaveOpen} onOpenChange={(next) => !next && setLeaveOpen(false)}>
        <DialogContent
          title="退出集群"
          description="确认将本网关从主网关集群中分离吗?"
        >
          <p className={styles.helperText}>
            退出后将断开与主网关 <span className={styles.highlightCode}>{state?.masterEndpoint || "-"}</span> 的配置同步通道。
            本网关会保留最后一次同步的配置并恢复独立运行，后续变更不再自动同步。
          </p>
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              disabled={leaving}
              onClick={() => setLeaveOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={leaving}
              onClick={() => void handleConfirmLeave()}
            >
              确认退出
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation: Master remove worker node */}
      <Dialog open={removeTarget !== null} onOpenChange={(next) => !next && setRemoveTarget(null)}>
        <DialogContent
          title="移除从节点"
          description="确认从集群中移除此从节点吗?"
        >
          <p className={styles.helperText}>
            移除节点 <span className={styles.highlightCode}>{displayRemoveTarget?.name}</span> 后，
            该节点将无法继续接收主网关配置推送，若需重新加入必须使用新的接入码。
          </p>
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              disabled={removing}
              onClick={() => setRemoveTarget(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={removing}
              onClick={() => void handleConfirmRemoveNode()}
            >
              确认移除
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirmation: Master dissolve cluster */}
      <Dialog open={dissolveOpen} onOpenChange={(next) => !next && setDissolveOpen(false)}>
        <DialogContent
          title="解散集群"
          description="此操作将解除主网关与所有从节点的绑定关系。"
        >
          <p className={styles.helperText}>
            解散后，本网关将恢复为独立节点，所有已接入的从节点 ({state?.nodes.length ?? 0} 个) 将停止同步并保留各自最后一次同步的配置。
            已生成的接入码将同时失效。
          </p>
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              disabled={dissolving}
              onClick={() => setDissolveOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={dissolving}
              onClick={() => void handleConfirmDissolve()}
            >
              确认解散
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ClusterPage;
