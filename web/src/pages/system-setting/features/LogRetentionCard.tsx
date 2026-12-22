import { useCallback, useEffect, useRef, useState } from "react";
import { Check, RefreshCw } from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import {
  LOG_RETENTION_KEY,
  LOG_RETENTION_OPTIONS,
  getSetting,
  setSetting,
} from "@/services/SettingService";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../system-setting.module.css";

const DEFAULT_RETENTION = "7";

const SEGMENT_OPTIONS = LOG_RETENTION_OPTIONS.map((option) => ({
  value: option.value,
  label: option.value === "7" ? "7 天 (默认)" : option.label,
}));

export default function LogRetentionCard() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [retention, setRetention] = useState(DEFAULT_RETENTION);
  const [savedRetention, setSavedRetention] = useState(DEFAULT_RETENTION);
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
      const res = await getSetting(LOG_RETENTION_KEY);
      if (res && res.success === false) {
        throw new Error(res.message || "读取日志保留周期失败");
      }
      const value = typeof res?.data === "string" ? res.data : "";
      const current = LOG_RETENTION_OPTIONS.some((o) => o.value === value)
        ? value
        : DEFAULT_RETENTION;
      setRetention(current);
      setSavedRetention(current);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "读取日志保留周期失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = !loading && !loadError && retention !== savedRetention;

  const handleChange = (next: string) => {
    setRetention(next);
    setSaveError(null);
    setSavedNotice(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const res = await setSetting(LOG_RETENTION_KEY, retention);
      if (res && res.success === false) {
        setSaveError(res.message || "保存日志保留周期失败");
        return;
      }
      setSavedRetention(retention);
      setSavedNotice(true);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 3000);
      message.success("日志保留周期已保存");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={pageStyles.group} aria-labelledby="log-retention-title">
      <div className={styles.groupHeader}>
        <div className={styles.groupTitleWrap}>
          <h2 id="log-retention-title" className={styles.groupTitle}>
            日志保留周期
          </h2>
          <p className={styles.groupDesc}>
            访问明细日志（请求记录）的保留天数，超过保留期的日志由后台每小时自动清理一次；聚合统计数据不受影响。
          </p>
        </div>
      </div>

      {loading ? (
        <div className={styles.skeletonPad}>
          <Skeleton lines={2} label="正在加载日志保留周期" />
        </div>
      ) : loadError ? (
        <div className={styles.groupBody}>
          <Alert tone="danger" title="无法读取日志保留周期">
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
          <div className={pageStyles.groupRow}>
            <div className={pageStyles.rowText}>
              <span className={pageStyles.rowTitle}>明细日志保留天数</span>
              <p className={pageStyles.rowHint}>默认保留 7 天，调整后对下一次定时清理生效。</p>
            </div>
            <div className={styles.rowControl}>
              <SegmentedControl
                label="日志保留天数"
                options={SEGMENT_OPTIONS}
                value={retention}
                onValueChange={handleChange}
              />
            </div>
          </div>

          {saveError ? (
            <div className={styles.groupBody}>
              <Alert tone="danger" title="保存失败" onDismiss={() => setSaveError(null)}>
                {saveError}
              </Alert>
            </div>
          ) : null}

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
                <span>当前生效：{LOG_RETENTION_OPTIONS.find((o) => o.value === savedRetention)?.label ?? `${savedRetention} 天`}</span>
              )}
            </div>
            <div className={styles.saveActions}>
              {dirty ? (
                <Button variant="ghost" size="sm" disabled={saving} onClick={() => handleChange(savedRetention)}>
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
