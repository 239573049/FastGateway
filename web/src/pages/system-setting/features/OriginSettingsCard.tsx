import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, RefreshCw, RotateCcw } from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { ConfirmMorph } from "@/components/arc/confirm-morph/confirm-morph";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Textarea } from "@/components/arc/textarea/textarea";
import {
  getOriginSettings,
  resetOriginSettings,
  setOriginSettings,
  type OriginSettings,
} from "@/services/SettingService";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../system-setting.module.css";

function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const MAX_ORIGIN_RULES = 200;
const MAX_ORIGIN_LENGTH = 512;
const DNS_HOST_REGEX =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function validateOriginEntry(entry: string): string | null {
  if (entry.length > MAX_ORIGIN_LENGTH) {
    return `单条来源不能超过 ${MAX_ORIGIN_LENGTH} 个字符：${entry}`;
  }
  if (entry === "*") {
    return "不支持通配符 *，请填写具体来源（含协议）或 *.example.com";
  }
  if (/[\s\\]/.test(entry)) {
    return `来源不能包含空白或反斜杠：${entry}`;
  }

  const bareWildcard = entry.startsWith("*.");
  if (bareWildcard && entry.includes(":")) {
    return `裸通配来源不支持协议或端口：${entry}`;
  }

  const wildcard =
    bareWildcard ||
    /^https?:\/\/\*\./i.test(entry);

  const input = bareWildcard
    ? `https://placeholder.${entry.slice(2)}`
    : wildcard
      ? entry.replace("*.", "placeholder.")
      : entry;

  const sep = input.indexOf("://");
  if (sep <= 0) {
    return `请以 http://、https:// 或 *. 开头：${entry}`;
  }
  const afterScheme = input.slice(sep + 3);
  if (/[/?#]/.test(afterScheme)) {
    return `来源不能包含路径、查询参数或锚点：${entry}`;
  }
  if (afterScheme.includes("@")) {
    return `来源不能包含用户信息：${entry}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return `URL 格式无效：${entry}`;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `仅支持 http 或 https 协议：${entry}`;
  }
  if (!parsed.hostname || parsed.username || parsed.password || parsed.hostname.includes("*")) {
    return `无效的来源配置：${entry}`;
  }

  if (wildcard) {
    const prefix = "placeholder.";
    if (!parsed.hostname.toLowerCase().startsWith(prefix)) {
      return `通配来源格式无效：${entry}`;
    }
    const baseHost = parsed.hostname.slice(prefix.length);
    if (!baseHost.includes(".") || !DNS_HOST_REGEX.test(baseHost)) {
      return `通配来源域名无效：${entry}`;
    }
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(baseHost)) {
      return `通配来源不支持 IP 地址：${entry}`;
    }
  }

  return null;
}

export default function OriginSettingsCard() {
  const [settings, setSettings] = useState<OriginSettings | null>(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const apply = (value: OriginSettings) => {
    setSettings(value);
    setText(value.origins.join("\n"));
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getOriginSettings();
      if (!res?.success || !res.data) {
        throw new Error(res?.message || "读取跨域来源设置失败");
      }
      apply(res.data);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "读取跨域来源设置失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const parsedOrigins = useMemo(() => parseLines(text), [text]);
  const invalidEntryError = useMemo(() => {
    if (parsedOrigins.length > MAX_ORIGIN_RULES) {
      return `最多允许 ${MAX_ORIGIN_RULES} 个来源（当前 ${parsedOrigins.length} 个）`;
    }
    for (const entry of parsedOrigins) {
      const err = validateOriginEntry(entry);
      if (err) return err;
    }
    return null;
  }, [parsedOrigins]);

  const savedText = settings ? settings.origins.join("\n") : "";
  const dirty = !loading && !loadError && settings !== null && text !== savedText;

  const markSaved = () => {
    setSavedNotice(true);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 3000);
  };

  const handleSave = async () => {
    if (invalidEntryError) {
      setSaveError(invalidEntryError);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const res = await setOriginSettings(parsedOrigins);
      if (!res?.success || !res.data) {
        setSaveError(res?.message || "保存跨域来源设置失败");
        return;
      }
      apply(res.data);
      markSaved();
      message.success("跨域来源设置已保存并生效");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存跨域来源设置失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaveError(null);
    setSavedNotice(false);
    const res = await resetOriginSettings();
    if (!res?.success || !res.data) {
      const err = res?.message || "恢复默认跨域来源失败";
      setSaveError(err);
      throw new Error(err);
    }
    apply(res.data);
    markSaved();
    message.success("已恢复配置文件/环境变量默认跨域来源");
  };

  return (
    <section className={pageStyles.group} aria-labelledby="cors-origins-title">
      <div className={styles.groupHeader}>
        <div className={styles.groupTitleWrap}>
          <div className={styles.groupTitleRow}>
            <h2 id="cors-origins-title" className={styles.groupTitle}>
              CORS 允许源
            </h2>
            {settings ? (
              <Badge tone={settings.isOverride ? "info" : "neutral"} size="sm" dot>
                {settings.isOverride ? "控制台覆盖" : "配置文件/环境变量默认"}
              </Badge>
            ) : null}
          </div>
          <p className={styles.groupDesc}>
            控制网关 WebSocket 的 Origin 校验和网关自身的 CORS，代理路由的 HTTP CORS 仍由上游处理。保存后立即生效，仅影响新请求。
          </p>
        </div>
      </div>

      {loading ? (
        <div className={styles.skeletonPad}>
          <Skeleton lines={4} label="正在加载 CORS 配置" />
        </div>
      ) : loadError ? (
        <div className={styles.groupBody}>
          <Alert tone="danger" title="无法读取 CORS 允许源">
            <p>{loadError}</p>
            <div className={styles.alertFooter}>
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                <RefreshCw size={14} aria-hidden="true" />
                重试
              </Button>
            </div>
          </Alert>
        </div>
      ) : settings ? (
        <>
          <div className={styles.groupBody}>
            <Textarea
              id="cors-origins"
              label="允许的来源（每行一个）"
              rows={6}
              className={styles.monoInput}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setSaveError(null);
                setSavedNotice(false);
              }}
              placeholder={"https://office.example.com\nhttps://*.example.com\n*.example.com"}
              spellCheck={false}
              description="例如 *.example.com 允许任意层级子域、HTTP/HTTPS 和任意端口（不包含根域）。带协议时须匹配协议及端口；留空则拒绝所有带 Origin 的跨域请求。"
              error={invalidEntryError ?? undefined}
            />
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
                  <span className={styles.saveStatusDirty}>
                    有未保存的更改（共 {parsedOrigins.length} 条）
                  </span>
                </>
              ) : savedNotice ? (
                <span className={styles.saveStatusSaved}>
                  <Check size={14} aria-hidden="true" /> 已保存
                </span>
              ) : (
                <span>共 {settings.origins.length} 条规则生效中</span>
              )}
            </div>
            <div className={styles.saveActions}>
              {dirty ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    setText(savedText);
                    setSaveError(null);
                    setSavedNotice(false);
                  }}
                >
                  还原
                </Button>
              ) : null}
              <ConfirmMorph
                label="恢复默认"
                icon={<RotateCcw size={14} aria-hidden="true" />}
                prompt="恢复为配置文件/环境变量默认值？"
                confirmLabel="确认恢复"
                cancelLabel="取消"
                pendingLabel="恢复中"
                doneLabel="已恢复"
                errorLabel="恢复失败"
                retryLabel="重试"
                tone="neutral"
                disabled={saving || !settings.isOverride}
                onConfirm={handleReset}
              />
              <Button
                variant="primary"
                size="sm"
                loading={saving}
                disabled={saving || Boolean(invalidEntryError) || !dirty}
                onClick={() => void handleSave()}
              >
                保存配置
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
