import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Stepper, type StepperStep } from "@/components/arc/stepper/stepper";
import { Input } from "@/components/arc/input/input";
import { Textarea } from "@/components/arc/textarea/textarea";
import { Button } from "@/components/arc/button/button";
import { Alert } from "@/components/arc/alert/alert";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { CodeBlock } from "@/components/arc/code-block/code-block";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Icon } from "@/components/arc/lib/icons";
import { RELEASES_URL } from "@/constants/security";
import { message } from "@/utils/toast";
import {
  createTunnelNode,
  getTunnelClientConfig,
  getTunnelDetail,
  type TunnelClientConfig,
} from "@/services/TunnelService";
import pageStyles from "@/styles/page.module.css";
import styles from "../tunnel.module.css";

interface CreateNodeWizardProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

const NODE_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const POLL_INTERVAL_MS = 3_000;

const WIZARD_STEPS: StepperStep[] = [
  { id: "create", label: "创建节点", description: "设置节点名称与备注" },
  { id: "connect", label: "连接客户端", description: "保存密钥并启动客户端" },
];

export const CreateNodeWizard = ({ open, onClose, onCreated }: CreateNodeWizardProps) => {
  const [step, setStep] = useState<0 | 1>(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [nameError, setNameError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [createdName, setCreatedName] = useState("");
  const [nodeKey, setNodeKey] = useState("");
  const [clientConfig, setClientConfig] = useState<TunnelClientConfig | null>(null);
  const [online, setOnline] = useState(false);

  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasOpenRef = useRef(false);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  const resetState = useCallback(() => {
    stopPolling();
    setStep(0);
    setName("");
    setDescription("");
    setNameError("");
    setSubmitting(false);
    setCreatedName("");
    setNodeKey("");
    setClientConfig(null);
    setOnline(false);
  }, [stopPolling]);

  // Reset on next open (instead of on close) so exit animation doesn't flash step 0
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      resetState();
    } else if (!open) {
      stopPolling();
    }
    wasOpenRef.current = open;
    return stopPolling;
  }, [open, resetState, stopPolling]);

  useEffect(() => {
    if (!open || step !== 1 || online || !createdName) return;

    let cancelled = false;
    pollTimer.current = setInterval(async () => {
      if (cancelled || document.visibilityState === "hidden") return;
      try {
        const response = await getTunnelDetail(createdName);
        if (cancelled) return;
        if (response?.success && response.data?.isOnline) {
          setOnline(true);
          stopPolling();
          onCreated();
        }
      } catch {
        // Silent retry while waiting for first heartbeat
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [open, step, online, createdName, stopPolling, onCreated]);

  const handleClose = () => {
    stopPolling();
    onClose();
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setNameError("请输入节点名称");
      return;
    }
    if (!NODE_NAME_PATTERN.test(trimmedName)) {
      setNameError("仅支持字母、数字、短横线 (-) 和下划线 (_)，长度 1 至 64 个字符");
      return;
    }

    setNameError("");
    setSubmitting(true);
    try {
      const created = await createTunnelNode({
        name: trimmedName,
        description: description.trim(),
      });
      if (!created?.success || !created.data?.name || !created.data?.nodeKey) {
        throw new Error(created?.message || "创建节点失败");
      }
      setCreatedName(created.data.name);
      setNodeKey(created.data.nodeKey);

      try {
        const config = await getTunnelClientConfig(created.data.name);
        if (!config?.success || !config.data) {
          throw new Error(config?.message || "获取接入配置失败");
        }
        setClientConfig(config.data);
      } catch (configError) {
        message.warning(
          `节点已创建，但获取接入配置失败: ${configError instanceof Error ? configError.message : String(configError)}`,
        );
      }

      setStep(1);
      onCreated();
    } catch (error) {
      message.error(`创建节点失败: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadJson = () => {
    if (!clientConfig?.tunnelJson) return;
    const blob = new Blob([clientConfig.tunnelJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "tunnel.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        className={styles.wizardDialog}
        title={step === 0 ? "新建隧道节点" : `连接节点 ${createdName}`}
        description={
          step === 0
            ? "创建节点后将生成一次性密钥，客户端凭服务器地址、节点名和密钥接入网关。"
            : "请先保存一次性密钥，并在内网机器上启动 TunnelClient 完成首次连接。"
        }
      >
        <div className={styles.wizardBody}>
          <div className={styles.stepperWrap}>
            <Stepper
              steps={WIZARD_STEPS}
              current={online ? WIZARD_STEPS.length : step}
              label="创建隧道节点步骤"
              completeLabel="节点已成功上线"
            />
          </div>

          {step === 0 ? (
            <form
              className={pageStyles.formStack}
              onSubmit={(event) => {
                event.preventDefault();
                void handleCreate();
              }}
            >
              <Input
                id="tunnel-node-name"
                label="节点名称"
                placeholder="例如: home-server"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (nameError) setNameError("");
                }}
                description="仅支持字母、数字、-、_，最长 64 字符；创建后不可修改。"
                error={nameError || undefined}
                autoComplete="off"
                autoFocus
              />

              <Textarea
                id="tunnel-node-description"
                label="节点描述 (可选)"
                placeholder="例如: 办公室测试环境或家庭 NAS"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
              />

              <div className={pageStyles.dialogFooter}>
                <Button type="button" variant="secondary" onClick={handleClose} disabled={submitting}>
                  取消
                </Button>
                <Button type="submit" variant="primary" loading={submitting}>
                  创建并生成密钥
                </Button>
              </div>
            </form>
          ) : (
            <div className={pageStyles.formStack}>
              <div className={styles.wizardStatusRow}>
                <div className={styles.wizardStatusMeta}>
                  <span className={styles.wizardStatusLabel}>客户端连接状态</span>
                  <span className={styles.wizardStatusNode}>{createdName}</span>
                </div>
                <StatusDot
                  status={online ? "online" : "away"}
                  label={online ? "已上线" : "等待连接"}
                  pulse={!online}
                  announce
                />
              </div>

              <Alert tone="warning" title="密钥仅显示一次，请妥善保存">
                <p className={styles.helperText}>
                  关闭此向导后将无法再次查看完整密钥。如遗失，可在节点详情中重置密钥。
                </p>
                <div className={styles.keyRow}>
                  <code className={styles.keyValue}>{nodeKey}</code>
                  <CopyButton
                    value={nodeKey}
                    label="复制密钥"
                    onCopied={() => message.success("已复制节点密钥")}
                  />
                </div>
              </Alert>

              {clientConfig && !clientConfig.hasTunnelServer ? (
                <Alert tone="info" title="尚未检测到已启用隧道的网关服务">
                  <p className={styles.helperText}>
                    请前往{" "}
                    <Link className={styles.inlineLink} to="/server" onClick={handleClose}>
                      服务管理 (/server)
                    </Link>{" "}
                    为某个监听服务开启「启用隧道」并保存重启，客户端才能正常建立连接。
                  </p>
                </Alert>
              ) : null}

              <Tabs defaultValue="command">
                <TabsList>
                  <TabsTrigger value="command">快速启动命令</TabsTrigger>
                  <TabsTrigger value="json">tunnel.json 配置</TabsTrigger>
                  <TabsTrigger value="download">下载客户端</TabsTrigger>
                </TabsList>

                <TabsContent value="command">
                  <div className={styles.tabPanelStack}>
                    <p className={styles.helperText}>
                      下载 TunnelClient 后执行以下命令即可接入，可使用 --proxy 域名=本地地址 追加代理规则。
                    </p>
                    {clientConfig?.command ? (
                      <CodeBlock
                        language="bash"
                        filename="启动命令"
                        code={clientConfig.command}
                      />
                    ) : (
                      <p className={styles.helperText}>
                        暂无启动命令，请在节点详情中刷新或重置密钥后查看。
                      </p>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="json">
                  <div className={styles.tabPanelStack}>
                    <p className={styles.helperText}>
                      下载配置文件后按需修改 Proxy 列表，然后运行 ./TunnelClient -c ./tunnel.json。
                    </p>
                    <CodeBlock
                      language="json"
                      filename="tunnel.json"
                      code={clientConfig?.tunnelJson || "{}"}
                      maxLines={14}
                    />
                    <div className={styles.tabActionRow}>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleDownloadJson}
                        disabled={!clientConfig?.tunnelJson}
                      >
                        <Icon icon={Download01Icon} size={14} />
                        下载 tunnel.json
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="download">
                  <div className={styles.tabPanelStack}>
                    <p className={styles.helperText}>
                      前往 GitHub Releases 获取对应平台 (Linux / Windows / macOS) 的 TunnelClient 压缩包，解压后配合启动命令或配置文件运行。
                    </p>
                    <div className={styles.tabActionRow}>
                      <a
                        className={styles.inlineLink}
                        href={RELEASES_URL}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <span className={styles.iconInline}>
                          打开 GitHub Releases
                          <Icon icon={ArrowUpRight01Icon} size={14} />
                        </span>
                      </a>
                    </div>
                    <p className={styles.helperText}>
                      Linux 部署可参考仓库中的 tunnel.service 示例将其注册为 systemd 守护服务。
                    </p>
                  </div>
                </TabsContent>
              </Tabs>

              <div className={pageStyles.dialogFooter}>
                <Button type="button" variant="primary" onClick={handleClose}>
                  完成并关闭
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
