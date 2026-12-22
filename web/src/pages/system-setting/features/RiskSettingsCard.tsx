import { useCallback, useEffect, useRef, useState } from "react";
import { Check, RefreshCw } from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { NumberField } from "@/components/arc/number-field/number-field";
import { Select } from "@/components/arc/select/select";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Switch } from "@/components/arc/switch/switch";
import { getRiskSettings, updateRiskSettings } from "@/services/RiskService";
import type { RiskChallengeProvider, RiskSettings } from "@/types";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../system-setting.module.css";

const PROVIDER_OPTIONS: { value: RiskChallengeProvider; label: string }[] = [
  { value: "pow", label: "内置计算验证（PoW）" },
  { value: "turnstile", label: "Cloudflare Turnstile" },
];

export default function RiskSettingsCard() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [value, setValue] = useState<RiskSettings | null>(null);
  const [saved, setSaved] = useState<RiskSettings | null>(null);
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
      const res = await getRiskSettings();
      if (!res?.success || !res.data) {
        throw new Error(res?.message || "读取登录风控策略失败");
      }
      setValue(res.data);
      setSaved(res.data);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "读取登录风控策略失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = Boolean(value && saved && JSON.stringify(value) !== JSON.stringify(saved));

  const thresholdWarning =
    value &&
    (value.challengeThreshold >= value.strongChallengeThreshold ||
      value.strongChallengeThreshold >= value.blockThreshold)
      ? "建议保持「要求验证分数 < 强验证分数 < 封禁分数」的递增顺序，避免策略层级重叠。"
      : null;

  const update = (patch: Partial<RiskSettings>) => {
    setValue((prev) => (prev ? { ...prev, ...patch } : prev));
    setSaveError(null);
    setSavedNotice(false);
  };

  const handleSave = async () => {
    if (!value) return;
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const res = await updateRiskSettings(value);
      if (res && res.success === false) {
        setSaveError(res.message || "保存登录风控策略失败");
        return;
      }
      setSaved(value);
      setSavedNotice(true);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 3000);
      message.success("登录风控策略已保存");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={pageStyles.group} aria-labelledby="risk-settings-title">
      <div className={styles.groupHeader}>
        <div className={styles.groupTitleWrap}>
          <h2 id="risk-settings-title" className={styles.groupTitle}>
            登录风控策略
          </h2>
          <p className={styles.groupDesc}>
            作用于开启「登录保护」的路由。Turnstile 需在 appsettings 的 BotProtection 节配置密钥且仅支持 HTTPS 站点，不可用时自动降级为加难的 PoW。
          </p>
        </div>
      </div>

      {loading ? (
        <div className={styles.skeletonPad}>
          <Skeleton lines={6} label="正在加载登录风控策略" />
        </div>
      ) : loadError || !value ? (
        <div className={styles.groupBody}>
          <Alert tone="danger" title="无法读取登录风控策略">
            <p>{loadError || "未获取到策略数据"}</p>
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
          <div className={styles.groupSubHeader}>评分阈值</div>
          <div className={styles.groupBody}>
            <div className={styles.grid3}>
              <NumberField
                id="risk-challenge-threshold"
                label="要求验证分数"
                value={value.challengeThreshold}
                min={1}
                max={1000}
                onValueChange={(challengeThreshold) => update({ challengeThreshold })}
                description="风险分达到后要求人机验证"
              />
              <NumberField
                id="risk-strong-threshold"
                label="强验证分数"
                value={value.strongChallengeThreshold}
                min={0}
                max={1000}
                onValueChange={(strongChallengeThreshold) => update({ strongChallengeThreshold })}
                description="达到后切换为强验证方式"
              />
              <NumberField
                id="risk-block-threshold"
                label="封禁分数"
                value={value.blockThreshold}
                min={0}
                max={1000}
                onValueChange={(blockThreshold) => update({ blockThreshold })}
                description="达到后临时封禁来源 IP"
              />
            </div>
            {thresholdWarning ? (
              <Alert tone="warning" title="阈值顺序提示">
                {thresholdWarning}
              </Alert>
            ) : null}
          </div>

          <div className={styles.groupSubHeader}>挑战方式与通行证</div>
          <div className={styles.groupBody}>
            <div className={styles.grid2}>
              <Select
                id="risk-medium-provider"
                label="中风险验证方式"
                options={PROVIDER_OPTIONS}
                value={value.mediumProvider}
                onValueChange={(next) => update({ mediumProvider: next as RiskChallengeProvider })}
              />
              <Select
                id="risk-strong-provider"
                label="高风险验证方式"
                options={PROVIDER_OPTIONS}
                value={value.strongProvider}
                onValueChange={(next) => update({ strongProvider: next as RiskChallengeProvider })}
              />
            </div>
            <div className={styles.grid3}>
              <NumberField
                id="risk-pow-difficulty"
                label="PoW 难度"
                value={value.powDifficulty}
                min={8}
                max={23}
                suffix=" 位"
                onValueChange={(powDifficulty) => update({ powDifficulty })}
                description="每 +1 计算量翻倍，强验证 +3"
              />
              <NumberField
                id="risk-clearance-quota"
                label="单次验证登录次数"
                value={value.clearanceQuota}
                min={1}
                max={50}
                suffix=" 次"
                onValueChange={(clearanceQuota) => update({ clearanceQuota })}
                description="用完后需重新完成验证"
              />
              <NumberField
                id="risk-clearance-minutes"
                label="验证有效期"
                value={value.clearanceMinutes}
                min={1}
                max={120}
                suffix=" 分钟"
                onValueChange={(clearanceMinutes) => update({ clearanceMinutes })}
                description="超时后需重新完成验证"
              />
            </div>
          </div>

          <div className={styles.groupSubHeader}>管理后台登录开关</div>
          <div>
            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <label htmlFor="risk-failure-delay" className={pageStyles.rowTitle}>
                  登录失败渐进延迟
                </label>
                <p className={pageStyles.rowHint}>10 分钟内失败 5 次后，每次失败的响应逐步变慢（最长 3 秒）。</p>
              </div>
              <Switch
                id="risk-failure-delay"
                checked={value.failureDelay}
                onCheckedChange={(failureDelay) => update({ failureDelay })}
                aria-label="登录失败渐进延迟"
              />
            </div>
            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <label htmlFor="risk-admin-challenge" className={pageStyles.rowTitle}>
                  管理后台登录验证
                </label>
                <p className={pageStyles.rowHint}>管理后台登录失败 5 次后，每次登录须先在浏览器完成计算验证。</p>
              </div>
              <Switch
                id="risk-admin-challenge"
                checked={value.adminLoginChallenge}
                onCheckedChange={(adminLoginChallenge) => update({ adminLoginChallenge })}
                aria-label="管理后台登录验证"
              />
            </div>
            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <label htmlFor="risk-admin-slider" className={pageStyles.rowTitle}>
                  管理后台滑块验证
                </label>
                <p className={pageStyles.rowHint}>每次登录管理后台前均需拖动滑块完成拼图。</p>
              </div>
              <Switch
                id="risk-admin-slider"
                checked={value.adminLoginSlider}
                onCheckedChange={(adminLoginSlider) => update({ adminLoginSlider })}
                aria-label="管理后台滑块验证"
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
                <span>所有更改已同步</span>
              )}
            </div>
            <div className={styles.saveActions}>
              {dirty && saved ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    setValue(saved);
                    setSaveError(null);
                    setSavedNotice(false);
                  }}
                >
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
