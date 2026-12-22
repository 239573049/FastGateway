import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RotateCw } from "lucide-react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Input } from "@/components/arc/input/input";
import { MultiSelect } from "@/components/arc/multi-select/multi-select";
import { SearchField } from "@/components/arc/search-field/search-field";
import { Switch } from "@/components/arc/switch/switch";
import { Textarea } from "@/components/arc/textarea/textarea";
import {
  CreateBlacklist,
  GetRegions,
  UpdateBlacklist,
  type RegionCatalog,
} from "@/services/BlacklistAndWhitelistService";
import { isValidIpRule } from "@/pages/security/shared/utils";
import type { BlacklistAndWhitelistItem } from "@/types";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "@/pages/security/security.module.css";

const MAX_DROPDOWN_REGIONS = 40;

interface CreateBlacklistAndWhitelistProps {
  isBlacklist: boolean;
  visible: boolean;
  onClose: () => void;
  onOk: () => void;
  editing?: BlacklistAndWhitelistItem | null;
}

export default function CreateBlacklistAndWhitelist({
  visible,
  onClose,
  onOk,
  isBlacklist,
  editing,
}: CreateBlacklistAndWhitelistProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [ips, setIps] = useState<string[]>([]);
  const [regions, setRegions] = useState<string[]>([]);
  const [enable, setEnable] = useState(true);
  const [ipInput, setIpInput] = useState("");
  const [ipError, setIpError] = useState("");
  const [nameError, setNameError] = useState("");
  const [ruleError, setRuleError] = useState("");
  const [saving, setSaving] = useState(false);

  const [regionCatalog, setRegionCatalog] = useState<RegionCatalog | null>(null);
  const [regionLoading, setRegionLoading] = useState(false);
  const [regionError, setRegionError] = useState<string | null>(null);
  const [regionQuery, setRegionQuery] = useState("");

  useEffect(() => {
    if (!visible) return;
    setName(editing?.name ?? "");
    setDescription(editing?.description ?? "");
    setIps(Array.isArray(editing?.ips) ? [...editing.ips] : []);
    setRegions(Array.isArray(editing?.regions) ? [...editing.regions] : []);
    setEnable(editing?.enable ?? true);
    setIpInput("");
    setIpError("");
    setNameError("");
    setRuleError("");
    setRegionQuery("");
  }, [visible, editing, isBlacklist]);

  const loadRegions = useCallback(async () => {
    setRegionLoading(true);
    setRegionError(null);
    try {
      const res = (await GetRegions()) as {
        success?: boolean;
        message?: string;
        data?: RegionCatalog;
      } | undefined;
      if (res?.success === false) {
        setRegionError(res.message || "地区列表加载失败");
        return;
      }
      if (!res?.data) {
        setRegionError("地区列表返回为空");
        return;
      }
      setRegionCatalog({
        countries: Array.isArray(res.data.countries) ? res.data.countries : [],
        chinaProvinces: Array.isArray(res.data.chinaProvinces) ? res.data.chinaProvinces : [],
      });
    } catch (error) {
      setRegionError(error instanceof Error && error.message ? error.message : "地区列表加载失败");
    } finally {
      setRegionLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible || !isBlacklist || regionCatalog || regionLoading || regionError) return;
    void loadRegions();
  }, [visible, isBlacklist, regionCatalog, regionLoading, regionError, loadRegions]);

  const allRegionOptions = useMemo(() => {
    if (!regionCatalog) return [];
    const countries = (regionCatalog.countries ?? []).map((country) => ({
      label: country,
      value: country,
    }));
    const provinces = (regionCatalog.chinaProvinces ?? []).map((province) => ({
      label: `中国 · ${province}`,
      value: `中国|${province}`,
    }));
    return [...countries, ...provinces];
  }, [regionCatalog]);

  const filteredRegionOptions = useMemo(() => {
    const q = regionQuery.trim().toLowerCase();
    const matched = q
      ? allRegionOptions.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.value.toLowerCase().includes(q),
        )
      : allRegionOptions;
    return {
      totalMatched: matched.length,
      items: matched.slice(0, MAX_DROPDOWN_REGIONS),
    };
  }, [allRegionOptions, regionQuery]);

  const regionLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of allRegionOptions) {
      map.set(option.value, option.label);
    }
    return map;
  }, [allRegionOptions]);

  function parseAndValidateIpInput(raw: string): { tokens: string[]; error: string | null } {
    const tokens = raw
      .split(/[\s,;\n]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (!tokens.length) {
      return { tokens: [], error: "请输入 IP 地址、CIDR 网段或 IPv4 区间" };
    }
    const invalid = tokens.filter((token) => !isValidIpRule(token));
    if (invalid.length > 0) {
      return {
        tokens: [],
        error: `格式无效：${invalid.slice(0, 2).join("、")}。支持 IPv4/IPv6 单地址、CIDR 或 IPv4 区间`,
      };
    }
    return { tokens, error: null };
  }

  function mergeIpTokens(base: string[], tokens: string[]): string[] {
    const next = [...base];
    for (const token of tokens) {
      if (!next.includes(token)) next.push(token);
    }
    return next;
  }

  function addIpRules() {
    const { tokens, error } = parseAndValidateIpInput(ipInput);
    if (error) {
      setIpError(error);
      return;
    }
    setIps((prev) => mergeIpTokens(prev, tokens));
    setIpInput("");
    setIpError("");
    setRuleError("");
  }

  function removeIp(target: string) {
    setIps((prev) => prev.filter((item) => item !== target));
  }

  function removeRegion(target: string) {
    setRegions((prev) => prev.filter((item) => item !== target));
  }

  function clearAllRegions() {
    setRegions([]);
  }

  function handleRegionSelectionChange(nextVisibleSelection: string[]) {
    const visibleSet = new Set(filteredRegionOptions.items.map((opt) => opt.value));
    const hiddenSelected = regions.filter((item) => !visibleSet.has(item));
    const merged = [...hiddenSelected];
    for (const item of nextVisibleSelection) {
      if (!merged.includes(item)) merged.push(item);
    }
    setRegions(merged);
    if (merged.length > 0) setRuleError("");
  }

  async function handleSave() {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setNameError("请输入规则名称");
      return;
    }
    setNameError("");

    let finalIps = ips;
    if (ipInput.trim()) {
      const { tokens, error } = parseAndValidateIpInput(ipInput);
      if (error) {
        setIpError(error);
        return;
      }
      finalIps = mergeIpTokens(ips, tokens);
      setIps(finalIps);
      setIpInput("");
      setIpError("");
    }

    if (isBlacklist) {
      if (!finalIps.length && !regions.length) {
        setRuleError("黑名单需至少配置 1 条 IP 规则或 1 个封禁地区");
        return;
      }
    } else if (!finalIps.length) {
      setRuleError("白名单需至少配置 1 条 IP 规则");
      return;
    }
    setRuleError("");

    const payload = {
      name: trimmedName,
      description: description.trim(),
      ips: finalIps,
      regions: isBlacklist ? regions : undefined,
      enable: isBlacklist ? true : enable,
      isBlacklist,
    };

    const actionText = editing ? "更新" : "新增";
    setSaving(true);
    try {
      const res = (editing
        ? await UpdateBlacklist(editing.id, payload)
        : await CreateBlacklist(payload)) as { success?: boolean; message?: string } | undefined;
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

  const visibleSelectedRegions = regions.filter((item) =>
    filteredRegionOptions.items.some((opt) => opt.value === item),
  );

  const title = `${editing ? "编辑" : "新增"}${isBlacklist ? "黑名单" : "白名单"}`;
  const desc = isBlacklist
    ? "黑名单强制生效，命中 IP 或封禁地区的请求将被返回 403。"
    : "启用白名单后，仅名单内的可信来源允许访问网关。";

  return (
    <Drawer open={visible} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DrawerContent title={title} description={desc} side="right">
        <div className={pageStyles.formStack}>
          <Input
            label="规则名称"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError("");
            }}
            placeholder={isBlacklist ? "如：恶意 IP 黑名单" : "如：办公网白名单"}
            error={nameError || undefined}
            required
          />

          <Textarea
            label="描述"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isBlacklist ? "说明封禁原因或来源批次" : "说明允许访问的服务或团队"}
            rows={3}
          />

          <div className={styles.drawerSection}>
            <div className={styles.ipEditor}>
              <div className={styles.ipInputRow}>
                <div className={styles.ipInputFlex}>
                  <Input
                    label={isBlacklist ? "IP 规则" : "IP 规则（必填）"}
                    value={ipInput}
                    onChange={(e) => {
                      setIpInput(e.target.value);
                      if (ipError) setIpError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addIpRules();
                      }
                    }}
                    placeholder="1.2.3.4、1.2.3.0/24 或 10.0.0.1-10.0.0.9"
                    description="支持 IPv4 单地址/CIDR/区间与 IPv6 单地址/CIDR，支持粘贴多条。"
                    error={ipError || undefined}
                  />
                </div>
                <Button type="button" variant="secondary" size="md" onClick={addIpRules}>
                  <Plus size={15} aria-hidden="true" />
                  添加
                </Button>
              </div>

              {ips.length > 0 ? (
                <div className={styles.badgeList} aria-label="已添加的 IP 规则">
                  {ips.map((ip) => (
                    <Badge
                      key={ip}
                      tone="neutral"
                      size="sm"
                      onRemove={() => removeIp(ip)}
                      removeLabel={`移除 ${ip}`}
                      className={styles.monoText}
                    >
                      {ip}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className={styles.fieldHint}>暂未添加 IP 规则。</p>
              )}
            </div>
          </div>

          {isBlacklist && (
            <div className={styles.drawerSection}>
              <SearchField
                label="筛选地区"
                value={regionQuery}
                onValueChange={setRegionQuery}
                placeholder="输入国家或省份名称筛选"
              />
              <MultiSelect
                label="封禁地区"
                options={filteredRegionOptions.items}
                value={visibleSelectedRegions}
                onValueChange={handleRegionSelectionChange}
                placeholder={
                  regionCatalog
                    ? "选择国家或中国省份"
                    : regionError
                      ? "地区列表暂不可用"
                      : "地区列表加载中..."
                }
                description={
                  regionCatalog && filteredRegionOptions.totalMatched > MAX_DROPDOWN_REGIONS
                    ? `当前匹配 ${filteredRegionOptions.totalMatched} 项，下拉展示前 ${MAX_DROPDOWN_REGIONS} 项，请输入关键词缩小范围。`
                    : "基于 ip2region 离线库，保存后预编译为 IPv4 区间，请求时零 GeoIP 查询开销；IPv6 不受地区规则约束。"
                }
                disabled={!regionCatalog}
                maxVisible={3}
              />
              {regionError && (
                <div className={styles.regionErrorRow} role="alert">
                  <span className={styles.fieldError}>{regionError}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void loadRegions()}
                    loading={regionLoading}
                  >
                    <RotateCw size={14} aria-hidden="true" />
                    重试
                  </Button>
                </div>
              )}
              {regions.length > 0 && (
                <div className={styles.drawerSection}>
                  <div className={styles.regionHeaderRow}>
                    <span className={styles.fieldHint}>已选 {regions.length} 个地区</span>
                    <Button type="button" variant="ghost" size="sm" onClick={clearAllRegions}>
                      清空全部地区
                    </Button>
                  </div>
                  <div className={styles.badgeList} aria-label="已选封禁地区">
                    {regions.map((region) => {
                      const label = regionLabelMap.get(region) ?? region.replace("|", " · ");
                      return (
                        <Badge
                          key={region}
                          tone="warning"
                          size="sm"
                          onRemove={() => removeRegion(region)}
                          removeLabel={`移除 ${label}`}
                        >
                          {label}
                        </Badge>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {!isBlacklist && (
            <div className={styles.switchRow}>
              <div className={styles.switchText}>
                <span className={styles.switchLabel}>启用白名单</span>
                <p className={styles.switchHint}>开启后仅允许列表中的 IP 规则通过访问控制。</p>
              </div>
              <Switch
                checked={enable}
                onCheckedChange={setEnable}
                aria-label="启用白名单"
              />
            </div>
          )}

          {ruleError && <p className={styles.fieldError} role="alert">{ruleError}</p>}

          <div className={pageStyles.dialogFooter}>
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button type="button" variant="primary" onClick={handleSave} loading={saving}>
              保存规则
            </Button>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
