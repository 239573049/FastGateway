import { useCallback, useEffect, useRef, useState } from "react";
import { Check, RefreshCw, RotateCcw } from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { ConfirmMorph } from "@/components/arc/confirm-morph/confirm-morph";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { PasswordField } from "@/components/arc/password-field/password-field";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import {
  getPeerAccelerationSettings,
  updatePeerAccelerationSettings,
  type PeerAccelerationSettings,
} from "@/services/SettingService";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../system-setting.module.css";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function PeerAccelerationSettingsCard() {
  const [settings, setSettings] = useState<PeerAccelerationSettings | null>(null);
  const [secretInput, setSecretInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const res = await getPeerAccelerationSettings();
      if (!res?.success || !res.data) {
        throw new Error(res?.message || "读取节点加速配置失败");
      }
      setSettings(res.data);
      if (!isRefresh) {
        setSecretInput(res.data.secret ?? "");
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "读取节点加速配置失败，请稍后重试");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const trimmedSecret = secretInput.trim();
  const savedSecret = settings?.secret ?? "";
  const secretInvalid =
    trimmedSecret.length > 256
      ? "共享密钥长度不能超过 256 个字符"
      : trimmedSecret.length > 0 && trimmedSecret.length < 16
        ? "共享密钥长度至少需要 16 个字符"
        : trimmedSecret.length === 0 && settings !== null && savedSecret.length > 0
          ? "共享密钥不能为空"
          : null;
  const dirty = !loading && !loadError && settings !== null && trimmedSecret !== savedSecret;

  const markSaved = () => {
    setSavedNotice(true);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 3000);
  };

  const handleSave = async () => {
    if (trimmedSecret.length < 16 || trimmedSecret.length > 256) {
      setSaveError("共享密钥长度需在 16 到 256 个字符之间");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const res = await updatePeerAccelerationSettings({ secret: trimmedSecret });
      if (!res?.success || !res.data) {
        setSaveError(res?.message || "保存节点加速密钥失败");
        return;
      }
      setSettings(res.data);
      setSecretInput(res.data.secret ?? "");
      markSaved();
      message.success("全局节点加速密钥已保存");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存失败，请确认密钥长度至少为 16 个字符");
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    setSaveError(null);
    setSavedNotice(false);
    const res = await updatePeerAccelerationSettings({ regenerate: true });
    if (!res?.success || !res.data) {
      const err = res?.message || "重新生成密钥失败";
      setSaveError(err);
      throw new Error(err);
    }
    setSettings(res.data);
    setSecretInput(res.data.secret ?? "");
    markSaved();
    message.success("已重新生成全局节点加速密钥");
  };

  return (
    <div className={styles.stackGap}>
      <section className={pageStyles.group} aria-labelledby="peer-accel-title">
        <div className={styles.groupHeader}>
          <div className={styles.groupTitleWrap}>
            <div className={styles.groupTitleRow}>
              <h2 id="peer-accel-title" className={styles.groupTitle}>
                FG-Link 节点间加速协议
              </h2>
              {settings ? (
                <Badge tone={settings.http3Supported ? "success" : "warning"} size="sm">
                  {settings.http3Supported ? "HTTP/3 (QUIC) 就绪" : "仅 HTTP/2"}
                </Badge>
              ) : null}
            </div>
            <p className={styles.groupDesc}>
              用于边缘 FastGateway 节点与源站节点间的低延迟互联。将本节点全局密钥复制到对端节点（或填入路由独立密钥）即可启用跨洋加速与安全验签。
            </p>
          </div>
          {settings ? (
            <StatusDot
              status={settings.http3Supported ? "online" : "away"}
              tone={settings.http3Supported ? "success" : "warning"}
              label={settings.http3Supported ? "已检测到 libmsquic" : "未检测到 libmsquic"}
            />
          ) : null}
        </div>

        {loading ? (
          <div className={styles.skeletonPad}>
            <Skeleton lines={4} label="正在加载节点加速配置" />
          </div>
        ) : loadError || !settings ? (
          <div className={styles.groupBody}>
            <Alert tone="danger" title="无法读取节点加速配置">
              <p>{loadError || "未获取到配置数据"}</p>
              <div className={styles.alertFooter}>
                <Button variant="secondary" size="sm" onClick={() => void load(false)}>
                  <RefreshCw size={14} aria-hidden="true" />
                  重试
                </Button>
              </div>
            </Alert>
          </div>
        ) : (
          <>
            <div className={styles.groupBody}>
              <div className={styles.secretRow}>
                <PasswordField
                  id="peer-global-secret"
                  label="全局节点加速共享密钥"
                  value={secretInput}
                  onChange={(e) => {
                    setSecretInput(e.target.value);
                    setSaveError(null);
                    setSavedNotice(false);
                  }}
                  placeholder="至少 16 位字符的共享密钥"
                  className={styles.monoInput}
                  description={
                    secretInvalid
                      ? undefined
                      : settings.secretConfigured && settings.secretHint
                        ? `当前已配置（${settings.secretHint}），重新生成后需同步更新对端节点。`
                        : "密钥长度至少 16 个字符，用于在节点间验证 FG-Link 签名。"
                  }
                  messages={{ showPassword: "显示密钥", hidePassword: "隐藏密钥" }}
                />
                <CopyButton
                  value={trimmedSecret || settings.secret}
                  label="复制密钥"
                  disabled={!trimmedSecret && !settings.secret}
                  onCopied={() => message.success("已复制节点加速密钥")}
                />
              </div>
              {secretInvalid ? <p className={styles.validationNote}>{secretInvalid}</p> : null}

              {saveError ? (
                <Alert tone="danger" title="操作失败" onDismiss={() => setSaveError(null)}>
                  {saveError}
                </Alert>
              ) : null}
            </div>

            <div className={styles.saveBar}>
              <div className={styles.saveStatus}>
                {dirty ? (
                  <>
                    <span className={styles.dirtyDot} aria-hidden="true" />
                    <span className={styles.saveStatusDirty}>密钥有未保存的更改</span>
                  </>
                ) : savedNotice ? (
                  <span className={styles.saveStatusSaved}>
                    <Check size={14} aria-hidden="true" /> 已保存
                  </span>
                ) : (
                  <span>{settings.secretConfigured ? "全局密钥已配置" : "尚未配置全局密钥"}</span>
                )}
              </div>
              <div className={styles.saveActions}>
                {dirty ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      setSecretInput(savedSecret);
                      setSaveError(null);
                      setSavedNotice(false);
                    }}
                  >
                    还原
                  </Button>
                ) : null}
                <ConfirmMorph
                  label="重新生成密钥"
                  icon={<RotateCcw size={14} aria-hidden="true" />}
                  prompt="生成新密钥？对端节点需同步更新"
                  confirmLabel="确认生成"
                  cancelLabel="取消"
                  pendingLabel="生成中"
                  doneLabel="已生成"
                  errorLabel="生成失败"
                  retryLabel="重试"
                  tone="danger"
                  disabled={saving}
                  onConfirm={handleRegenerate}
                />
                <Button
                  variant="primary"
                  size="sm"
                  loading={saving}
                  disabled={saving || Boolean(secretInvalid) || !dirty}
                  onClick={() => void handleSave()}
                >
                  保存密钥
                </Button>
              </div>
            </div>
          </>
        )}
      </section>

      <section className={pageStyles.group} aria-labelledby="peer-telemetry-title">
        <div className={styles.groupHeader}>
          <div className={styles.groupTitleWrap}>
            <h2 id="peer-telemetry-title" className={styles.groupTitle}>
              实时加速链路遥测
            </h2>
            <p className={styles.groupDesc}>
              展示当前活跃 FG-Link 节点的传输协议、往返延迟（RTT）、降级次数与压缩节省字节数。
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={refreshing}
            disabled={loading || refreshing}
            onClick={() => void load(true)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            刷新遥测
          </Button>
        </div>

        {loading ? (
          <div className={styles.skeletonPad}>
            <Skeleton lines={3} label="正在加载链路遥测" />
          </div>
        ) : settings && settings.endpoints.length === 0 ? (
          <div className={styles.groupBody}>
            <EmptyState
              title="暂无活跃加速节点"
              description="在任意服务的路由配置中勾选「对端为 FastGateway 节点」后，系统将自动预热并在此展示实时延迟与压缩统计。"
            />
          </div>
        ) : settings ? (
          <div className={styles.telemetryList}>
            {settings.endpoints.map((ep) => {
              const reqSaved = Math.max(0, ep.compressedRequestBytesIn - ep.compressedRequestBytesOut);
              const respSaved = Math.max(0, ep.compressedResponseBytesIn - ep.compressedResponseBytesOut);
              const totalSaved = reqSaved + respSaved;

              return (
                <div key={ep.endpoint} className={styles.telemetryRow}>
                  <div className={styles.telemetryInfo}>
                    <div className={styles.telemetryHead}>
                      <StatusDot
                        status={ep.healthy ? "online" : "offline"}
                        tone={ep.healthy ? "success" : "danger"}
                        label={ep.healthy ? "健康" : "异常"}
                        showLabel={false}
                      />
                      <span className={styles.telemetryEndpoint}>{ep.endpoint}</span>
                      <Badge tone={ep.healthy ? "info" : "danger"} size="sm">
                        {ep.activeTransport}
                      </Badge>
                    </div>
                    <div className={styles.telemetryStats}>
                      <span>H3 RTT: {ep.http3RttMs != null ? `${ep.http3RttMs} ms` : "-"}</span>
                      <span>H2 RTT: {ep.http2RttMs != null ? `${ep.http2RttMs} ms` : "-"}</span>
                      <span>请求: {ep.totalRequests.toLocaleString("en-US")}</span>
                      <span>降级: {ep.fallbacks.toLocaleString("en-US")}</span>
                      <span>压缩节省: {totalSaved > 0 ? formatBytes(totalSaved) : "-"}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>
    </div>
  );
}
