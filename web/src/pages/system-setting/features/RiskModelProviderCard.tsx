import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, PlugZap, RefreshCw } from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { NumberField } from "@/components/arc/number-field/number-field";
import { PasswordField } from "@/components/arc/password-field/password-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Switch } from "@/components/arc/switch/switch";
import { Textarea } from "@/components/arc/textarea/textarea";
import { UsageMeter } from "@/components/arc/usage-meter/usage-meter";
import {
  getRiskModelProvider,
  getRiskModelStatus,
  listRiskModels,
  testRiskModelProvider,
  updateRiskModelProvider,
} from "@/services/RiskService";
import {
  RiskModelMode,
  type RiskModelInfo,
  type RiskModelProvider,
  type RiskModelProviderInput,
  type RiskModelStatus,
  type RiskModelTestResult,
} from "@/types";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "../system-setting.module.css";

const DEFAULT_MODELS = ["jev-latest", "jev-1.14.0", "jev-1.13.0"];

const MODE_OPTIONS = [
  { value: String(RiskModelMode.Shadow), label: "Shadow 观察模式" },
  { value: String(RiskModelMode.Enforce), label: "Enforce 拦截模式" },
];

const parseHosts = (text: string) =>
  Array.from(
    new Set(
      text
        .split(/[\s,，]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean)
    )
  );

const toInput = (view: RiskModelProvider): RiskModelProviderInput => ({
  enabled: view.enabled,
  provider: view.provider,
  endpoint: view.endpoint,
  model: view.model,
  mode: view.mode,
  timeoutMs: view.timeoutMs,
  maxRequestsPerSecond: view.maxRequestsPerSecond,
  maxConcurrency: view.maxConcurrency,
  dailyTokenBudget: view.dailyTokenBudget,
  httpThreatEnabled: view.httpThreatEnabled,
  httpThreatThreshold: view.httpThreatThreshold,
  httpThreatIntervalHours: view.httpThreatIntervalHours,
  httpThreatLookbackHours: view.httpThreatLookbackHours,
  httpThreatMaxIpsPerRun: view.httpThreatMaxIpsPerRun,
  httpThreatShadow: view.httpThreatShadow,
  httpThreatBanHours: view.httpThreatBanHours,
  httpThreatBanMaxHours: view.httpThreatBanMaxHours,
  httpThreatExemptDays: view.httpThreatExemptDays,
  httpThreatVerifyCrawlers: view.httpThreatVerifyCrawlers,
  httpThreatAggregateIpv6: view.httpThreatAggregateIpv6,
  httpThreatExcludedHosts: view.httpThreatExcludedHosts ?? [],
  apiKey: "",
  clearApiKey: false,
});

export default function RiskModelProviderCard() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | "models" | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saved, setSaved] = useState<RiskModelProvider | null>(null);
  const [value, setValue] = useState<RiskModelProviderInput | null>(null);
  const [status, setStatus] = useState<RiskModelStatus | null>(null);
  const [testResult, setTestResult] = useState<RiskModelTestResult | null>(null);
  const [models, setModels] = useState<RiskModelInfo[]>([]);
  const [excludedHostsText, setExcludedHostsText] = useState("");
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const res = await getRiskModelStatus();
      if (res && res.success === false) {
        throw new Error(res.message || "读取模型运行状态失败");
      }
      setStatus(res?.data ?? null);
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : "读取模型运行状态失败");
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getRiskModelProvider();
      if (!res?.success || !res.data) {
        throw new Error(res?.message || "读取 AI 风控模型配置失败");
      }
      setSaved(res.data);
      setValue(toInput(res.data));
      setExcludedHostsText((res.data.httpThreatExcludedHosts ?? []).join("\n"));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "读取 AI 风控模型配置失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    void loadStatus();
  }, [loadConfig, loadStatus]);

  const update = (patch: Partial<RiskModelProviderInput>) => {
    setValue((prev) => (prev ? { ...prev, ...patch } : prev));
    setSaveError(null);
    setSavedNotice(false);
  };

  const dirty = useMemo(
    () => Boolean(value && saved && JSON.stringify(value) !== JSON.stringify(toInput(saved))),
    [value, saved]
  );

  const modelOptions = useMemo(
    () => Array.from(new Set([...models.map((x) => x.name), ...DEFAULT_MODELS])),
    [models]
  );

  const markSaved = () => {
    setSavedNotice(true);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 3000);
  };

  const handleSave = async () => {
    if (!value) return;
    setBusy("save");
    setSaveError(null);
    setSavedNotice(false);
    try {
      const res = await updateRiskModelProvider(value);
      if (!res?.success || !res.data) {
        setSaveError(res?.message || "保存 AI 风控模型配置失败");
        return;
      }
      setSaved(res.data);
      setValue(toInput(res.data));
      setExcludedHostsText((res.data.httpThreatExcludedHosts ?? []).join("\n"));
      markSaved();
      message.success("AI 风控模型配置已保存");
      void loadStatus();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "保存失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    if (!value) return;
    setBusy("test");
    setTestResult(null);
    setSaveError(null);
    try {
      const res = await testRiskModelProvider(value);
      if (!res?.success || !res.data) {
        setTestResult({
          success: false,
          latencyMs: 0,
          message: res?.message || "测试连接失败",
        });
        return;
      }
      setTestResult(res.data);
    } catch (e) {
      setTestResult({
        success: false,
        latencyMs: 0,
        message: e instanceof Error ? e.message : "测试连接失败，请稍后重试",
      });
    } finally {
      setBusy(null);
    }
  };

  const handleLoadModels = async () => {
    if (!value) return;
    setBusy("models");
    setSaveError(null);
    try {
      const res = await listRiskModels(value);
      if (!res?.success || !res.data) {
        setSaveError(res?.message || "获取模型列表失败");
        return;
      }
      setModels(res.data);
      message.success(`已获取 ${res.data.length} 个模型`);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "获取模型列表失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const resetDraft = () => {
    if (!saved) return;
    setValue(toInput(saved));
    setExcludedHostsText((saved.httpThreatExcludedHosts ?? []).join("\n"));
    setSaveError(null);
    setSavedNotice(false);
  };

  const statusTone = status?.circuitOpenUntil
    ? "danger"
    : status?.usable
      ? "success"
      : "neutral";
  const statusKind = status?.circuitOpenUntil
    ? "degraded"
    : status?.usable
      ? "online"
      : "offline";
  const statusLabel = status?.circuitOpenUntil
    ? "熔断保护中"
    : status?.usable
      ? "运行中"
      : "未启用";

  return (
    <div className={styles.stackGap}>
      {/* Section 1: 实时状态栏 */}
      <section className={pageStyles.group} aria-labelledby="risk-model-status-title">
        <div className={styles.groupHeader}>
          <div className={styles.groupTitleWrap}>
            <div className={styles.groupTitleRow}>
              <h2 id="risk-model-status-title" className={styles.groupTitle}>
                模型实时状态
              </h2>
              {status ? (
                <StatusDot
                  status={statusKind}
                  tone={statusTone}
                  label={statusLabel}
                />
              ) : null}
            </div>
            <p className={styles.groupDesc}>
              展示 AI 风控模型的运行状态、当日 token 消耗、近 5 分钟调用统计与熔断信息。
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={statusLoading}
            disabled={statusLoading}
            onClick={() => void loadStatus()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            刷新状态
          </Button>
        </div>

        <div className={styles.statusStrip}>
          {statusError ? (
            <Alert tone="danger" title="无法读取实时状态">
              <p>{statusError}</p>
              <div className={styles.alertFooter}>
                <Button variant="secondary" size="sm" onClick={() => void loadStatus()}>
                  <RefreshCw size={14} aria-hidden="true" />
                  重试
                </Button>
              </div>
            </Alert>
          ) : status ? (
            <>
              <div className={styles.statusMetrics}>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>当前模型</span>
                  <span className={styles.metricValue}>{status.model || "-"}</span>
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>近 5 分钟调用</span>
                  <span className={styles.metricValue}>{status.calls5m.toLocaleString("en-US")}</span>
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>近 5 分钟失败</span>
                  <span className={`${styles.metricValue} ${status.failures5m > 0 ? styles.metricValueDanger : ""}`}>
                    {status.failures5m.toLocaleString("en-US")}
                  </span>
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>累计跳过 / 丢弃</span>
                  <span className={styles.metricValue}>
                    {(status.skipped + status.dropped).toLocaleString("en-US")}
                  </span>
                </div>
                <div className={styles.metricItem}>
                  <span className={styles.metricLabel}>今日 Token 用量</span>
                  <span className={styles.metricValue}>
                    {status.tokensUsedToday.toLocaleString("en-US")}
                    {status.dailyTokenBudget > 0 ? ` / ${status.dailyTokenBudget.toLocaleString("en-US")}` : " (不限)"}
                  </span>
                </div>
              </div>

              {status.dailyTokenBudget > 0 ? (
                <div className={styles.usageWrap}>
                  <UsageMeter
                    label="每日 Token 预算"
                    segments={[
                      { id: "tokens-used", label: "今日已用", value: status.tokensUsedToday },
                    ]}
                    limit={status.dailyTokenBudget}
                    unit="token"
                    decimals={0}
                    freeLabel="剩余"
                    overLabel="已超预算"
                  />
                </div>
              ) : null}

              {status.circuitOpenUntil ? (
                <Alert tone="danger" title="熔断器已打开">
                  模型请求连续失败，已暂缓调用并回落到本地规则。预计恢复时间：{status.circuitOpenUntil}
                </Alert>
              ) : null}

              {status.lastError ? (
                <Alert tone="warning" title="最近一次调用异常">
                  {status.lastError}
                  {status.lastErrorAt ? `（${status.lastErrorAt}）` : ""}
                </Alert>
              ) : null}
            </>
          ) : (
            <Skeleton lines={2} label="正在加载模型实时状态" />
          )}
        </div>
      </section>

      {loading ? (
        <section className={pageStyles.group}>
          <div className={styles.skeletonPad}>
            <Skeleton lines={6} label="正在加载 AI 风控模型配置" />
          </div>
        </section>
      ) : loadError || !value || !saved ? (
        <section className={pageStyles.group}>
          <div className={styles.groupBody}>
            <Alert tone="danger" title="无法读取 AI 风控模型配置">
              <p>{loadError || "未获取到模型配置"}</p>
              <div className={styles.alertFooter}>
                <Button variant="secondary" size="sm" onClick={() => void loadConfig()}>
                  <RefreshCw size={14} aria-hidden="true" />
                  重试
                </Button>
              </div>
            </Alert>
          </div>
        </section>
      ) : (
        <>
          {/* Section 2: 模型提供方配置 */}
          <section className={pageStyles.group} aria-labelledby="risk-model-provider-title">
            <div className={styles.groupHeader}>
              <div className={styles.groupTitleWrap}>
                <div className={styles.groupTitleRow}>
                  <h2 id="risk-model-provider-title" className={styles.groupTitle}>
                    模型提供方配置（TypeSafe Jev）
                  </h2>
                  <Badge tone={value.enabled ? "info" : "neutral"} size="sm">
                    {value.enabled ? "已启用" : "已停用"}
                  </Badge>
                </div>
                <p className={styles.groupDesc}>
                  仅发送聚合后的登录统计或请求路径样本、域名与方法，不发送 IP、用户名或请求原文。模型不可用时自动回落到本地规则。
                </p>
              </div>
            </div>

            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <label htmlFor="risk-model-enabled" className={pageStyles.rowTitle}>
                  启用 AI 风控模型
                </label>
                <p className={pageStyles.rowHint}>开启前需先配置有效的服务地址与 API Key。</p>
              </div>
              <Switch
                id="risk-model-enabled"
                checked={value.enabled}
                onCheckedChange={(enabled) => update({ enabled })}
                aria-label="启用 AI 风控模型"
              />
            </div>

            <div className={pageStyles.groupRow}>
              <div className={pageStyles.rowText}>
                <span className={pageStyles.rowTitle}>运行模式</span>
                <p className={pageStyles.rowHint}>建议先以 Shadow 观察模式评估效果，再切换至 Enforce 参与风险评分。</p>
              </div>
              <div className={styles.rowControl}>
                <SegmentedControl
                  label="AI 模型运行模式"
                  options={MODE_OPTIONS}
                  value={String(value.mode)}
                  onValueChange={(next) => update({ mode: Number(next) as RiskModelMode })}
                />
              </div>
            </div>

            <div className={styles.groupBody}>
              <div className={styles.grid2}>
                <Input
                  id="risk-model-endpoint"
                  label="服务地址"
                  value={value.endpoint}
                  onChange={(e) => update({ endpoint: e.target.value })}
                  placeholder="https://api.typesafe.ai"
                  description="不含 /v1；更换主机地址后需重新填写 API Key。"
                />
                <PasswordField
                  id="risk-model-key"
                  label="API Key"
                  autoComplete="new-password"
                  value={value.apiKey ?? ""}
                  disabled={value.clearApiKey}
                  onChange={(e) => update({ apiKey: e.target.value })}
                  placeholder={
                    value.clearApiKey
                      ? "保存后将清除已保存密钥"
                      : saved.apiKeyConfigured
                        ? `已保存 ${saved.apiKeyHint ?? ""}，留空保留不变`
                        : "输入 TypeSafe 控制台中的 API Key"
                  }
                  description={
                    saved.apiKeyConfigured
                      ? `只写字段：当前已保存密钥（${saved.apiKeyHint ?? "已掩码"}），留空则不修改。`
                      : "只写字段：保存后界面仅回显脱敏提示。"
                  }
                  messages={{ showPassword: "显示密钥", hidePassword: "隐藏密钥" }}
                />
              </div>

              {saved.apiKeyConfigured ? (
                <div className={styles.inlineSwitchRow}>
                  <div className={pageStyles.rowText}>
                    <label htmlFor="risk-model-clear-key" className={pageStyles.rowTitle}>
                      清除已保存密钥
                    </label>
                    <p className={pageStyles.rowHint}>开启后将在保存配置时移除当前已存储的 API Key。</p>
                  </div>
                  <Switch
                    id="risk-model-clear-key"
                    checked={Boolean(value.clearApiKey)}
                    onCheckedChange={(clearApiKey) => update({ clearApiKey, apiKey: clearApiKey ? "" : value.apiKey })}
                    aria-label="清除已保存密钥"
                  />
                </div>
              ) : null}

              <div className={styles.inlineFieldRow}>
                <Input
                  id="risk-model-name"
                  label="模型名称"
                  list="risk-model-options"
                  value={value.model}
                  onChange={(e) => update({ model: e.target.value })}
                  placeholder="jev-latest"
                  description="可直接输入自定义模型名，或点击右侧拉取服务可用列表。"
                />
                <div className={styles.inlineFieldAction}>
                  <Button
                    type="button"
                    variant="secondary"
                    loading={busy === "models"}
                    disabled={busy !== null}
                    onClick={() => void handleLoadModels()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    获取模型列表
                  </Button>
                </div>
                <datalist id="risk-model-options">
                  {modelOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>

              <div className={styles.presetRow}>
                <span className={styles.presetLabel}>快捷预设</span>
                {modelOptions.slice(0, 8).map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`${styles.presetChip} ${value.model === name ? styles.presetChipActive : ""}`}
                    onClick={() => update({ model: name })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.groupSubHeader}>调用限额与预算</div>
            <div className={styles.groupBody}>
              <div className={styles.grid4}>
                <NumberField
                  id="risk-model-timeout"
                  label="超时时间"
                  value={value.timeoutMs}
                  min={500}
                  max={10000}
                  step={100}
                  suffix=" ms"
                  onValueChange={(timeoutMs) => update({ timeoutMs })}
                  description="500 至 10000，超时按失败处理"
                />
                <NumberField
                  id="risk-model-rps"
                  label="每秒请求上限"
                  value={value.maxRequestsPerSecond}
                  min={1}
                  max={100}
                  onValueChange={(maxRequestsPerSecond) => update({ maxRequestsPerSecond })}
                  description="超出后跳过模型仅走规则"
                />
                <NumberField
                  id="risk-model-concurrency"
                  label="并发上限"
                  value={value.maxConcurrency}
                  min={1}
                  max={32}
                  onValueChange={(maxConcurrency) => update({ maxConcurrency })}
                  description="同时进行的评估请求数"
                />
                <NumberField
                  id="risk-model-budget"
                  label="每日 Token 预算"
                  value={value.dailyTokenBudget}
                  min={0}
                  step={10000}
                  onValueChange={(dailyTokenBudget) => update({ dailyTokenBudget })}
                  description="按输入 token 计，0 为不限"
                />
              </div>

              {testResult ? (
                <Alert
                  tone={testResult.success ? "success" : "danger"}
                  title={testResult.success ? "连接测试成功" : "连接测试失败"}
                  onDismiss={() => setTestResult(null)}
                >
                  {testResult.success
                    ? `延迟 ${testResult.latencyMs} ms，模型 ${testResult.model || "-"}，示例脚本流量判定为自动化概率 ${((testResult.automated ?? 0) * 100).toFixed(0)}%。`
                    : `${testResult.message || "未知错误"}${testResult.latencyMs ? `（${testResult.latencyMs} ms）` : ""}`}
                </Alert>
              ) : null}
            </div>
          </section>

          {/* Section 3: Jev HTTP 威胁巡检 */}
          <section className={pageStyles.group} aria-labelledby="jev-threat-title">
            <div className={styles.groupHeader}>
              <div className={styles.groupTitleWrap}>
                <h2 id="jev-threat-title" className={styles.groupTitle}>
                  Jev HTTP 威胁巡检
                </h2>
                <p className={styles.groupDesc}>
                  按周期聚合水位线之后尚未评估的 HTTP 请求，识别恶意扫描与自动化攻击并自动处置或记录。
                </p>
              </div>
            </div>

            <div>
              <div className={pageStyles.groupRow}>
                <div className={pageStyles.rowText}>
                  <label htmlFor="jev-http-threat-enabled" className={pageStyles.rowTitle}>
                    启用恶意请求定时识别
                  </label>
                  <p className={pageStyles.rowHint}>仅处理水位线之后的新请求；手动触发扫描不受此开关限制。</p>
                </div>
                <Switch
                  id="jev-http-threat-enabled"
                  checked={value.httpThreatEnabled}
                  onCheckedChange={(httpThreatEnabled) => update({ httpThreatEnabled })}
                  aria-label="启用恶意请求定时识别"
                />
              </div>
              <div className={pageStyles.groupRow}>
                <div className={pageStyles.rowText}>
                  <label htmlFor="jev-http-threat-shadow" className={pageStyles.rowTitle}>
                    观察模式
                  </label>
                  <p className={pageStyles.rowHint}>只记录判断结果而不执行封禁，适合上线初期校准阈值。</p>
                </div>
                <Switch
                  id="jev-http-threat-shadow"
                  checked={value.httpThreatShadow}
                  onCheckedChange={(httpThreatShadow) => update({ httpThreatShadow })}
                  aria-label="观察模式"
                />
              </div>
              <div className={pageStyles.groupRow}>
                <div className={pageStyles.rowText}>
                  <label htmlFor="jev-http-threat-verify-crawlers" className={pageStyles.rowTitle}>
                    校验搜索引擎爬虫
                  </label>
                  <p className={pageStyles.rowHint}>对自称 Googlebot、Bingbot、Baiduspider 等来源做反向 DNS 校验，通过的不消耗额度。</p>
                </div>
                <Switch
                  id="jev-http-threat-verify-crawlers"
                  checked={value.httpThreatVerifyCrawlers}
                  onCheckedChange={(httpThreatVerifyCrawlers) => update({ httpThreatVerifyCrawlers })}
                  aria-label="校验搜索引擎爬虫"
                />
              </div>
              <div className={pageStyles.groupRow}>
                <div className={pageStyles.rowText}>
                  <label htmlFor="jev-http-threat-aggregate-ipv6" className={pageStyles.rowTitle}>
                    IPv6 按 /64 聚合
                  </label>
                  <p className={pageStyles.rowHint}>同一 /64 网段合并评估与封禁，防止轮换地址绕过；与白名单有交集的网段不会封禁。</p>
                </div>
                <Switch
                  id="jev-http-threat-aggregate-ipv6"
                  checked={value.httpThreatAggregateIpv6}
                  onCheckedChange={(httpThreatAggregateIpv6) => update({ httpThreatAggregateIpv6 })}
                  aria-label="IPv6 按 /64 聚合"
                />
              </div>
            </div>

            <div className={styles.groupSubHeader}>巡检阈值与封禁策略</div>
            <div className={styles.groupBody}>
              <div className={styles.grid4}>
                <NumberField
                  id="jev-threat-threshold"
                  label="恶意请求阈值"
                  value={value.httpThreatThreshold}
                  min={0.5}
                  max={1}
                  step={0.05}
                  formatOptions={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                  onValueChange={(httpThreatThreshold) => update({ httpThreatThreshold })}
                  description="0.5 至 1，默认 0.80"
                />
                <NumberField
                  id="jev-threat-interval"
                  label="自动判断周期"
                  value={value.httpThreatIntervalHours}
                  min={1}
                  max={168}
                  suffix=" 小时"
                  onValueChange={(httpThreatIntervalHours) => update({ httpThreatIntervalHours })}
                  description="默认 4 小时"
                />
                <NumberField
                  id="jev-threat-lookback"
                  label="请求回看范围"
                  value={value.httpThreatLookbackHours}
                  min={1}
                  max={168}
                  suffix=" 小时"
                  onValueChange={(httpThreatLookbackHours) => update({ httpThreatLookbackHours })}
                  description="默认 24 小时"
                />
                <NumberField
                  id="jev-threat-max-ips"
                  label="单轮 IP 上限"
                  value={value.httpThreatMaxIpsPerRun}
                  min={1}
                  max={200}
                  onValueChange={(httpThreatMaxIpsPerRun) => update({ httpThreatMaxIpsPerRun })}
                  description="默认 20，控制额度消耗"
                />
                <NumberField
                  id="jev-threat-ban-hours"
                  label="首次封禁时长"
                  value={value.httpThreatBanHours}
                  min={0}
                  max={8760}
                  suffix=" 小时"
                  onValueChange={(httpThreatBanHours) => update({ httpThreatBanHours })}
                  description="再犯翻倍；0 为永久封禁"
                />
                <NumberField
                  id="jev-threat-ban-max"
                  label="封禁时长上限"
                  value={value.httpThreatBanMaxHours}
                  min={1}
                  max={8760}
                  suffix=" 小时"
                  onValueChange={(httpThreatBanMaxHours) => update({ httpThreatBanMaxHours })}
                  description="默认 720（30 天）"
                />
                <NumberField
                  id="jev-threat-exempt-days"
                  label="解封豁免期"
                  value={value.httpThreatExemptDays}
                  min={0}
                  max={365}
                  suffix=" 天"
                  onValueChange={(httpThreatExemptDays) => update({ httpThreatExemptDays })}
                  description="手动解封后不再判断，0 不豁免"
                />
              </div>

              <Textarea
                id="jev-http-threat-excluded-hosts"
                label="不拦截的域名"
                rows={4}
                className={styles.monoInput}
                value={excludedHostsText}
                onChange={(e) => {
                  const next = e.target.value;
                  setExcludedHostsText(next);
                  update({ httpThreatExcludedHosts: parseHosts(next) });
                }}
                placeholder={"api.example.com\n*.example.com"}
                spellCheck={false}
                description="每行一个，支持 *.example.com 通配（同时匹配根域）。这些域名的请求不交给 Jev 判断，手动黑名单仍然生效。"
              />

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
                    <span className={styles.saveStatusDirty}>模型与巡检配置有未保存的更改</span>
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
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={busy === "test"}
                  disabled={busy !== null}
                  onClick={() => void handleTest()}
                >
                  <PlugZap size={14} aria-hidden="true" />
                  测试连接
                </Button>
                {dirty ? (
                  <Button variant="ghost" size="sm" disabled={busy !== null} onClick={resetDraft}>
                    还原
                  </Button>
                ) : null}
                <Button
                  variant="primary"
                  size="sm"
                  loading={busy === "save"}
                  disabled={busy !== null || !dirty}
                  onClick={() => void handleSave()}
                >
                  保存更改
                </Button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
