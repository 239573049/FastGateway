import { useEffect, useRef, useState } from "react";
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";

import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Icon } from "@/components/arc/lib/icons";
import { Select } from "@/components/arc/select/select";
import { Switch } from "@/components/arc/switch/switch";
import { RiskBlockScope, type LoginEndpointRule, type RiskProtection } from "@/types";

import {
    LOGIN_METHODS,
    createLoginEndpoint,
    createRiskProtection,
    parseStatusCodes,
} from "./loginProtection";
import styles from "../info.module.css";

interface LoginProtectionEditorProps {
    value?: RiskProtection | null;
    error?: string | null;
    onChange: (value: RiskProtection) => void;
    onClearError?: () => void;
}

const METHOD_OPTIONS = LOGIN_METHODS.map((method) => ({
    value: method,
    label: method,
}));

const SCOPE_OPTIONS = [
    { value: RiskBlockScope.LoginOnly.toString(), label: "只拦截登录接口" },
    { value: RiskBlockScope.WholeRoute.toString(), label: "拦截该路由的全部请求" },
];

export default function LoginProtectionEditor({
    value,
    error,
    onChange,
    onClearError,
}: LoginProtectionEditorProps) {
    const keySeqRef = useRef(0);
    const makeRowKey = () => {
        keySeqRef.current += 1;
        return `login-ep-${keySeqRef.current}`;
    };

    const current: RiskProtection = value ?? {
        enable: false,
        blockScope: RiskBlockScope.LoginOnly,
        loginEndpoints: [],
    };
    const enabled = current.enable;
    const endpoints = current.loginEndpoints;

    // Keep stable row IDs and raw status-code drafts keyed by row ID so removing one row
    // preserves the remaining rows' in-progress text drafts.
    const [rowKeys, setRowKeys] = useState<string[]>(() =>
        endpoints.map(() => makeRowKey())
    );
    const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({});

    useEffect(() => {
        setRowKeys((prev) =>
            prev.length === endpoints.length
                ? prev
                : Array.from({ length: endpoints.length }, () => makeRowKey())
        );
    }, [endpoints.length]);

    const update = (patch: Partial<RiskProtection>) => {
        onChange({ ...current, ...patch });
        onClearError?.();
    };

    const updateEndpoint = (index: number, patch: Partial<LoginEndpointRule>) => {
        update({
            loginEndpoints: endpoints.map((item, i) =>
                i === index ? { ...item, ...patch } : item
            ),
        });
    };

    const addEndpoint = () => {
        const nextKey = makeRowKey();
        setRowKeys((prev) => [...prev, nextKey]);
        update({ loginEndpoints: [...endpoints, createLoginEndpoint()] });
    };

    const removeEndpoint = (index: number) => {
        const removedKey = rowKeys[index];
        setRowKeys((prev) => prev.filter((_, i) => i !== index));
        if (removedKey) {
            setCodeDrafts((prev) => {
                if (!(removedKey in prev)) return prev;
                const next = { ...prev };
                delete next[removedKey];
                return next;
            });
        }
        update({ loginEndpoints: endpoints.filter((_, i) => i !== index) });
    };

    const handleToggle = (checked: boolean) => {
        if (!value && checked) {
            const next = createRiskProtection();
            setRowKeys(next.loginEndpoints.map(() => makeRowKey()));
            setCodeDrafts({});
            onChange(next);
        } else {
            onChange({ ...current, enable: checked });
        }
        onClearError?.();
    };

    return (
        <div className={styles.sectionBox}>
            <h4 className={styles.sectionBoxTitle}>登录风控 (暴力破解与撞库防护)</h4>

            <div className={styles.switchCard}>
                <div className={styles.switchCopy}>
                    <span className={styles.switchTitle}>启用登录保护</span>
                    <p className={styles.switchDesc}>
                        按 IP、网段和账号统计登录失败，异常来源需先通过人机验证，严重时临时封禁。关闭开关不会清空下方已编辑草稿。
                    </p>
                </div>
                <Switch
                    aria-label="启用登录保护"
                    checked={enabled}
                    onCheckedChange={handleToggle}
                />
            </div>

            {error ? (
                <Alert tone="danger" title="登录风控配置有误">
                    {error}
                </Alert>
            ) : null}

            {value && enabled ? (
                <>
                    <Select
                        label="封禁范围"
                        value={current.blockScope.toString()}
                        options={SCOPE_OPTIONS}
                        onValueChange={(next) =>
                            update({ blockScope: Number(next) as RiskBlockScope })
                        }
                    />

                    {endpoints.length === 0 ? (
                        <p className={styles.fieldHint}>
                            暂无登录接口规则，请至少添加一个登录接口。
                        </p>
                    ) : null}

                    {endpoints.map((rule, index) => {
                        const rowKey = rowKeys[index] ?? `login-ep-fallback-${index}`;
                        return (
                            <div key={rowKey} className={styles.endpointCard}>
                                <div className={styles.endpointHead}>
                                    <span className={styles.endpointTitle}>
                                        登录接口 {index + 1}
                                    </span>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        iconOnly
                                        aria-label={`移除登录接口 ${index + 1}`}
                                        onClick={() => removeEndpoint(index)}
                                    >
                                        <Icon icon={Cancel01Icon} size={14} />
                                    </Button>
                                </div>

                                <div className={styles.endpointTopGrid}>
                                    <Select
                                        label="方法"
                                        value={rule.method}
                                        options={METHOD_OPTIONS}
                                        onValueChange={(method) => updateEndpoint(index, { method })}
                                    />
                                    <Input
                                        label="请求路径"
                                        placeholder="例如: /api/auth/login"
                                        value={rule.path}
                                        onChange={(e) =>
                                            updateEndpoint(index, { path: e.target.value })
                                        }
                                    />
                                </div>

                                <div className={styles.fieldGrid3}>
                                    <Input
                                        label="用户名字段"
                                        placeholder="例如: username"
                                        value={rule.usernameField ?? ""}
                                        onChange={(e) =>
                                            updateEndpoint(index, {
                                                usernameField: e.target.value,
                                            })
                                        }
                                    />
                                    <Input
                                        label="失败状态码"
                                        placeholder="例如: 401, 403"
                                        value={
                                            codeDrafts[rowKey] ??
                                            rule.failureStatusCodes.join(", ")
                                        }
                                        onChange={(e) => {
                                            const text = e.target.value;
                                            setCodeDrafts((prev) => ({
                                                ...prev,
                                                [rowKey]: text,
                                            }));
                                            updateEndpoint(index, {
                                                failureStatusCodes: parseStatusCodes(text),
                                            });
                                        }}
                                        onBlur={() =>
                                            setCodeDrafts((prev) => {
                                                if (!(rowKey in prev)) return prev;
                                                const next = { ...prev };
                                                delete next[rowKey];
                                                return next;
                                            })
                                        }
                                    />
                                    <Input
                                        label="结果响应头"
                                        placeholder="例如: X-Auth-Result"
                                        value={rule.resultHeader ?? ""}
                                        onChange={(e) =>
                                            updateEndpoint(index, {
                                                resultHeader: e.target.value,
                                            })
                                        }
                                    />
                                </div>
                            </div>
                        );
                    })}

                    <div>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={addEndpoint}
                        >
                            <Icon icon={Add01Icon} size={14} />
                            添加登录接口
                        </Button>
                    </div>

                    <Alert tone="info" title="匹配与验证说明">
                        路径填写访问者请求的完整路径 (忽略大小写与末尾斜杠)。若上游登录失败仍返回 200，可返回响应头 X-Auth-Result: fail / success 并填入「结果响应头」，网关读取后会将其移除。人机验证默认使用内置计算验证 (PoW)，阈值可在「系统设置」中调整。
                    </Alert>
                </>
            ) : value && endpoints.length > 0 ? (
                <p className={styles.fieldHint}>
                    已暂存 {endpoints.length} 条登录接口草稿，重新开启「启用登录保护」后可继续编辑。
                </p>
            ) : null}
        </div>
    );
}
