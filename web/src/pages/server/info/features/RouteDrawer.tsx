import { useEffect, useRef, useState } from "react";
import {
    Add01Icon,
    Cancel01Icon,
    File01Icon,
    Layers01Icon,
    ServerStack01Icon,
} from "@hugeicons/core-free-icons";

import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Input } from "@/components/arc/input/input";
import { Icon } from "@/components/arc/lib/icons";
import { NumberField } from "@/components/arc/number-field/number-field";
import { RadioCards, type RadioCardOption } from "@/components/arc/radio-cards/radio-cards";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { Switch } from "@/components/arc/switch/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { TagInput } from "@/components/arc/tag-input/tag-input";
import {
    check,
    checkSrvcie,
    createDomain,
    updateDomain,
} from "@/services/DomainNameService";
import { ServiceType, type DomainName } from "@/types";
import { toast } from "@/utils/toast";

import AccessNodeSelect from "./AccessNodeSelect";
import LoginProtectionEditor from "./LoginProtectionEditor";
import { normalizeRiskProtection, validateRiskProtection } from "./loginProtection";
import PeerAccelerationEditor from "./PeerAccelerationEditor";
import {
    normalizePeerAcceleration,
    validatePeerAcceleration,
} from "./peerAcceleration";
import styles from "../info.module.css";

type TabKey = "basic" | "upstream" | "headers" | "security";

type CheckState = {
    loading: boolean;
    ok?: boolean;
    message?: string;
};

type FieldErrors = {
    path?: string;
    service?: string;
    root?: string;
    upStreams?: string;
    healthCheckPath?: string;
    healthCheckIntervalSeconds?: string;
    healthCheckTimeoutSeconds?: string;
    peerAcceleration?: string;
    riskProtection?: string;
};

interface RouteDrawerProps {
    open: boolean;
    mode: "create" | "edit";
    serverId: string;
    domain?: DomainName | null;
    onOpenChange: (open: boolean) => void;
    onSaved: () => void;
}

const SERVICE_TYPE_OPTIONS: RadioCardOption[] = [
    {
        value: ServiceType.Service.toString(),
        label: "单一服务",
        description: "将流量转发到单个后端 HTTP/HTTPS 地址",
        icon: <Icon icon={ServerStack01Icon} size={16} />,
    },
    {
        value: ServiceType.ServiceCluster.toString(),
        label: "服务集群",
        description: "多节点加权负载均衡与健康探测",
        icon: <Icon icon={Layers01Icon} size={16} />,
    },
    {
        value: ServiceType.StaticFile.toString(),
        label: "静态文件",
        description: "直接托管本地静态目录与 SPA 回退",
        icon: <Icon icon={File01Icon} size={16} />,
    },
];

function createEmptyDomain(serverId: string): DomainName {
    return {
        domains: [],
        serverId,
        serviceType: ServiceType.Service,
        headers: [],
        tryFiles: [],
        enable: true,
        enableBotProtection: false,
        peerAcceleration: null,
        riskProtection: null,
        service: "",
        upStreams: [],
        enableHealthCheck: false,
        healthCheckPath: "/health",
        healthCheckIntervalSeconds: 10,
        healthCheckTimeoutSeconds: 3,
        root: "",
        path: "/",
    };
}

export default function RouteDrawer({
    open,
    mode,
    serverId,
    domain = null,
    onOpenChange,
    onSaved,
}: RouteDrawerProps) {
    const [tab, setTab] = useState<TabKey>("basic");
    const [submitting, setSubmitting] = useState(false);
    const [value, setValue] = useState<DomainName>(() => createEmptyDomain(serverId));
    const [errors, setErrors] = useState<FieldErrors>({});
    const [serviceCheck, setServiceCheck] = useState<CheckState>({ loading: false });
    const [rootCheck, setRootCheck] = useState<CheckState>({ loading: false });
    const [upstreamKeys, setUpstreamKeys] = useState<string[]>([]);
    const [upstreamChecks, setUpstreamChecks] = useState<Record<string, CheckState>>({});
    const [sessionSeed, setSessionSeed] = useState(0);

    const keySeqRef = useRef(0);
    const serviceCheckSeqRef = useRef(0);
    const rootCheckSeqRef = useRef(0);
    const upstreamCheckSeqRef = useRef<Record<string, number>>({});

    const nextRowKey = () => {
        keySeqRef.current += 1;
        return `upstream-${keySeqRef.current}`;
    };

    useEffect(() => {
        if (!open) {
            serviceCheckSeqRef.current += 1;
            rootCheckSeqRef.current += 1;
            upstreamCheckSeqRef.current = {};
            return;
        }
        const base = createEmptyDomain(serverId);
        const next: DomainName =
            mode === "edit" && domain
                ? {
                      ...base,
                      ...domain,
                      serverId: serverId || domain.serverId,
                      domains: [...(domain.domains ?? [])],
                      tryFiles: [...(domain.tryFiles ?? [])],
                      headers: (domain.headers ?? []).map((h) => ({ ...h })),
                      upStreams: (domain.upStreams ?? []).map((u) => ({
                          service: u.service ?? "",
                          weight:
                              Number.isFinite(u.weight) && u.weight > 0 ? u.weight : 1,
                      })),
                  }
                : base;

        serviceCheckSeqRef.current += 1;
        rootCheckSeqRef.current += 1;
        upstreamCheckSeqRef.current = {};

        setSessionSeed((prev) => prev + 1);
        setTab("basic");
        setSubmitting(false);
        setErrors({});
        setServiceCheck({ loading: false });
        setRootCheck({ loading: false });
        setUpstreamKeys(next.upStreams.map(() => nextRowKey()));
        setUpstreamChecks({});
        setValue(next);
    }, [domain, mode, open, serverId]);

    const supportsUpstream =
        value.serviceType === ServiceType.Service ||
        value.serviceType === ServiceType.ServiceCluster;

    const clearError = (key: keyof FieldErrors) => {
        setErrors((prev) => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
        });
    };

    const runServiceCheck = async (target: string | null | undefined, rowKey?: string) => {
        const trimmed = target?.trim() ?? "";
        if (!trimmed) return;

        let seq: number;
        if (rowKey === undefined) {
            seq = ++serviceCheckSeqRef.current;
            setServiceCheck({ loading: true });
        } else {
            seq = (upstreamCheckSeqRef.current[rowKey] ?? 0) + 1;
            upstreamCheckSeqRef.current[rowKey] = seq;
            setUpstreamChecks((prev) => ({ ...prev, [rowKey]: { loading: true } }));
        }

        try {
            const res = await checkSrvcie({ path: trimmed });
            if (rowKey === undefined) {
                if (seq !== serviceCheckSeqRef.current) return;
            } else if (seq !== upstreamCheckSeqRef.current[rowKey]) {
                return;
            }
            const nextState: CheckState = {
                loading: false,
                ok: Boolean(res?.success),
                message: res?.success ? "访问正常" : res?.message || "访问失败",
            };
            if (rowKey === undefined) {
                setServiceCheck(nextState);
            } else {
                setUpstreamChecks((prev) => ({ ...prev, [rowKey]: nextState }));
            }
        } catch {
            if (rowKey === undefined) {
                if (seq !== serviceCheckSeqRef.current) return;
            } else if (seq !== upstreamCheckSeqRef.current[rowKey]) {
                return;
            }
            const nextState: CheckState = {
                loading: false,
                ok: false,
                message: "检测请求失败",
            };
            if (rowKey === undefined) {
                setServiceCheck(nextState);
            } else {
                setUpstreamChecks((prev) => ({ ...prev, [rowKey]: nextState }));
            }
        }
    };

    const runRootCheck = async () => {
        const trimmed = value.root?.trim() ?? "";
        if (!trimmed) return;
        const seq = ++rootCheckSeqRef.current;
        setRootCheck({ loading: true });
        try {
            const res = await check({ path: trimmed });
            if (seq !== rootCheckSeqRef.current) return;
            if (res?.success === false) {
                setRootCheck({
                    loading: false,
                    ok: false,
                    message: res.message || "检测请求失败",
                });
                return;
            }
            setRootCheck({
                loading: false,
                ok: Boolean(res?.data),
                message: res?.data ? "目录或文件存在" : "目录或文件不存在",
            });
        } catch {
            if (seq !== rootCheckSeqRef.current) return;
            setRootCheck({
                loading: false,
                ok: false,
                message: "检测请求失败",
            });
        }
    };

    const addUpstream = () => {
        const rowKey = nextRowKey();
        setUpstreamKeys((prev) => [...prev, rowKey]);
        setValue((prev) => ({
            ...prev,
            upStreams: [...prev.upStreams, { service: "", weight: 1 }],
        }));
        clearError("upStreams");
    };

    const removeUpstream = (index: number) => {
        const rowKey = upstreamKeys[index];
        setUpstreamKeys((prev) => prev.filter((_, i) => i !== index));
        if (rowKey) {
            delete upstreamCheckSeqRef.current[rowKey];
            setUpstreamChecks((prev) => {
                if (!(rowKey in prev)) return prev;
                const next = { ...prev };
                delete next[rowKey];
                return next;
            });
        }
        setValue((prev) => ({
            ...prev,
            upStreams: prev.upStreams.filter((_, i) => i !== index),
        }));
        clearError("upStreams");
    };

    const updateUpstream = (
        index: number,
        patch: { service?: string; weight?: number }
    ) => {
        const rowKey = upstreamKeys[index];
        setValue((prev) => ({
            ...prev,
            upStreams: prev.upStreams.map((item, i) =>
                i === index ? { ...item, ...patch } : item
            ),
        }));
        if (patch.service !== undefined && rowKey) {
            upstreamCheckSeqRef.current[rowKey] = (upstreamCheckSeqRef.current[rowKey] ?? 0) + 1;
            setUpstreamChecks((prev) => {
                if (!prev[rowKey]) return prev;
                const next = { ...prev };
                delete next[rowKey];
                return next;
            });
        }
        clearError("upStreams");
    };

    const addHeader = () => {
        setValue((prev) => ({
            ...prev,
            headers: [...prev.headers, { key: "", value: "" }],
        }));
    };

    const removeHeader = (index: number) => {
        setValue((prev) => ({
            ...prev,
            headers: prev.headers.filter((_, i) => i !== index),
        }));
    };

    const updateHeader = (index: number, patch: { key?: string; value?: string }) => {
        setValue((prev) => ({
            ...prev,
            headers: prev.headers.map((item, i) =>
                i === index ? { ...item, ...patch } : item
            ),
        }));
    };

    const validate = (): FieldErrors => {
        const next: FieldErrors = {};
        const path = value.path.trim();

        if (!path) {
            next.path = "匹配路径不能为空";
        } else if (!path.startsWith("/")) {
            next.path = "匹配路径需以 / 开头";
        }

        if (value.serviceType === ServiceType.Service && !value.service?.trim()) {
            next.service = "服务地址不能为空";
        }

        if (value.serviceType === ServiceType.StaticFile && !value.root?.trim()) {
            next.root = "根目录不能为空";
        }

        if (value.serviceType === ServiceType.ServiceCluster) {
            if (value.upStreams.length === 0) {
                next.upStreams = "请至少添加一个上游节点";
            } else if (value.upStreams.some((item) => !item.service.trim())) {
                next.upStreams = "存在空的节点服务地址，请填写或移除";
            } else if (value.upStreams.some((item) => !Number.isFinite(item.weight) || item.weight <= 0)) {
                next.upStreams = "节点权重需为大于 0 的整数";
            }
        }

        const hcEnabled = value.enableHealthCheck && supportsUpstream;
        if (hcEnabled) {
            const hcPath = value.healthCheckPath?.trim() ?? "";
            if (!hcPath) {
                next.healthCheckPath = "健康检查路径不能为空";
            } else if (!hcPath.startsWith("/")) {
                next.healthCheckPath = "健康检查路径需以 / 开头";
            }
            if (
                !Number.isFinite(value.healthCheckIntervalSeconds) ||
                value.healthCheckIntervalSeconds <= 0
            ) {
                next.healthCheckIntervalSeconds = "探测间隔需大于 0 秒";
            }
            if (
                !Number.isFinite(value.healthCheckTimeoutSeconds) ||
                value.healthCheckTimeoutSeconds <= 0
            ) {
                next.healthCheckTimeoutSeconds = "探测超时需大于 0 秒";
            } else if (value.healthCheckTimeoutSeconds > value.healthCheckIntervalSeconds) {
                next.healthCheckTimeoutSeconds = "探测超时不能大于探测间隔";
            }
        }

        if (supportsUpstream) {
            const peerError = validatePeerAcceleration(value.peerAcceleration);
            if (peerError) next.peerAcceleration = peerError;
        }

        if (
            value.riskProtection &&
            (value.riskProtection.enable || value.riskProtection.loginEndpoints.length > 0)
        ) {
            const riskError = validateRiskProtection(value.riskProtection);
            if (riskError) next.riskProtection = riskError;
        }

        return next;
    };

    const handleSubmit = async () => {
        if (submitting) return;
        if (!serverId) {
            toast.error("服务 ID 无效");
            return;
        }
        if (mode === "edit" && !value.id) {
            toast.error("路由 ID 无效");
            return;
        }

        const validation = validate();
        if (Object.keys(validation).length > 0) {
            setErrors(validation);
            if (validation.path) {
                setTab("basic");
            } else if (
                validation.service ||
                validation.root ||
                validation.upStreams ||
                validation.healthCheckPath ||
                validation.healthCheckIntervalSeconds ||
                validation.healthCheckTimeoutSeconds
            ) {
                setTab("upstream");
            } else if (validation.peerAcceleration || validation.riskProtection) {
                setTab("security");
            }
            return;
        }

        // Always trim and filter arrays cleanly in BOTH create and update modes.
        const path = value.path.trim();
        const domains = Array.from(
            new Set(value.domains.map((item) => item.trim()).filter(Boolean))
        );
        const tryFiles = Array.from(
            new Set(value.tryFiles.map((item) => item.trim()).filter(Boolean))
        );
        const headers = value.headers
            .map((item) => ({ key: item.key.trim(), value: item.value.trim() }))
            .filter((item) => item.key.length > 0);
        const upStreams = value.upStreams
            .map((item) => ({
                service: item.service.trim(),
                weight:
                    Number.isFinite(item.weight) && item.weight > 0
                        ? Math.trunc(item.weight)
                        : 1,
            }))
            .filter((item) => item.service.length > 0);

        const enableHealthCheck = value.enableHealthCheck && supportsUpstream;
        const healthCheckPath = enableHealthCheck ? value.healthCheckPath?.trim() || "/health" : null;

        const payload: DomainName = {
            ...value,
            serverId,
            path,
            domains,
            tryFiles,
            headers,
            upStreams,
            service: value.service?.trim() ?? "",
            root: value.root?.trim() ?? "",
            enableHealthCheck,
            healthCheckPath,
            peerAcceleration: supportsUpstream
                ? normalizePeerAcceleration(value.peerAcceleration)
                : null,
            riskProtection: normalizeRiskProtection(value.riskProtection),
        };

        setErrors({});
        setSubmitting(true);
        try {
            const res =
                mode === "create"
                    ? await createDomain(payload)
                    : await updateDomain(payload.id as string, payload);
            if (res?.success === false) {
                toast.error(res.message || "保存失败");
                return;
            }
            toast.success(mode === "create" ? "路由创建成功" : "路由配置已保存");
            onSaved();
            onOpenChange(false);
        } catch {
            toast.error(mode === "create" ? "创建路由失败" : "保存路由失败");
        } finally {
            setSubmitting(false);
        }
    };

    const basicHasError = Boolean(errors.path);
    const upstreamHasError = Boolean(
        errors.service ||
            errors.root ||
            errors.upStreams ||
            errors.healthCheckPath ||
            errors.healthCheckIntervalSeconds ||
            errors.healthCheckTimeoutSeconds
    );
    const securityHasError = Boolean(errors.peerAcceleration || errors.riskProtection);
    const errorCount = Object.values(errors).filter(Boolean).length;

    const probeTarget =
        value.serviceType === ServiceType.Service
            ? value.service
            : value.upStreams.find((item) => item.service.trim())?.service ?? null;

    return (
        <Drawer open={open} onOpenChange={onOpenChange}>
            <DrawerContent
                side="right"
                className={styles.drawerWide}
                title={mode === "create" ? "新增路由" : "编辑路由"}
                description={
                    mode === "create"
                        ? "配置域名匹配、路径分发、上游目标及安全加速策略。"
                        : `修改路由「${domain?.path || "/"}」的匹配与转发策略。`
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
                    <div className={styles.drawerEnableBar}>
                        <div className={styles.drawerEnableLeft}>
                            <StatusDot
                                status={value.enable ? "online" : "offline"}
                                label={value.enable ? "路由已启用" : "路由已禁用"}
                                size="sm"
                            />
                            <span className={styles.drawerEnableLabel}>
                                {value.enable ? "参与流量分发" : "暂不参与匹配"}
                            </span>
                        </div>
                        <Switch
                            label="启用路由"
                            checked={value.enable}
                            onCheckedChange={(checked) =>
                                setValue((prev) => ({ ...prev, enable: checked }))
                            }
                        />
                    </div>

                    <Tabs value={tab} onValueChange={(next) => setTab(next as TabKey)}>
                        <TabsList>
                            <TabsTrigger value="basic">
                                <span className={styles.tabLabel}>
                                    基础与类型
                                    {basicHasError ? (
                                        <span className={styles.tabErrorDot} aria-label="存在错误" />
                                    ) : null}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="upstream">
                                <span className={styles.tabLabel}>
                                    上游与探测
                                    {upstreamHasError ? (
                                        <span className={styles.tabErrorDot} aria-label="存在错误" />
                                    ) : null}
                                </span>
                            </TabsTrigger>
                            <TabsTrigger value="headers">请求头</TabsTrigger>
                            <TabsTrigger value="security">
                                <span className={styles.tabLabel}>
                                    安全与加速
                                    {securityHasError ? (
                                        <span className={styles.tabErrorDot} aria-label="存在错误" />
                                    ) : null}
                                </span>
                            </TabsTrigger>
                        </TabsList>

                        <TabsContent value="basic">
                            <div className={styles.tabContent}>
                                <div className={styles.sectionBox}>
                                    <span className={styles.fieldLabel}>转发类型</span>
                                    <RadioCards
                                        layout="grid"
                                        minColumnWidth={160}
                                        options={SERVICE_TYPE_OPTIONS}
                                        value={value.serviceType.toString()}
                                        onValueChange={(next) => {
                                            setValue((prev) => ({
                                                ...prev,
                                                serviceType: Number(next) as ServiceType,
                                            }));
                                            clearError("service");
                                            clearError("root");
                                            clearError("upStreams");
                                        }}
                                    />
                                </div>

                                <TagInput
                                    label="匹配域名"
                                    placeholder="输入域名后按回车添加，例如: api.example.com"
                                    description="支持泛域名 (*.example.com)，留空则匹配任意 Host。"
                                    value={value.domains}
                                    onValueChange={(domains) =>
                                        setValue((prev) => ({ ...prev, domains }))
                                    }
                                />

                                <Input
                                    label="匹配路径"
                                    placeholder="例如: / 或 /api"
                                    description="路径必须以 / 开头。"
                                    value={value.path}
                                    error={errors.path}
                                    onChange={(e) => {
                                        setValue((prev) => ({
                                            ...prev,
                                            path: e.target.value,
                                        }));
                                        clearError("path");
                                    }}
                                />

                                <div className={styles.switchCard}>
                                    <div className={styles.switchCopy}>
                                        <span className={styles.switchTitle}>启用机器人防护</span>
                                        <p className={styles.switchDesc}>
                                            使用 Cloudflare Turnstile 验证业务访客，需先配置全局密钥。
                                        </p>
                                    </div>
                                    <Switch
                                        aria-label="启用机器人防护"
                                        checked={value.enableBotProtection}
                                        onCheckedChange={(checked) =>
                                            setValue((prev) => ({
                                                ...prev,
                                                enableBotProtection: checked,
                                            }))
                                        }
                                    />
                                </div>
                            </div>
                        </TabsContent>

                        <TabsContent value="upstream">
                            <div className={styles.tabContent}>
                                <AccessNodeSelect
                                    value={value.accessNodeId}
                                    onChange={(accessNodeId) =>
                                        setValue((prev) => ({ ...prev, accessNodeId }))
                                    }
                                />

                                {value.serviceType === ServiceType.Service ? (
                                    <div className={styles.sectionBox}>
                                        <h4 className={styles.sectionBoxTitle}>单一服务目标</h4>
                                        <div className={styles.inputWithAction}>
                                            <div className={styles.inputFlex}>
                                                <Input
                                                    label="上游服务地址"
                                                    placeholder="例如: http://127.0.0.1:8080"
                                                    value={value.service ?? ""}
                                                    error={errors.service}
                                                    onChange={(e) => {
                                                        setValue((prev) => ({
                                                            ...prev,
                                                            service: e.target.value,
                                                        }));
                                                        serviceCheckSeqRef.current += 1;
                                                        setServiceCheck({ loading: false });
                                                        clearError("service");
                                                    }}
                                                />
                                            </div>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="md"
                                                loading={serviceCheck.loading}
                                                disabled={!value.service?.trim()}
                                                onClick={() => void runServiceCheck(value.service)}
                                            >
                                                检测
                                            </Button>
                                        </div>
                                        {serviceCheck.message ? (
                                            <div className={styles.checkResultRow}>
                                                <Badge
                                                    tone={serviceCheck.ok ? "success" : "danger"}
                                                    size="sm"
                                                >
                                                    {serviceCheck.message}
                                                </Badge>
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}

                                {value.serviceType === ServiceType.ServiceCluster ? (
                                    <div className={styles.sectionBox}>
                                        <div className={styles.sectionBoxTitle}>
                                            <span>集群上游节点 ({value.upStreams.length})</span>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="sm"
                                                onClick={addUpstream}
                                            >
                                                <Icon icon={Add01Icon} size={14} />
                                                添加节点
                                            </Button>
                                        </div>

                                        {errors.upStreams ? (
                                            <p className={styles.fieldError} role="alert">
                                                {errors.upStreams}
                                            </p>
                                        ) : null}

                                        {value.upStreams.length === 0 ? (
                                            <p className={styles.fieldHint}>
                                                暂无上游节点，请点击右上角「添加节点」。
                                            </p>
                                        ) : null}

                                        {value.upStreams.map((item, index) => {
                                            const rowKey = upstreamKeys[index] ?? `upstream-fallback-${index}`;
                                            const checkState = upstreamChecks[rowKey];
                                            return (
                                                <div key={rowKey} className={styles.upstreamRow}>
                                                    <Input
                                                        label={`节点 ${index + 1} 地址`}
                                                        placeholder="例如: http://127.0.0.1:8080"
                                                        value={item.service}
                                                        onChange={(e) =>
                                                            updateUpstream(index, {
                                                                service: e.target.value,
                                                            })
                                                        }
                                                    />
                                                    <NumberField
                                                        label="权重"
                                                        min={1}
                                                        max={1000}
                                                        step={1}
                                                        value={item.weight || 1}
                                                        onValueChange={(weight) =>
                                                            updateUpstream(index, { weight })
                                                        }
                                                    />
                                                    <div className={styles.upstreamActions}>
                                                        <Button
                                                            type="button"
                                                            variant="secondary"
                                                            size="sm"
                                                            loading={Boolean(checkState?.loading)}
                                                            disabled={!item.service.trim()}
                                                            onClick={() =>
                                                                void runServiceCheck(
                                                                    item.service,
                                                                    rowKey
                                                                )
                                                            }
                                                        >
                                                            检测
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            iconOnly
                                                            aria-label={`移除节点 ${index + 1}`}
                                                            onClick={() => removeUpstream(index)}
                                                        >
                                                            <Icon icon={Cancel01Icon} size={14} />
                                                        </Button>
                                                    </div>
                                                    {checkState?.message ? (
                                                        <div className={styles.checkResultRow}>
                                                            <Badge
                                                                tone={
                                                                    checkState.ok
                                                                        ? "success"
                                                                        : "danger"
                                                                }
                                                                size="sm"
                                                            >
                                                                {checkState.message}
                                                            </Badge>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : null}

                                {value.serviceType === ServiceType.StaticFile ? (
                                    <div className={styles.sectionBox}>
                                        <h4 className={styles.sectionBoxTitle}>静态文件目录</h4>
                                        <div className={styles.inputWithAction}>
                                            <div className={styles.inputFlex}>
                                                <Input
                                                    label="根目录"
                                                    placeholder="例如: /var/www/html"
                                                    value={value.root ?? ""}
                                                    error={errors.root}
                                                    onChange={(e) => {
                                                        setValue((prev) => ({
                                                            ...prev,
                                                            root: e.target.value,
                                                        }));
                                                        rootCheckSeqRef.current += 1;
                                                        setRootCheck({ loading: false });
                                                        clearError("root");
                                                    }}
                                                />
                                            </div>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                size="md"
                                                loading={rootCheck.loading}
                                                disabled={!value.root?.trim()}
                                                onClick={() => void runRootCheck()}
                                            >
                                                检测
                                            </Button>
                                        </div>
                                        {rootCheck.message ? (
                                            <div className={styles.checkResultRow}>
                                                <Badge
                                                    tone={rootCheck.ok ? "success" : "danger"}
                                                    size="sm"
                                                >
                                                    {rootCheck.message}
                                                </Badge>
                                            </div>
                                        ) : null}

                                        <TagInput
                                            label="try_files 回退文件"
                                            placeholder="输入文件名后回车，例如: index.html"
                                            description="按顺序匹配静态文件，适合单页应用 (SPA) 路由回退。"
                                            value={value.tryFiles}
                                            onValueChange={(tryFiles) =>
                                                setValue((prev) => ({ ...prev, tryFiles }))
                                            }
                                        />
                                    </div>
                                ) : null}

                                {supportsUpstream ? (
                                    <div className={styles.sectionBox}>
                                        <h4 className={styles.sectionBoxTitle}>主动健康检查</h4>
                                        <div className={styles.switchCard}>
                                            <div className={styles.switchCopy}>
                                                <span className={styles.switchTitle}>
                                                    启用健康检查
                                                </span>
                                                <p className={styles.switchDesc}>
                                                    定期探测上游节点并在连续失败时自动摘除异常实例。
                                                </p>
                                            </div>
                                            <Switch
                                                aria-label="启用健康检查"
                                                checked={value.enableHealthCheck}
                                                onCheckedChange={(checked) => {
                                                    setValue((prev) => ({
                                                        ...prev,
                                                        enableHealthCheck: checked,
                                                    }));
                                                    if (!checked) {
                                                        clearError("healthCheckPath");
                                                        clearError("healthCheckIntervalSeconds");
                                                        clearError("healthCheckTimeoutSeconds");
                                                    }
                                                }}
                                            />
                                        </div>

                                        <Input
                                            label="健康检查路径"
                                            placeholder="例如: /health 或 /api/health?ready=1"
                                            value={value.healthCheckPath ?? ""}
                                            disabled={!value.enableHealthCheck}
                                            error={errors.healthCheckPath}
                                            onChange={(e) => {
                                                setValue((prev) => ({
                                                    ...prev,
                                                    healthCheckPath: e.target.value,
                                                }));
                                                clearError("healthCheckPath");
                                            }}
                                        />

                                        <div className={styles.fieldGrid}>
                                            <Input
                                                label="探测间隔 (秒)"
                                                type="number"
                                                min={1}
                                                placeholder="10"
                                                disabled={!value.enableHealthCheck}
                                                value={String(value.healthCheckIntervalSeconds)}
                                                error={errors.healthCheckIntervalSeconds}
                                                onChange={(e) => {
                                                    setValue((prev) => ({
                                                        ...prev,
                                                        healthCheckIntervalSeconds: Number(
                                                            e.target.value
                                                        ),
                                                    }));
                                                    clearError("healthCheckIntervalSeconds");
                                                }}
                                            />
                                            <Input
                                                label="探测超时 (秒)"
                                                type="number"
                                                min={1}
                                                placeholder="3"
                                                disabled={!value.enableHealthCheck}
                                                value={String(value.healthCheckTimeoutSeconds)}
                                                error={errors.healthCheckTimeoutSeconds}
                                                onChange={(e) => {
                                                    setValue((prev) => ({
                                                        ...prev,
                                                        healthCheckTimeoutSeconds: Number(
                                                            e.target.value
                                                        ),
                                                    }));
                                                    clearError("healthCheckTimeoutSeconds");
                                                }}
                                            />
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </TabsContent>

                        <TabsContent value="headers">
                            <div className={styles.tabContent}>
                                <div className={styles.sectionBox}>
                                    <div className={styles.sectionBoxTitle}>
                                        <span>自定义请求头 ({value.headers.length})</span>
                                        <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            onClick={addHeader}
                                        >
                                            <Icon icon={Add01Icon} size={14} />
                                            添加请求头
                                        </Button>
                                    </div>

                                    {value.headers.length === 0 ? (
                                        <p className={styles.fieldHint}>
                                            暂无自定义请求头，转发时将保留原始请求头。
                                        </p>
                                    ) : (
                                        value.headers.map((header, index) => (
                                            <div key={index} className={styles.headerPairRow}>
                                                <Input
                                                    label="Key"
                                                    placeholder="例如: X-Request-ID"
                                                    value={header.key}
                                                    onChange={(e) =>
                                                        updateHeader(index, {
                                                            key: e.target.value,
                                                        })
                                                    }
                                                />
                                                <Input
                                                    label="Value"
                                                    placeholder="例如: custom-value"
                                                    value={header.value}
                                                    onChange={(e) =>
                                                        updateHeader(index, {
                                                            value: e.target.value,
                                                        })
                                                    }
                                                />
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    iconOnly
                                                    aria-label={`移除请求头 ${index + 1}`}
                                                    onClick={() => removeHeader(index)}
                                                >
                                                    <Icon icon={Cancel01Icon} size={14} />
                                                </Button>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </TabsContent>

                        <TabsContent value="security">
                            <div className={styles.tabContent}>
                                {supportsUpstream ? (
                                    <PeerAccelerationEditor
                                        key={`peer-${sessionSeed}`}
                                        value={value.peerAcceleration}
                                        probeTarget={probeTarget}
                                        error={errors.peerAcceleration}
                                        onChange={(peerAcceleration) =>
                                            setValue((prev) => ({
                                                ...prev,
                                                peerAcceleration,
                                            }))
                                        }
                                        onClearError={() => clearError("peerAcceleration")}
                                    />
                                ) : null}

                                <LoginProtectionEditor
                                    key={`risk-${sessionSeed}`}
                                    value={value.riskProtection}
                                    error={errors.riskProtection}
                                    onChange={(riskProtection) =>
                                        setValue((prev) => ({ ...prev, riskProtection }))
                                    }
                                    onClearError={() => clearError("riskProtection")}
                                />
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
                                {mode === "create" ? "创建路由" : "保存更新"}
                            </Button>
                        </div>
                    </div>
                </form>
            </DrawerContent>
        </Drawer>
    );
}
