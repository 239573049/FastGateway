import { useEffect, useMemo, useState } from "react";

import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { Switch } from "@/components/arc/switch/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { Textarea } from "@/components/arc/textarea/textarea";
import { createServer, updateServer } from "@/services/ServerService";
import {
    ClientIpSource,
    clientIpSourceOptions,
    frameOptionsOptions,
    referrerPolicyOptions,
    type Server,
} from "@/types";
import { toast } from "@/utils/toast";

import styles from "../server.module.css";

type TabKey = "basic" | "limits" | "features";

type FieldErrors = Partial<
    Record<
        | "name"
        | "listen"
        | "timeout"
        | "maxRequestBodySize"
        | "maxConcurrentConnections"
        | "maxConcurrentUpgradedConnections"
        | "failoverConnectTimeoutMs"
        | "failoverBudgetMs"
        | "redirectHttps",
        string
    >
>;

interface ServerDrawerProps {
    open: boolean;
    mode: "create" | "edit";
    server?: Server | null;
    onOpenChange: (open: boolean) => void;
    onSaved: () => void;
}

const DEFAULT_SERVER: Server = {
    id: null,
    name: "",
    listen: 80,
    description: "",
    enable: true,
    staticCompress: false,
    enableBlacklist: true,
    enableWhitelist: false,
    enableTunnel: false,
    redirectHttps: false,
    isHttps: false,
    frameOptions: "SAMEORIGIN",
    referrerPolicy: "no-referrer",
    onLine: false,
    clientIpSource: ClientIpSource.Default,
    copyRequestHost: true,
    maxRequestBodySize: null,
    timeout: 900,
    enableRequestFailover: false,
    failoverConnectTimeoutMs: 150,
    failoverBudgetMs: 500,
    maxConcurrentConnections: 4096,
    maxConcurrentUpgradedConnections: 1024,
};

const BASIC_FIELDS: Array<keyof FieldErrors> = ["name", "listen"];
const LIMIT_FIELDS: Array<keyof FieldErrors> = [
    "timeout",
    "maxRequestBodySize",
    "maxConcurrentConnections",
    "maxConcurrentUpgradedConnections",
    "failoverConnectTimeoutMs",
    "failoverBudgetMs",
];
const FEATURE_FIELDS: Array<keyof FieldErrors> = ["redirectHttps"];

const MAX_CONCURRENT_LIMIT = 1_000_000;

function parseNullableNumber(raw: string): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function parseRequiredNumber(raw: string): number {
    const trimmed = raw.trim();
    if (!trimmed) return Number.NaN;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function validateServer(value: Server, listenText: string): FieldErrors {
    const errors: FieldErrors = {};

    if (!value.name.trim()) {
        errors.name = "服务名称不能为空";
    }

    const listenTrimmed = listenText.trim();
    const listenNum = Number(listenTrimmed);
    if (
        listenTrimmed === "" ||
        !Number.isInteger(listenNum) ||
        listenNum < 0 ||
        listenNum > 65535
    ) {
        errors.listen = "端口需为 0 到 65535 之间的整数";
    }

    if (!Number.isFinite(value.timeout) || value.timeout <= 0) {
        errors.timeout = "超时时间必须大于 0 秒";
    }

    if (
        value.maxRequestBodySize !== null &&
        (!Number.isFinite(value.maxRequestBodySize) || value.maxRequestBodySize <= 0)
    ) {
        errors.maxRequestBodySize = "最大请求体大小必须大于 0，留空表示不限制";
    }

    if (
        value.maxConcurrentConnections !== null &&
        (!Number.isInteger(value.maxConcurrentConnections) ||
            value.maxConcurrentConnections <= 0 ||
            value.maxConcurrentConnections > MAX_CONCURRENT_LIMIT)
    ) {
        errors.maxConcurrentConnections = "入站连接上限需为 1 到 1,000,000 之间的整数，留空表示不限制";
    }

    if (
        value.maxConcurrentUpgradedConnections !== null &&
        (!Number.isInteger(value.maxConcurrentUpgradedConnections) ||
            value.maxConcurrentUpgradedConnections <= 0 ||
            value.maxConcurrentUpgradedConnections > MAX_CONCURRENT_LIMIT)
    ) {
        errors.maxConcurrentUpgradedConnections =
            "升级连接上限需为 1 到 1,000,000 之间的整数，留空表示不限制";
    }

    if (value.enableRequestFailover) {
        if (
            !Number.isFinite(value.failoverConnectTimeoutMs) ||
            value.failoverConnectTimeoutMs <= 0
        ) {
            errors.failoverConnectTimeoutMs = "连接超时必须大于 0 ms";
        }
        if (
            !Number.isFinite(value.failoverBudgetMs) ||
            value.failoverBudgetMs < value.failoverConnectTimeoutMs
        ) {
            errors.failoverBudgetMs = "总预算不能小于连接超时";
        }
    }

    if (value.redirectHttps && !value.isHttps) {
        errors.redirectHttps = "启用 HTTPS 重定向时必须同时启用 HTTPS";
    }

    return errors;
}

export default function ServerDrawer({
    open,
    mode,
    server = null,
    onOpenChange,
    onSaved,
}: ServerDrawerProps) {
    const [tab, setTab] = useState<TabKey>("basic");
    const [submitting, setSubmitting] = useState(false);
    const [value, setValue] = useState<Server>(DEFAULT_SERVER);
    const [listenText, setListenText] = useState("80");
    const [timeoutText, setTimeoutText] = useState("900");
    const [maxBodyText, setMaxBodyText] = useState("");
    const [maxConnText, setMaxConnText] = useState("4096");
    const [maxUpgradedText, setMaxUpgradedText] = useState("1024");
    const [failoverConnectTimeoutText, setFailoverConnectTimeoutText] = useState("150");
    const [failoverBudgetText, setFailoverBudgetText] = useState("500");
    const [errors, setErrors] = useState<FieldErrors>({});

    useEffect(() => {
        if (!open) return;
        const next = mode === "edit" && server ? { ...DEFAULT_SERVER, ...server } : { ...DEFAULT_SERVER };
        setTab("basic");
        setSubmitting(false);
        setErrors({});
        setValue(next);
        setListenText(String(next.listen ?? 0));
        setTimeoutText(String(next.timeout ?? DEFAULT_SERVER.timeout));
        setMaxBodyText(next.maxRequestBodySize === null ? "" : String(next.maxRequestBodySize));
        setMaxConnText(
            next.maxConcurrentConnections === null ? "" : String(next.maxConcurrentConnections)
        );
        setMaxUpgradedText(
            next.maxConcurrentUpgradedConnections === null
                ? ""
                : String(next.maxConcurrentUpgradedConnections)
        );
        setFailoverConnectTimeoutText(
            String(next.failoverConnectTimeoutMs ?? DEFAULT_SERVER.failoverConnectTimeoutMs)
        );
        setFailoverBudgetText(String(next.failoverBudgetMs ?? DEFAULT_SERVER.failoverBudgetMs));
    }, [mode, open, server]);

    const ipOptions = useMemo(
        () =>
            clientIpSourceOptions.map((item) => ({
                value: String(item.value),
                label: item.label,
            })),
        []
    );

    const frameOptions = useMemo(
        () =>
            frameOptionsOptions.map((item) => ({
                value: item.value,
                label: item.label,
            })),
        []
    );

    const referrerOptions = useMemo(
        () =>
            referrerPolicyOptions.map((item) => ({
                value: item.value,
                label: item.label,
            })),
        []
    );

    const basicHasError = BASIC_FIELDS.some((key) => Boolean(errors[key]));
    const limitsHasError = LIMIT_FIELDS.some((key) => Boolean(errors[key]));
    const featuresHasError = FEATURE_FIELDS.some((key) => Boolean(errors[key]));
    const errorCount = Object.values(errors).filter(Boolean).length;

    const clearError = (key: keyof FieldErrors) => {
        setErrors((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
        });
    };

    const handleSubmit = async () => {
        if (submitting) return;
        const nextListen = Number(listenText.trim());
        const parsedFailoverConnect = parseRequiredNumber(failoverConnectTimeoutText);
        const parsedFailoverBudget = parseRequiredNumber(failoverBudgetText);
        const draft: Server = {
            ...value,
            name: value.name.trim(),
            description: value.description?.trim() ? value.description.trim() : "",
            listen: Number.isFinite(nextListen) ? nextListen : Number.NaN,
            timeout: parseRequiredNumber(timeoutText),
            maxRequestBodySize: parseNullableNumber(maxBodyText),
            maxConcurrentConnections: parseNullableNumber(maxConnText),
            maxConcurrentUpgradedConnections: parseNullableNumber(maxUpgradedText),
            failoverConnectTimeoutMs: value.enableRequestFailover
                ? parsedFailoverConnect
                : Number.isFinite(parsedFailoverConnect) && parsedFailoverConnect > 0
                  ? parsedFailoverConnect
                  : DEFAULT_SERVER.failoverConnectTimeoutMs,
            failoverBudgetMs: value.enableRequestFailover
                ? parsedFailoverBudget
                : Number.isFinite(parsedFailoverBudget) && parsedFailoverBudget > 0
                  ? parsedFailoverBudget
                  : DEFAULT_SERVER.failoverBudgetMs,
        };

        const validation = validateServer(draft, listenText);
        if (Object.keys(validation).length > 0) {
            setErrors(validation);
            if (BASIC_FIELDS.some((k) => Boolean(validation[k]))) {
                setTab("basic");
            } else if (LIMIT_FIELDS.some((k) => Boolean(validation[k]))) {
                setTab("limits");
            } else {
                setTab("features");
            }
            return;
        }

        if (mode === "edit" && !draft.id) {
            toast.error("服务 ID 无效");
            return;
        }

        setErrors({});
        setSubmitting(true);
        try {
            const res =
                mode === "create"
                    ? await createServer(draft)
                    : await updateServer(draft.id as string, draft);
            if (res?.success === false) {
                toast.error(res.message || "保存失败");
                return;
            }
            toast.success(mode === "create" ? "服务创建成功" : "服务配置已更新");
            onSaved();
            onOpenChange(false);
        } catch {
            toast.error(mode === "create" ? "创建服务失败" : "更新服务失败");
        } finally {
            setSubmitting(false);
        }
    };

    const tunnelChanged =
        mode === "edit" && server ? value.enableTunnel !== server.enableTunnel : false;

    const currentIpDescription = clientIpSourceOptions.find(
        (item) => item.value === value.clientIpSource
    )?.description;

    const currentFrameDescription = frameOptionsOptions.find(
        (item) => item.value === (value.frameOptions || "SAMEORIGIN")
    )?.description;

    const currentReferrerDescription = referrerPolicyOptions.find(
        (item) => item.value === (value.referrerPolicy || "no-referrer")
    )?.description;

    return (
        <Drawer open={open} onOpenChange={onOpenChange}>
            <DrawerContent
                side="right"
                className={styles.drawerWide}
                title={mode === "create" ? "新增服务" : "编辑服务"}
                description={
                    mode === "create"
                        ? "创建一个新的代理监听节点并配置连接与安全策略。"
                        : `修改「${server?.name || "服务"}」的监听参数、连接限额与安全特性。`
                }
            >
                <form
                    className={styles.drawerBodyInner}
                    noValidate
                    onSubmit={(event) => {
                        event.preventDefault();
                        void handleSubmit();
                    }}
                >
                    <Tabs value={tab} onValueChange={(next) => setTab(next as TabKey)}>
                        <TabsList>
                            <TabsTrigger value="basic">
                                <span className={styles.tabLabel}>
                                    基础配置
                                    {basicHasError ? <span className={styles.tabErrorDot} aria-label="存在错误" /> : null}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="limits">
                                <span className={styles.tabLabel}>
                                    连接与限额
                                    {limitsHasError ? <span className={styles.tabErrorDot} aria-label="存在错误" /> : null}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="features">
                                <span className={styles.tabLabel}>
                                    安全与特性
                                    {featuresHasError ? <span className={styles.tabErrorDot} aria-label="存在错误" /> : null}
                                </span>
                            </TabsTrigger>
                        </TabsList>

                        <TabsContent value="basic">
                            <div className={styles.tabContent}>
                                <div className={styles.fieldGrid}>
                                    <Input
                                        label="服务名称"
                                        placeholder="例如: API 网关"
                                        value={value.name}
                                        error={errors.name}
                                        onChange={(e) => {
                                            setValue((prev) => ({
                                                ...prev,
                                                name: e.target.value,
                                            }));
                                            clearError("name");
                                        }}
                                    />
                                    <Input
                                        label="监听端口"
                                        type="number"
                                        min={0}
                                        max={65535}
                                        placeholder="0 到 65535（0 为系统分配）"
                                        description="支持 0 到 65535，设置为 0 时由系统自动分配可用端口。"
                                        value={listenText}
                                        error={errors.listen}
                                        onChange={(e) => {
                                            setListenText(e.target.value);
                                            clearError("listen");
                                        }}
                                    />
                                </div>

                                <Textarea
                                    label="服务描述"
                                    placeholder="例如: 对外提供 /api 转发，启用 HTTPS 重定向"
                                    description="可选备注，便于区分节点用途。"
                                    value={value.description ?? ""}
                                    onChange={(e) =>
                                        setValue((prev) => ({
                                            ...prev,
                                            description: e.target.value,
                                        }))
                                    }
                                />

                                <div className={styles.switchCard}>
                                    <div className={styles.switchCopy}>
                                        <span className={styles.switchTitle}>启用服务</span>
                                        <p className={styles.switchDesc}>
                                            开启后随网关启动并允许对外接收流量。
                                        </p>
                                    </div>
                                    <Switch
                                        aria-label="启用服务"
                                        checked={value.enable}
                                        onCheckedChange={(checked) =>
                                            setValue((prev) => ({ ...prev, enable: checked }))
                                        }
                                    />
                                </div>
                            </div>
                        </TabsContent>

                        <TabsContent value="limits">
                            <div className={styles.tabContent}>
                                <div className={styles.fieldGrid}>
                                    <Input
                                        label="请求超时 (秒)"
                                        type="number"
                                        min={1}
                                        placeholder="900"
                                        description="默认 900 秒（15 分钟）。"
                                        value={timeoutText}
                                        error={errors.timeout}
                                        onChange={(e) => {
                                            setTimeoutText(e.target.value);
                                            clearError("timeout");
                                        }}
                                    />
                                    <Input
                                        label="最大请求体大小 (字节)"
                                        type="number"
                                        min={1}
                                        placeholder="留空表示不限制"
                                        description="限制单个入站请求体字节数，留空则不限制。"
                                        value={maxBodyText}
                                        error={errors.maxRequestBodySize}
                                        onChange={(e) => {
                                            setMaxBodyText(e.target.value);
                                            clearError("maxRequestBodySize");
                                        }}
                                    />
                                </div>

                                <div className={styles.fieldGrid}>
                                    <Input
                                        label="入站连接上限"
                                        type="number"
                                        min={1}
                                        max={1000000}
                                        placeholder="例如: 4096，留空不限制"
                                        description="当前网关允许同时保持的 Kestrel 入站连接数。"
                                        value={maxConnText}
                                        error={errors.maxConcurrentConnections}
                                        onChange={(e) => {
                                            setMaxConnText(e.target.value);
                                            clearError("maxConcurrentConnections");
                                        }}
                                    />
                                    <Input
                                        label="升级连接上限"
                                        type="number"
                                        min={1}
                                        max={1000000}
                                        placeholder="例如: 1024，留空不限制"
                                        description="WebSocket 等升级连接的并发上限。"
                                        value={maxUpgradedText}
                                        error={errors.maxConcurrentUpgradedConnections}
                                        onChange={(e) => {
                                            setMaxUpgradedText(e.target.value);
                                            clearError("maxConcurrentUpgradedConnections");
                                        }}
                                    />
                                </div>

                                <div className={styles.groupCard}>
                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>
                                                请求级故障转移
                                            </span>
                                            <p className={styles.switchDesc}>
                                                仅对 GET/HEAD/OPTIONS 生效，网络层失败时尝试切换其他健康节点。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="请求级故障转移"
                                            checked={value.enableRequestFailover}
                                            onCheckedChange={(checked) => {
                                                setValue((prev) => ({
                                                    ...prev,
                                                    enableRequestFailover: checked,
                                                }));
                                                if (!checked) {
                                                    clearError("failoverConnectTimeoutMs");
                                                    clearError("failoverBudgetMs");
                                                }
                                            }}
                                        />
                                    </div>

                                    <div className={styles.fieldGrid}>
                                        <Input
                                            label="故障转移连接超时 (ms)"
                                            type="number"
                                            min={1}
                                            placeholder="150"
                                            disabled={!value.enableRequestFailover}
                                            value={failoverConnectTimeoutText}
                                            error={errors.failoverConnectTimeoutMs}
                                            onChange={(e) => {
                                                setFailoverConnectTimeoutText(e.target.value);
                                                clearError("failoverConnectTimeoutMs");
                                            }}
                                        />
                                        <Input
                                            label="故障转移总预算 (ms)"
                                            type="number"
                                            min={1}
                                            placeholder="500"
                                            disabled={!value.enableRequestFailover}
                                            value={failoverBudgetText}
                                            error={errors.failoverBudgetMs}
                                            onChange={(e) => {
                                                setFailoverBudgetText(e.target.value);
                                                clearError("failoverBudgetMs");
                                            }}
                                        />
                                    </div>
                                </div>
                            </div>
                        </TabsContent>

                        <TabsContent value="features">
                            <div className={styles.tabContent}>
                                <div className={styles.groupCard}>
                                    <Select
                                        label="客户端 IP 获取方式"
                                        description={currentIpDescription}
                                        value={String(value.clientIpSource)}
                                        options={ipOptions}
                                        onValueChange={(next) =>
                                            setValue((prev) => ({
                                                ...prev,
                                                clientIpSource: Number(next) as ClientIpSource,
                                            }))
                                        }
                                    />
                                    <Select
                                        label="iframe 嵌套策略 (X-Frame-Options)"
                                        description={currentFrameDescription}
                                        value={value.frameOptions || "SAMEORIGIN"}
                                        options={frameOptions}
                                        onValueChange={(next) =>
                                            setValue((prev) => ({ ...prev, frameOptions: next }))
                                        }
                                    />
                                    <Select
                                        label="Referrer-Policy (来源信息)"
                                        description={currentReferrerDescription}
                                        value={value.referrerPolicy || "no-referrer"}
                                        options={referrerOptions}
                                        onValueChange={(next) =>
                                            setValue((prev) => ({ ...prev, referrerPolicy: next }))
                                        }
                                    />
                                </div>

                                <div className={styles.switchGrid}>
                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>启用 HTTPS</span>
                                            <p className={styles.switchDesc}>
                                                为当前监听端口启用 TLS 终止（需匹配证书）。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="启用 HTTPS"
                                            checked={value.isHttps}
                                            onCheckedChange={(checked) => {
                                                setValue((prev) => ({
                                                    ...prev,
                                                    isHttps: checked,
                                                    redirectHttps: checked
                                                        ? prev.redirectHttps
                                                        : false,
                                                }));
                                                clearError("redirectHttps");
                                            }}
                                        />
                                    </div>

                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>强制 HTTPS</span>
                                            <p className={styles.switchDesc}>
                                                自动将 HTTP 请求重定向到 443 的 HTTPS（开启时会联动启用 HTTPS）。
                                            </p>
                                            {errors.redirectHttps ? (
                                                <p className={styles.fieldError}>
                                                    {errors.redirectHttps}
                                                </p>
                                            ) : null}
                                        </div>
                                        <Switch
                                            aria-label="强制 HTTPS"
                                            checked={value.redirectHttps}
                                            onCheckedChange={(checked) => {
                                                setValue((prev) => ({
                                                    ...prev,
                                                    redirectHttps: checked,
                                                    isHttps: checked ? true : prev.isHttps,
                                                }));
                                                clearError("redirectHttps");
                                            }}
                                        />
                                    </div>

                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>静态压缩</span>
                                            <p className={styles.switchDesc}>
                                                对静态代理内容启用压缩以降低带宽消耗。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="静态压缩"
                                            checked={value.staticCompress}
                                            onCheckedChange={(checked) =>
                                                setValue((prev) => ({
                                                    ...prev,
                                                    staticCompress: checked,
                                                }))
                                            }
                                        />
                                    </div>

                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>复制请求 Host</span>
                                            <p className={styles.switchDesc}>
                                                将访问域名复制到下游请求 Host，保持原始域名。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="复制请求 Host"
                                            checked={value.copyRequestHost}
                                            onCheckedChange={(checked) =>
                                                setValue((prev) => ({
                                                    ...prev,
                                                    copyRequestHost: checked,
                                                }))
                                            }
                                        />
                                    </div>

                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>启用黑名单</span>
                                            <p className={styles.switchDesc}>
                                                使用全局黑名单策略拦截异常来源。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="启用黑名单"
                                            checked={value.enableBlacklist}
                                            onCheckedChange={(checked) =>
                                                setValue((prev) => ({
                                                    ...prev,
                                                    enableBlacklist: checked,
                                                }))
                                            }
                                        />
                                    </div>

                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>启用白名单</span>
                                            <p className={styles.switchDesc}>
                                                使用全局白名单策略进行访问过滤。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="启用白名单"
                                            checked={value.enableWhitelist}
                                            onCheckedChange={(checked) =>
                                                setValue((prev) => ({
                                                    ...prev,
                                                    enableWhitelist: checked,
                                                }))
                                            }
                                        />
                                    </div>

                                    <div className={styles.switchCard}>
                                        <div className={styles.switchCopy}>
                                            <span className={styles.switchTitle}>启用隧道</span>
                                            <p className={styles.switchDesc}>
                                                挂载隧道接入端点，客户端凭密钥接入。节点与密钥在「节点管理」创建。
                                            </p>
                                        </div>
                                        <Switch
                                            aria-label="启用隧道"
                                            checked={value.enableTunnel}
                                            onCheckedChange={(checked) =>
                                                setValue((prev) => ({
                                                    ...prev,
                                                    enableTunnel: checked,
                                                }))
                                            }
                                        />
                                    </div>
                                </div>

                                {value.enableTunnel || tunnelChanged ? (
                                    <Alert
                                        tone="info"
                                        title={
                                            tunnelChanged
                                                ? "隧道配置变更需重启服务生效"
                                                : "隧道端点挂载说明"
                                        }
                                    >
                                        修改「启用隧道」后需要停止并重新启动该服务，新的隧道接入端点才会生效。
                                    </Alert>
                                ) : null}
                            </div>
                        </TabsContent>
                    </Tabs>

                    <div className={styles.drawerFooter}>
                        {errorCount > 0 ? (
                            <span className={styles.footerSummary} role="alert">
                                有 {errorCount} 项配置需要修正
                            </span>
                        ) : (
                            <span />
                        )}
                        <div className={styles.footerButtons}>
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={submitting}
                                onClick={() => onOpenChange(false)}
                            >
                                取消
                            </Button>
                            <Button type="submit" variant="primary" loading={submitting}>
                                {mode === "create" ? "创建服务" : "保存更新"}
                            </Button>
                        </div>
                    </div>
                </form>
            </DrawerContent>
        </Drawer>
    );
}
