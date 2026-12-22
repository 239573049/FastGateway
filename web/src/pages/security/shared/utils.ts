import type { BadgeTone } from "@/components/arc/badge/badge";
import { BLOCK_LABELS } from "@/constants/security";

export function formatTs(ts?: number | null): string {
  if (!ts) return "-";
  return new Date(ts * 1000).toLocaleString("zh-CN", { hour12: false });
}

export function formatIsoTs(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}

export function blockReasonLabel(code?: number | null): string {
  if (!code) return "-";
  return BLOCK_LABELS[code] ?? `拦截 ${code}`;
}

export function blockReasonTone(code?: number | null): BadgeTone {
  switch (code) {
    case 1:
    case 3:
    case 4:
    case 7:
    case 8:
      return "danger";
    case 2:
    case 5:
    case 6:
      return "warning";
    default:
      return "neutral";
  }
}

export function statusTone(status?: number | null): BadgeTone {
  if (!status) return "neutral";
  if (status >= 500) return "danger";
  if (status >= 400) return "warning";
  if (status >= 300) return "info";
  return "success";
}

const PERIOD_LABELS: Record<string, string> = {
  "1s": "1 秒",
  "1m": "1 分钟",
  "1h": "1 小时",
  "1d": "1 天",
  "1w": "1 周",
  "1M": "1 个月",
};

export function formatPeriod(period: string): string {
  return PERIOD_LABELS[period] ?? period;
}

const IPV4 = String.raw`(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)`;
const IPV4_SINGLE = new RegExp(`^${IPV4}$`);
// Matches single IPv4, CIDR (e.g. 5.34.219.0/24), or range (e.g. 10.0.0.1-10.0.0.255)
const IPV4_RULE = new RegExp(`^${IPV4}(?:/(?:3[0-2]|[12]?\\d)|-${IPV4})?$`);

function isValidIpv6(addr: string): boolean {
  if (!addr || addr.includes(":::")) return false;
  const doubleColonParts = addr.split("::");
  if (doubleColonParts.length > 2) return false;

  const parseSide = (side: string): { count: number; ok: boolean } => {
    if (!side) return { count: 0, ok: true };
    const groups = side.split(":");
    let count = 0;
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (!group) return { count: 0, ok: false };
      if (group.includes(".")) {
        // IPv4-mapped suffix is only valid as the final group
        if (i !== groups.length - 1 || !IPV4_SINGLE.test(group)) {
          return { count: 0, ok: false };
        }
        count += 2;
      } else if (/^[0-9a-fA-F]{1,4}$/.test(group)) {
        count += 1;
      } else {
        return { count: 0, ok: false };
      }
    }
    return { count, ok: true };
  };

  const left = parseSide(doubleColonParts[0]);
  if (!left.ok) return false;

  if (doubleColonParts.length === 2) {
    // Disallow IPv4-mapped suffix before `::` (e.g. 2001:db8:1.2.3.4::)
    if (doubleColonParts[0].includes(".")) return false;
    const right = parseSide(doubleColonParts[1]);
    if (!right.ok) return false;
    return left.count + right.count < 8;
  }

  return left.count === 8;
}

export function isValidIpRule(rule: string): boolean {
  const trimmed = rule.trim();
  if (!trimmed) return false;
  if (IPV4_RULE.test(trimmed)) return true;
  // IPv6 single address or CIDR
  const [addr, prefix, ...rest] = trimmed.split("/");
  if (rest.length || !addr.includes(":") || !isValidIpv6(addr)) return false;
  return prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= 128);
}

export function formatPercent(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${Math.round(value * 100)}%`;
}
