import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight01Icon,
  Download01Icon,
  Key01Icon,
  Refresh01Icon,
  RotateClockwiseIcon,
} from "@hugeicons/core-free-icons";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Switch } from "@/components/arc/switch/switch";
import { Alert } from "@/components/arc/alert/alert";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { CodeBlock } from "@/components/arc/code-block/code-block";
import { ConfirmMorph } from "@/components/arc/confirm-morph/confirm-morph";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Icon } from "@/components/arc/lib/icons";
import { message } from "@/utils/toast";
import {
  getTunnelClientConfig,
  getTunnelDetail,
  regenerateTunnelNodeKey,
  updateTunnelNode,
  type TunnelNode,
  type TunnelProxyOverrideInput,
} from "@/services/TunnelService";
import styles from "../tunnel.module.css";

interface NodeDetailSheetProps {
  nodeName: string | null;
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const formatTime = (value?: string) =>
  value ? new Date(value).toLocaleString("zh-CN") : "暂无";

export const NodeDetailSheet = ({ nodeName, open, onClose, onChanged }: NodeDetailSheetProps) => {
  const displayName = useDrawerItem(nodeName);
  const [node, setNode] = useState<TunnelNode | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [tunnelJson, setTunnelJson] = useState("");
  const [regeneratedKey, setRegeneratedKey] = useState("");
  const [keyCopied, setKeyCopied] = useState(false);
  const [closeWarnOpen, setCloseWarnOpen] = useState(false);
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [savingProxyId, setSavingProxyId] = useState<string | null>(null);
  const [resettingOverrides, setResettingOverrides] = useState(false);

  const activeNodeRef = useRef<string | null>(null);
  const loadedNodeNameRef = useRef<string | null>(null);
  const detailSeqRef = useRef(0);
  const configSeqRef = useRef(0);

  const loadDetail = useCallback(async (target: string) => {
    const seq = ++detailSeqRef.current;
    try {
      const response = await getTunnelDetail(target);
      if (seq !== detailSeqRef.current || activeNodeRef.current !== target) return;
      if (!response?.success || !response.data) {
        throw new Error(response?.message || "加载节点详情失败");
      }
      loadedNodeNameRef.current = target;
      setDetailError(null);
      setNode(response.data);
    } catch (error) {
      if (seq !== detailSeqRef.current || activeNodeRef.current !== target) return;
      const msg = error instanceof Error ? error.message : String(error);
      setDetailError(msg);
      throw error;
    }
  }, []);

  const loadClientConfig = useCallback(async (target: string) => {
    const seq = ++configSeqRef.current;
    try {
      const response = await getTunnelClientConfig(target);
      if (seq !== configSeqRef.current || activeNodeRef.current !== target) return;
      if (!response?.success || !response.data) {
        throw new Error(response?.message || "获取接入配置失败");
      }
      setCommand(response.data.command || "");
      setTunnelJson(response.data.tunnelJson || "");
    } catch {
      if (seq !== configSeqRef.current || activeNodeRef.current !== target) return;
      setCommand("");
      setTunnelJson("");
    }
  }, []);

  useEffect(() => {
    if (!open || !nodeName) {
      activeNodeRef.current = null;
      detailSeqRef.current += 1;
      configSeqRef.current += 1;
      return;
    }

    activeNodeRef.current = nodeName;
    setRegeneratedKey("");
    setKeyCopied(false);
    setCloseWarnOpen(false);
    setDetailError(null);

    if (loadedNodeNameRef.current !== nodeName) {
      setNode(null);
      setCommand("");
      setTunnelJson("");
    }

    setLoading(true);
    const currentTarget = nodeName;
    Promise.all([
      loadDetail(currentTarget).catch((error) => {
        if (activeNodeRef.current === currentTarget) {
          message.error(`加载节点详情失败: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
      loadClientConfig(currentTarget),
    ]).finally(() => {
      if (activeNodeRef.current === currentTarget) {
        setLoading(false);
      }
    });
  }, [open, nodeName, loadDetail, loadClientConfig]);

  const handleRetryDetail = () => {
    if (!nodeName) return;
    setDetailError(null);
    setLoading(true);
    const currentTarget = nodeName;
    Promise.all([
      loadDetail(currentTarget).catch((error) => {
        if (activeNodeRef.current === currentTarget) {
          message.error(`加载节点详情失败: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
      loadClientConfig(currentTarget),
    ]).finally(() => {
      if (activeNodeRef.current === currentTarget) {
        setLoading(false);
      }
    });
  };

  const requestClose = () => {
    if (regeneratedKey && !keyCopied) {
      setCloseWarnOpen(true);
      return;
    }
    onClose();
  };

  const forceClose = () => {
    setCloseWarnOpen(false);
    onClose();
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    if (!node) return;
    setSavingEnabled(true);
    try {
      const response = await updateTunnelNode(node.name, { enabled });
      if (!response || response.success === false) {
        throw new Error(response?.message || "更新节点状态失败");
      }
      message.success(enabled ? "节点已启用" : "节点已禁用并断开连接");
      await loadDetail(node.name);
      onChanged();
    } catch (error) {
      message.error(`更新节点状态失败: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSavingEnabled(false);
    }
  };

  const handleSaveDescription = async (next: string) => {
    if (!node) return;
    const trimmed = next.trim();
    try {
      const response = await updateTunnelNode(node.name, { description: trimmed });
      if (!response || response.success === false) {
        throw new Error(response?.message || "保存描述失败");
      }
      setNode((prev) => (prev ? { ...prev, description: trimmed } : prev));
      message.success("节点描述已保存");
      onChanged();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      message.error(`保存描述失败: ${msg}`);
      throw error;
    }
  };

  const handleToggleProxy = async (proxyId: string, enabled: boolean) => {
    if (!node) return;
    setSavingProxyId(proxyId);

    // Replace full override array; entries matching client-reported state are removed
    const overrides: TunnelProxyOverrideInput[] = node.proxies
      .map((proxy) => ({
        proxy,
        nextEnabled: proxy.id === proxyId ? enabled : proxy.effectiveEnabled,
      }))
      .filter(({ proxy, nextEnabled }) => nextEnabled !== proxy.reportedEnabled)
      .map(({ proxy, nextEnabled }) => ({ proxyId: proxy.id, enabled: nextEnabled }));

    try {
      const response = await updateTunnelNode(node.name, { proxyOverrides: overrides });
      if (!response || response.success === false) {
        throw new Error(response?.message || "更新代理规则失败");
      }
      message.success("代理规则状态已更新");
      await loadDetail(node.name);
      onChanged();
    } catch (error) {
      message.error(`更新代理规则失败: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSavingProxyId(null);
    }
  };

  const handleResetAllOverrides = async () => {
    if (!node) return;
    setResettingOverrides(true);
    try {
      const response = await updateTunnelNode(node.name, { proxyOverrides: [] });
      if (!response || response.success === false) {
        throw new Error(response?.message || "重置覆盖失败");
      }
      message.success("已重置所有代理覆盖，恢复客户端上报状态");
      await loadDetail(node.name);
      onChanged();
    } catch (error) {
      message.error(`重置覆盖失败: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setResettingOverrides(false);
    }
  };

  const handleRegenerateKey = async () => {
    if (!node) return;
    try {
      const response = await regenerateTunnelNodeKey(node.name);
      if (!response?.success || !response.data?.nodeKey) {
        throw new Error(response?.message || "重置密钥失败");
      }
      setRegeneratedKey(response.data.nodeKey);
      setKeyCopied(false);
      message.success("密钥已重置，旧密钥立即失效");
      await loadClientConfig(node.name);
      onChanged();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      message.error(`重置密钥失败: ${msg}`);
      throw error;
    }
  };

  const handleDownloadJson = () => {
    if (!tunnelJson) return;
    const blob = new Blob([tunnelJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "tunnel.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const hasOverrides = node ? node.proxies.some((proxy) => proxy.overridden) : false;

  return (
    <>
      <Drawer open={open} onOpenChange={(next) => !next && requestClose()}>
        <DrawerContent
          className={styles.drawerPanel}
          title={displayName || "节点详情"}
          description="管理节点连接状态、备注信息、密钥及上报的代理规则"
        >
          {loading && !node ? (
            <Skeleton label="正在加载节点详情" lines={6} />
          ) : detailError && !node ? (
            <Alert tone="danger" title="加载节点详情失败">
              <p>{detailError}</p>
              <div className={styles.confirmFooter}>
                <Button type="button" variant="secondary" size="sm" onClick={handleRetryDetail}>
                  <Icon icon={Refresh01Icon} size={14} />
                  重试
                </Button>
              </div>
            </Alert>
          ) : !node ? (
            <Skeleton label="正在加载节点详情" lines={6} />
          ) : (
            <div className={styles.drawerStack}>
              <div className={styles.drawerHeaderMeta}>
                <div className={styles.badgeRow}>
                  <StatusDot
                    status={node.isOnline ? "online" : "offline"}
                    label={node.isOnline ? "在线" : "离线"}
                  />
                  {!node.enabled ? <Badge tone="danger" size="sm">已禁用</Badge> : null}
                  {node.autoRegistered ? <Badge tone="info" size="sm">自动注册</Badge> : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void loadDetail(node.name).catch((error) => {
                      message.error(`加载节点详情失败: ${error instanceof Error ? error.message : String(error)}`);
                    });
                    void loadClientConfig(node.name);
                  }}
                >
                  <Icon icon={Refresh01Icon} size={14} />
                  刷新
                </Button>
              </div>

              {/* Node summary & controls */}
              <section className={styles.drawerSection}>
                <h3 className={styles.drawerSectionTitle}>基本信息与状态</h3>
                <div className={styles.infoGrid}>
                  <div className={styles.infoRow}>
                    <span className={styles.infoLabel}>启用节点</span>
                    <Switch
                      checked={node.enabled}
                      disabled={savingEnabled}
                      onCheckedChange={(checked) => void handleToggleEnabled(checked)}
                      aria-label="启用节点"
                    />
                  </div>
                  <div className={styles.infoRow}>
                    <span className={styles.infoLabel}>节点描述</span>
                    <div className={styles.descEditBox}>
                      <InlineEdit
                        value={node.description}
                        onSave={handleSaveDescription}
                        label="节点描述"
                        placeholder="点击添加描述"
                        variant="body"
                      />
                    </div>
                  </div>
                  <div className={styles.infoRow}>
                    <span className={styles.infoLabel}>最近连接时间</span>
                    <span className={styles.infoValue}>{formatTime(node.lastConnectTime)}</span>
                  </div>
                  <div className={styles.infoRow}>
                    <span className={styles.infoLabel}>创建时间</span>
                    <span className={styles.infoValue}>{formatTime(node.createdAt)}</span>
                  </div>
                  <div className={styles.infoRow}>
                    <span className={styles.infoLabel}>心跳间隔</span>
                    <span className={styles.infoValue}>
                      {node.heartbeatInterval > 0 ? `${node.heartbeatInterval} 秒` : "暂无"}
                    </span>
                  </div>
                </div>
              </section>

              {/* Key management */}
              <section className={styles.drawerSection}>
                <div className={styles.drawerSectionHeader}>
                  <h3 className={styles.drawerSectionTitle}>
                    <Icon icon={Key01Icon} size={16} />
                    密钥管理
                  </h3>
                  <ConfirmMorph
                    label="重置密钥"
                    prompt="重置后旧密钥立即失效，确认？"
                    confirmLabel="确认重置"
                    cancelLabel="取消"
                    pendingLabel="重置中"
                    doneLabel="已重置"
                    errorLabel="重置失败"
                    retryLabel="重试"
                    tone="danger"
                    onConfirm={handleRegenerateKey}
                  />
                </div>

                {regeneratedKey ? (
                  <Alert tone="warning" title={keyCopied ? "新密钥已复制" : "新密钥仅显示一次，请立即保存"}>
                    <p className={styles.keyWarningText}>
                      请更新客户端启动参数或 tunnel.json 中的密钥后再重新连接。
                    </p>
                    <div className={styles.keyRow}>
                      <code className={styles.keyValue}>{regeneratedKey}</code>
                      <CopyButton
                        value={regeneratedKey}
                        label="复制新密钥"
                        onCopied={() => {
                          setKeyCopied(true);
                          message.success("已复制新密钥");
                        }}
                      />
                    </div>
                  </Alert>
                ) : (
                  <p className={styles.helperText}>
                    节点密钥仅在创建或重置时完整展示一次。如疑似泄露或遗失，可点击右侧重置密钥。
                  </p>
                )}
              </section>

              {/* Client configuration */}
              <section className={styles.drawerSection}>
                <div className={styles.drawerSectionHeader}>
                  <h3 className={styles.drawerSectionTitle}>客户端接入配置</h3>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleDownloadJson}
                    disabled={!tunnelJson}
                  >
                    <Icon icon={Download01Icon} size={14} />
                    下载 tunnel.json
                  </Button>
                </div>
                {command ? (
                  <CodeBlock
                    language="bash"
                    filename="启动命令"
                    code={command}
                  />
                ) : (
                  <p className={styles.helperText}>
                    暂无启动命令，请刷新或重置密钥后查看。
                  </p>
                )}
              </section>

              {/* Reported proxies */}
              <section className={styles.drawerSection}>
                <div className={styles.drawerSectionHeader}>
                  <h3 className={styles.drawerSectionTitle}>
                    上报代理规则 ({node.proxies.length})
                  </h3>
                  {hasOverrides ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={resettingOverrides}
                      onClick={() => void handleResetAllOverrides()}
                    >
                      <Icon icon={RotateClockwiseIcon} size={14} />
                      重置所有覆盖
                    </Button>
                  ) : null}
                </div>

                {node.proxies.length === 0 ? (
                  <div className={styles.emptyInline}>
                    客户端尚未上报代理规则。请在客户端 tunnel.json 中配置 Proxy 列表后重启客户端。
                  </div>
                ) : (
                  <div className={styles.proxyList}>
                    {node.proxies.map((proxy) => (
                      <div key={proxy.id} className={styles.proxyCard}>
                        <div className={styles.proxyInfo}>
                          <div className={styles.proxyRouteLine}>
                            <code className={styles.routeChip}>{proxy.route || "/"}</code>
                            <span className={styles.proxyArrow} aria-hidden="true">
                              <Icon icon={ArrowRight01Icon} size={14} />
                            </span>
                            <code className={styles.routeChip}>{proxy.localRemote}</code>
                            {proxy.overridden ? (
                              <Badge tone="warning" size="sm">已覆盖</Badge>
                            ) : null}
                          </div>

                          {proxy.domains.length > 0 ? (
                            <div className={styles.proxyMetaLine}>
                              {proxy.domains.map((domain) => (
                                <Badge key={domain} tone="neutral" size="sm" variant="outline">
                                  {domain}
                                </Badge>
                              ))}
                            </div>
                          ) : null}

                          {proxy.description ? (
                            <p className={styles.proxyDesc}>{proxy.description}</p>
                          ) : null}
                        </div>

                        <Switch
                          checked={proxy.effectiveEnabled}
                          disabled={savingProxyId === proxy.id || resettingOverrides}
                          onCheckedChange={(checked) => void handleToggleProxy(proxy.id, checked)}
                          aria-label={`切换代理规则 ${proxy.route || "/"}`}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </DrawerContent>
      </Drawer>

      {/* Warn if closing drawer while a freshly generated key has not been copied */}
      <Dialog open={closeWarnOpen} onOpenChange={(next) => !next && setCloseWarnOpen(false)}>
        <DialogContent
          title="尚未复制新密钥"
          description="您刚重置了节点密钥但尚未点击复制。关闭抽屉后将无法再次查看完整密钥，只能重新生成。"
        >
          <div className={styles.keyRow}>
            <code className={styles.keyValue}>{regeneratedKey}</code>
            <CopyButton
              value={regeneratedKey}
              label="复制"
              onCopied={() => {
                setKeyCopied(true);
                message.success("已复制新密钥");
              }}
            />
          </div>
          <div className={styles.confirmFooter}>
            <Button type="button" variant="secondary" onClick={() => setCloseWarnOpen(false)}>
              返回保存
            </Button>
            <Button type="button" variant="danger" onClick={forceClose}>
              仍要关闭
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
};
