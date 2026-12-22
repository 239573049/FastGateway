import { differenceInCalendarDays, format } from "date-fns";

export type CertRenewStats = 0 | 1 | 2;

export interface CertItem {
    id: string;
    domain: string;
    email: string;
    autoRenew: boolean | number | string;
    renewStats: CertRenewStats | number | string;
    renewTime?: string | null;
    notAfter?: string | null;
    /** 0: Let's Encrypt 自动申请, 1: 用户上传的自定义证书 */
    type?: number;
}

export type RenewFilter = "all" | "none" | "success" | "failed";

export function safeParseDate(value?: string | null): Date | null {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date;
}

export function formatDateTime(value?: string | null, fmt = "yyyy-MM-dd HH:mm"): string {
    const date = safeParseDate(value);
    if (!date) return "-";
    return format(date, fmt);
}

export function getDaysLeft(value?: string | null, now = new Date()): number | null {
    const date = safeParseDate(value);
    if (!date) return null;
    return differenceInCalendarDays(date, now);
}

export function isAutoRenewEnabled(value: CertItem["autoRenew"]): boolean {
    return value === true || value === 1 || value === "1" || value === "true";
}

export function normalizeRenewStats(value: CertItem["renewStats"]): CertRenewStats {
    const numeric =
        typeof value === "number"
            ? value
            : typeof value === "string"
              ? Number(value)
              : Number.NaN;
    if (numeric === 1) return 1;
    if (numeric === 2) return 2;
    return 0;
}

export function isCustomCert(item: Pick<CertItem, "type">): boolean {
    return item.type === 1;
}

export function isWildcardDomain(domain?: string | null): boolean {
    return Boolean(domain && domain.trim().startsWith("*."));
}
