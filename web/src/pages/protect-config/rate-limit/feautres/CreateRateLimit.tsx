import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Input } from "@/components/arc/input/input";
import { NumberField } from "@/components/arc/number-field/number-field";
import { Select } from "@/components/arc/select/select";
import { Switch } from "@/components/arc/switch/switch";
import { Textarea } from "@/components/arc/textarea/textarea";
import { CreateRateLimit, UpdateRateLimit } from "@/services/RateLimitService";
import type { RateLimit } from "@/types";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "@/pages/security/security.module.css";

const PERIOD_OPTIONS = [
  { value: "1s", label: "1 秒" },
  { value: "1m", label: "1 分钟" },
  { value: "1h", label: "1 小时" },
  { value: "1d", label: "1 天" },
  { value: "1w", label: "1 周" },
  { value: "1M", label: "1 个月" },
];

interface CreateRateLimitProps {
  visible: boolean;
  editing?: RateLimit | null;
  onClose: () => void;
  onOk: () => void;
}

function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export default function CreateRateLimitDrawer({
  visible,
  editing,
  onClose,
  onOk,
}: CreateRateLimitProps) {
  const [name, setName] = useState("");
  const [enable, setEnable] = useState(true);
  const [endpoint, setEndpoint] = useState("");
  const [limit, setLimit] = useState(60);
  const [period, setPeriod] = useState("1m");
  const [endpointWhitelistText, setEndpointWhitelistText] = useState("");
  const [ipWhitelistText, setIpWhitelistText] = useState("");
  const [nameError, setNameError] = useState("");
  const [endpointError, setEndpointError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName(editing?.name ?? "");
    setEnable(editing?.enable ?? true);
    setEndpoint(editing?.endpoint ?? "");
    setLimit(editing?.limit && editing.limit >= 1 ? editing.limit : 60);
    setPeriod(editing?.period || "1m");
    setEndpointWhitelistText((editing?.endpointWhitelist ?? []).join("\n"));
    setIpWhitelistText((editing?.ipWhitelist ?? []).join("\n"));
    setNameError("");
    setEndpointError("");
  }, [visible, editing]);

  const periodOptions = useMemo(() => {
    const existing = editing?.period;
    if (!existing || PERIOD_OPTIONS.some((opt) => opt.value === existing)) {
      return PERIOD_OPTIONS;
    }
    return [{ value: existing, label: existing }, ...PERIOD_OPTIONS];
  }, [editing?.period]);

  async function handleSave() {
    const trimmedName = name.trim();
    const trimmedEndpoint = endpoint.trim();
    let hasError = false;

    if (!trimmedName) {
      setNameError("请输入策略名称");
      hasError = true;
    } else {
      setNameError("");
    }

    if (!trimmedEndpoint) {
      setEndpointError("请输入限流端点");
      hasError = true;
    } else {
      setEndpointError("");
    }

    if (hasError) return;

    if (!Number.isFinite(limit) || limit < 1) {
      message.error("限流阈值必须大于或等于 1");
      return;
    }

    if (!period) {
      message.error("请选择限流周期");
      return;
    }

    const payload: RateLimit = {
      id: editing?.id ?? null,
      name: trimmedName,
      enable,
      endpoint: trimmedEndpoint,
      limit: Math.floor(limit),
      period,
      endpointWhitelist: parseLines(endpointWhitelistText),
      ipWhitelist: parseLines(ipWhitelistText),
    };

    const actionText = editing?.id ? "更新" : "新增";
    setSaving(true);
    try {
      const res = (editing?.id
        ? await UpdateRateLimit(editing.id, payload)
        : await CreateRateLimit(payload)) as { success?: boolean; message?: string } | undefined;
      if (res?.success === false) {
        message.error(res.message || `${actionText}失败`);
        return;
      }
      message.success(`${actionText}成功`);
      onOk();
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : `${actionText}失败`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={visible} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DrawerContent
        title={editing?.id ? "编辑限流策略" : "新增限流策略"}
        description="按端点与时间窗口限制请求频率，保护上游服务稳定性。"
        side="right"
      >
        <div className={pageStyles.formStack}>
          <Input
            label="策略名称"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError("");
            }}
            placeholder="例如：API 通用限流"
            error={nameError || undefined}
            required
          />

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <span className={styles.switchLabel}>启用策略</span>
              <p className={styles.switchHint}>保存后需重载或重建网关使规则生效。</p>
            </div>
            <Switch
              checked={enable}
              onCheckedChange={setEnable}
              aria-label="启用策略"
            />
          </div>

          <Input
            label="限流端点"
            value={endpoint}
            onChange={(e) => {
              setEndpoint(e.target.value);
              if (endpointError) setEndpointError("");
            }}
            placeholder="例如：/api 或 GET:/api/*"
            description="支持 *（全部）、前缀路径如 /api，或带方法规则如 GET:/api/*"
            error={endpointError || undefined}
            required
          />

          <div className={pageStyles.formRow2}>
            <NumberField
              label="限流阈值"
              value={limit}
              onValueChange={setLimit}
              min={1}
              step={1}
              suffix=" 次"
              description="单个周期内允许的最大请求数"
            />
            <Select
              label="限流周期"
              value={period}
              onValueChange={setPeriod}
              options={periodOptions}
              placeholder="选择周期"
            />
          </div>

          <Textarea
            label="端点白名单"
            value={endpointWhitelistText}
            onChange={(e) => setEndpointWhitelistText(e.target.value)}
            placeholder={"每行一个端点路径\n/api/health\n/static/*"}
            rows={4}
            description="匹配的端点跳过此限流策略。"
          />

          <Textarea
            label="IP 白名单"
            value={ipWhitelistText}
            onChange={(e) => setIpWhitelistText(e.target.value)}
            placeholder={"每行一个 IP 或网段\n192.168.1.0/24\n10.0.0.1"}
            rows={4}
            description="匹配的来源 IP 跳过此限流策略。"
          />

          <div className={pageStyles.dialogFooter}>
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button type="button" variant="primary" onClick={handleSave} loading={saving}>
              保存策略
            </Button>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
