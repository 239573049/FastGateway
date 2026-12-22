import { LoginEndpointRule, RiskBlockScope, RiskProtection } from "@/types";

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const MAX_LOGIN_ENDPOINTS = 20;
const MAX_PATH_LENGTH = 512;
const MAX_USERNAME_FIELD_LENGTH = 64;
const MAX_FAILURE_STATUS_CODES = 10;

export const LOGIN_METHODS = ["POST", "PUT", "PATCH", "GET"];

function normalizeLoginPath(path: string): string {
    const trimmed = path.trim();
    if (!trimmed) return "/";
    const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") || "/" : withSlash;
}

export const createLoginEndpoint = (): LoginEndpointRule => ({
    method: "POST",
    path: "",
    usernameField: "",
    failureStatusCodes: [401, 403],
    resultHeader: "",
});

export const createRiskProtection = (): RiskProtection => ({
    enable: true,
    blockScope: RiskBlockScope.LoginOnly,
    loginEndpoints: [createLoginEndpoint()],
});

export const parseStatusCodes = (text: string): number[] =>
    Array.from(
        new Set(
            text
                .split(/[\s,，]+/)
                .filter(Boolean)
                .map((x) => Number(x))
                .filter((x) => Number.isInteger(x))
        )
    );

/** 与后端 RiskProtectionValidator 保持一致，保存前先在前端拦下明显错误 */
export function validateRiskProtection(protection?: RiskProtection | null): string | null {
    if (!protection) return null;
    if (protection.loginEndpoints.length > MAX_LOGIN_ENDPOINTS) {
        return `登录接口最多配置 ${MAX_LOGIN_ENDPOINTS} 个`;
    }
    if (protection.enable && protection.loginEndpoints.length === 0) {
        return "启用登录保护时至少需要配置一个登录接口";
    }

    const seen = new Set<string>();
    for (const rule of protection.loginEndpoints) {
        const method = rule.method.trim().toUpperCase();
        if (!LOGIN_METHODS.includes(method)) {
            return `登录接口方法仅支持 ${LOGIN_METHODS.join("、")}`;
        }

        const path = rule.path.trim();
        if (!path.startsWith("/") || path.length > MAX_PATH_LENGTH || path.includes("?")) {
            return `登录接口路径必须以 / 开头，长度不超过 ${MAX_PATH_LENGTH} 个字符，且不能包含查询字符串`;
        }

        const dedupKey = `${method} ${normalizeLoginPath(path).toLowerCase()}`;
        if (seen.has(dedupKey)) {
            return `登录接口重复：${method} ${path}`;
        }
        seen.add(dedupKey);

        const usernameField = rule.usernameField?.trim() ?? "";
        if (usernameField.length > MAX_USERNAME_FIELD_LENGTH || /\s/.test(usernameField)) {
            return `用户名字段不能包含空白，且不超过 ${MAX_USERNAME_FIELD_LENGTH} 个字符`;
        }

        const distinctCodes = Array.from(new Set(rule.failureStatusCodes));
        if (
            distinctCodes.length > MAX_FAILURE_STATUS_CODES ||
            distinctCodes.some((x) => x < 100 || x > 599)
        ) {
            return `失败状态码需在 100-599 之间，最多 ${MAX_FAILURE_STATUS_CODES} 个`;
        }

        const header = rule.resultHeader?.trim() ?? "";
        if (header && !HEADER_NAME.test(header)) {
            return "结果响应头名称只能包含字母、数字和连字符";
        }
        if (distinctCodes.length === 0 && !header) {
            return `登录接口 ${path} 需要配置失败状态码或结果响应头`;
        }
    }

    return null;
}

export function normalizeRiskProtection(protection?: RiskProtection | null): RiskProtection | null {
    if (!protection) return null;
    if (!protection.enable && protection.loginEndpoints.length === 0) return null;

    return {
        ...protection,
        loginEndpoints: protection.loginEndpoints.map((rule) => ({
            method: rule.method.trim().toUpperCase(),
            path: rule.path.trim(),
            usernameField: rule.usernameField?.trim() || null,
            failureStatusCodes: Array.from(new Set(rule.failureStatusCodes)),
            resultHeader: rule.resultHeader?.trim() || null,
        })),
    };
}
