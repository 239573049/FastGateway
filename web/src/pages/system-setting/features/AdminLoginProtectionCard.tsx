import { useCallback, useEffect, useRef, useState } from "react";
import { Check, RefreshCw } from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { RadioCards, type RadioCardOption } from "@/components/arc/radio-cards/radio-cards";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import {
  ADMIN_CLIENT_IP_SOURCE_KEY,
  ADMIN_CLIENT_IP_SOURCE_OPTIONS,
  getSetting,
  setSetting,
} from "@/services/SettingService";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../system-setting.module.css";

const DEFAULT_SOURCE = "Default";

const SOURCE_DESCRIPTIONS: Record<string, string> = {
  Default: "直接读取 TCP 连接远端地址，控制台直接对外访问时保持默认。",
  XForwardedFor: "读取 X-Forwarded-For 首个 IP，适用于前置 Nginx 或多层反向代理。",
  XRealIp: "读取 X-Real-IP 请求头，适用于单层反向代理写入真实客户端地址。",
  CfConnectingIp: "读取 CF-Connecting-IP 请求头，仅适用于流量经过 Cloudflare。",
};

const RADIO_OPTIONS: RadioCardOption[] = ADMIN_CLIENT_IP_SOURCE_OPTIONS.map((option) => ({
  value: option.value,
  label: option.label,
  description: SOURCE_DESCRIPTIONS[option.value] ?? "",
}));

export default function AdminLoginProtectionCard() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [source, setSource] = useState(DEFAULT_SOURCE);
  const [savedSource, setSavedSource] = useState(DEFAULT_SOURCE);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getSetting(ADMIN_CLIENT_IP_SOURCE_KEY);
      if (res && res.success === false) {
        throw new Error(res.message || "读取后台客户端 IP 来源失败");
      }
      const value = typeof res?.data === "string" ? res.data : "";
      const current = ADMIN_CLIENT_IP_SOURCE_OPTIONS.some((o) => o.value === value)
        ? value
        : DEFAULT_SOURCE;
      setSource(current);
      setSavedSource(current);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "读取后台客户端 IP 来源失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = !loading && !loadError && source !== savedSource;

  const handleChange = (next: string) => {
    setSource(next);
    setSaveError(null);
    setSavedNotice(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const res = await setSetting(ADMIN_CLIENT_IP_SOURCE_KEY, source);
      if (res && res.success === false) {
        setSaveError(res.message || "保存失败");
        return;
      }
      setSavedSource(source);
      setSavedNotice(true);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 3000);
      message.success("后台客户端 IP 来源已保存");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={pageStyles.group} aria-labelledby="admin-ip-source-title">
      <div className={styles.groupHeader}>
        <div className={styles.groupTitleWrap}>
          <h2 id="admin-ip-source-title" className={styles.groupTitle}>
            后台客户端 IP 来源
          </h2>
          <p className={styles.groupDesc}>
            同一 IP 10 分钟内失败 5 次触发渐进延迟，20 次锁定 15 分钟（24 小时内再犯逐级升至 1/6/24 小时）；同网段累计失败 60 次锁定整个网段。锁定期内可在风控事件页手动解除。
          </p>
        </div>
      </div>

      {loading ? (
        <div className={styles.skeletonPad}>
          <Skeleton lines={4} label="正在加载后台客户端 IP 来源配置" />
        </div>
      ) : loadError ? (
        <div className={styles.groupBody}>
          <Alert tone="danger" title="无法读取后台客户端 IP 来源">
            <p>{loadError}</p>
            <div className={styles.alertFooter}>
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                <RefreshCw size={14} aria-hidden="true" />
                重试
              </Button>
            </div>
          </Alert>
        </div>
      ) : (
        <>
          <div className={styles.groupBody}>
            <RadioCards
              layout="grid"
              minColumnWidth={220}
              options={RADIO_OPTIONS}
              value={source}
              onValueChange={handleChange}
              aria-label="后台客户端 IP 来源"
            />

            <Alert tone="warning" title="反向代理配置风险提示">
              控制台直接对外访问时请保持默认。仅当控制台前置了 Nginx、CDN 等可信反向代理并由它覆盖写入该请求头时才修改：否则前置代理时所有访客会共用代理 IP 导致一人触发全员锁定；直连时误用请求头则可被伪造绕过限制。
            </Alert>

            {saveError ? (
              <Alert tone="danger" title="保存失败" onDismiss={() => setSaveError(null)}>
                {saveError}
              </Alert>
            ) : null}
          </div>

          <div className={styles.saveBar}>
            <div className={styles.saveStatus}>
              {dirty ? (
                <>
                  <span className={styles.dirtyDot} aria-hidden="true" />
                  <span className={styles.saveStatusDirty}>有未保存的更改</span>
                </>
              ) : savedNotice ? (
                <span className={styles.saveStatusSaved}>
                  <Check size={14} aria-hidden="true" /> 已保存
                </span>
              ) : (
                <span>
                  当前生效：{ADMIN_CLIENT_IP_SOURCE_OPTIONS.find((o) => o.value === savedSource)?.label ?? savedSource}
                </span>
              )}
            </div>
            <div className={styles.saveActions}>
              {dirty ? (
                <Button variant="ghost" size="sm" disabled={saving} onClick={() => handleChange(savedSource)}>
                  还原
                </Button>
              ) : null}
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                disabled={saving || !dirty}
                onClick={() => void handleSave()}
              >
                保存更改
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
