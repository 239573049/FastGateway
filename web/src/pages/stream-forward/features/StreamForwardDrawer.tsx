import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { Textarea } from "@/components/arc/textarea/textarea";
import { createStreamForward, updateStreamForward } from "@/services/StreamForwardService";
import pageStyles from "@/styles/page.module.css";
import {
    StreamLoadBalancing,
    StreamProtocol,
    type StreamForward,
} from "@/types";
import { message } from "@/utils/toast";
import { createDefaultStreamForward } from "../utils";
import styles from "../stream-forward.module.css";

type DrawerTab = "basic" | "upstream" | "security";

interface UpstreamDraft {
    key: string;
    host: string;
    port: string;
    weight: string;
}

interface UpstreamFieldError {
    host?: string;
    port?: string;
    weight?: string;
}

interface FormErrors {
    name?: string;
    listenAddress?: string;
    listenPort?: string;
    upStreams?: Record<string, UpstreamFieldError>;
    connectTimeoutMs?: string;
    idleTimeoutSeconds?: string;
    maxTcpConnections?: string;
    maxUdpSessions?: string;
    summary?: string;
}

interface StreamForwardDrawerProps {
    open: boolean;
    streamForward?: StreamForward | null;
    onClose: () => void;
    onSaved: () => void;
}

const PROTOCOL_OPTIONS = [
    { value: String(StreamProtocol.Tcp), label: "TCP" },
    { value: String(StreamProtocol.Udp), label: "UDP" },
    { value: String(StreamProtocol.Both), label: "TCP+UDP" },
];

const LB_OPTIONS = [
    { value: String(StreamLoadBalancing.RoundRobin), label: "轮询" },
    { value: String(StreamLoadBalancing.LeastConnections), label: "最少连接" },
    { value: String(StreamLoadBalancing.Random), label: "随机" },
];

function parsePositiveInt(raw: string): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isInteger(num) || num <= 0) return null;
    return num;
}

function parsePort(raw: string): number | null {
    const num = parsePositiveInt(raw);
    if (num === null || num > 65535) return null;
    return num;
}

export default function StreamForwardDrawer({
    open,
    streamForward,
    onClose,
    onSaved,
}: StreamForwardDrawerProps) {
    const isEdit = Boolean(streamForward?.id);
    const keySeq = useRef(0);
    const nextKey = () => {
        keySeq.current += 1;
        return `upstream-${keySeq.current}`;
    };

    const [tab, setTab] = useState<DrawerTab>("basic");
    const [submitting, setSubmitting] = useState(false);
    const [errors, setErrors] = useState<FormErrors>({});

    const [name, setName] = useState("");
    const [protocol, setProtocol] = useState<StreamProtocol>(StreamProtocol.Tcp);
    const [listenAddress, setListenAddress] = useState("0.0.0.0");
    const [listenPort, setListenPort] = useState("9000");
    const [description, setDescription] = useState("");

    const [loadBalancing, setLoadBalancing] = useState<StreamLoadBalancing>(
        StreamLoadBalancing.RoundRobin
    );
    const [upStreams, setUpStreams] = useState<UpstreamDraft[]>([]);

    const [connectTimeoutMs, setConnectTimeoutMs] = useState("5000");
    const [idleTimeoutSeconds, setIdleTimeoutSeconds] = useState("300");
    const [maxTcpConnections, setMaxTcpConnections] = useState("4096");
    const [maxUdpSessions, setMaxUdpSessions] = useState("4096");
    const [enable, setEnable] = useState(true);
    const [enableBlacklist, setEnableBlacklist] = useState(true);
    const [enableWhitelist, setEnableWhitelist] = useState(false);

    useEffect(() => {
        if (!open) return;
        const source = streamForward ?? createDefaultStreamForward();
        setTab("basic");
        setSubmitting(false);
        setErrors({});

        setName(source.name ?? "");
        setProtocol(source.protocol ?? StreamProtocol.Tcp);
        setListenAddress(source.listenAddress || "0.0.0.0");
        setListenPort(source.listenPort ? String(source.listenPort) : "9000");
        setDescription(source.description ?? "");

        setLoadBalancing(source.loadBalancing ?? StreamLoadBalancing.RoundRobin);
        const rows =
            source.upStreams && source.upStreams.length > 0
                ? source.upStreams.map((u) => ({
                      key: nextKey(),
                      host: u.host ?? "",
                      port: u.port ? String(u.port) : "",
                      weight: u.weight ? String(u.weight) : "1",
                  }))
                : [{ key: nextKey(), host: "", port: "", weight: "1" }];
        setUpStreams(rows);

        setConnectTimeoutMs(String(source.connectTimeoutMs ?? 5000));
        setIdleTimeoutSeconds(String(source.idleTimeoutSeconds ?? 300));
        setMaxTcpConnections(String(source.maxTcpConnections ?? 4096));
        setMaxUdpSessions(String(source.maxUdpSessions ?? 4096));
        setEnable(source.enable ?? true);
        setEnableBlacklist(source.enableBlacklist ?? true);
        setEnableWhitelist(source.enableWhitelist ?? false);
    }, [open, streamForward]);

    const updateUpstream = (key: string, patch: Partial<Omit<UpstreamDraft, "key">>) => {
        setUpStreams((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
        setErrors((prev) => {
            if (!prev.upStreams?.[key]) return prev;
            const nextRows = { ...prev.upStreams };
            delete nextRows[key];
            return { ...prev, upStreams: nextRows, summary: undefined };
        });
    };

    const addUpstream = () => {
        setUpStreams((prev) => [...prev, { key: nextKey(), host: "", port: "", weight: "1" }]);
    };

    const removeUpstream = (key: string) => {
        setUpStreams((prev) => (prev.length <= 1 ? prev : prev.filter((row) => row.key !== key)));
        setErrors((prev) => {
            if (!prev.upStreams?.[key]) return prev;
            const nextRows = { ...prev.upStreams };
            delete nextRows[key];
            return { ...prev, upStreams: nextRows };
        });
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (submitting) return;

        const nextErrors: FormErrors = {};
        let firstErrorTab: DrawerTab | null = null;

        const trimmedName = name.trim();
        if (!trimmedName) {
            nextErrors.name = "规则名称不能为空。";
            firstErrorTab = firstErrorTab ?? "basic";
        }

        const trimmedListenAddr = listenAddress.trim();
        if (!trimmedListenAddr) {
            nextErrors.listenAddress = "监听地址不能为空（如 0.0.0.0）。";
            firstErrorTab = firstErrorTab ?? "basic";
        }

        const parsedListenPort = parsePort(listenPort);
        if (parsedListenPort === null) {
            nextErrors.listenPort = "监听端口必须为 1-65535 之间的整数。";
            firstErrorTab = firstErrorTab ?? "basic";
        }

        const upstreamErrors: Record<string, UpstreamFieldError> = {};
        const parsedUpstreams: { host: string; port: number; weight: number }[] = [];

        for (const row of upStreams) {
            const rowErr: UpstreamFieldError = {};
            const host = row.host.trim();
            const port = parsePort(row.port);
            const weight = parsePositiveInt(row.weight);

            if (!host) rowErr.host = "请输入主机地址";
            if (port === null) rowErr.port = "端口 1-65535";
            if (weight === null) rowErr.weight = "权重需 >= 1";

            if (rowErr.host || rowErr.port || rowErr.weight) {
                upstreamErrors[row.key] = rowErr;
                firstErrorTab = firstErrorTab ?? "upstream";
            } else if (port !== null && weight !== null) {
                parsedUpstreams.push({ host, port, weight });
            }
        }

        if (Object.keys(upstreamErrors).length > 0) {
            nextErrors.upStreams = upstreamErrors;
        }

        const parsedConnectTimeout = parsePositiveInt(connectTimeoutMs);
        if (parsedConnectTimeout === null) {
            nextErrors.connectTimeoutMs = "连接超时必须为大于 0 的整数（ms）。";
            firstErrorTab = firstErrorTab ?? "security";
        }

        const parsedIdleTimeout = parsePositiveInt(idleTimeoutSeconds);
        if (parsedIdleTimeout === null) {
            nextErrors.idleTimeoutSeconds = "空闲超时必须为大于 0 的整数（秒）。";
            firstErrorTab = firstErrorTab ?? "security";
        }

        const parsedMaxTcp = parsePositiveInt(maxTcpConnections);
        if (parsedMaxTcp === null) {
            nextErrors.maxTcpConnections = "最大 TCP 连接数必须为大于 0 的整数。";
            firstErrorTab = firstErrorTab ?? "security";
        }

        const parsedMaxUdp = parsePositiveInt(maxUdpSessions);
        if (parsedMaxUdp === null) {
            nextErrors.maxUdpSessions = "最大 UDP 会话数必须为大于 0 的整数。";
            firstErrorTab = firstErrorTab ?? "security";
        }

        if (firstErrorTab) {
            nextErrors.summary = "请修正表单中的校验错误后再保存。";
            setErrors(nextErrors);
            setTab(firstErrorTab);
            return;
        }

        const base = streamForward ?? createDefaultStreamForward();
        const payload: StreamForward = {
            ...base,
            name: trimmedName,
            description: description.trim(),
            protocol,
            listenAddress: trimmedListenAddr,
            listenPort: parsedListenPort!,
            loadBalancing,
            upStreams: parsedUpstreams,
            connectTimeoutMs: parsedConnectTimeout!,
            idleTimeoutSeconds: parsedIdleTimeout!,
            maxTcpConnections: parsedMaxTcp!,
            maxUdpSessions: parsedMaxUdp!,
            enable,
            enableBlacklist,
            enableWhitelist,
        };

        setErrors({});
        setSubmitting(true);
        try {
            const res =
                isEdit && streamForward?.id
                    ? await updateStreamForward(streamForward.id, payload)
                    : await createStreamForward(payload);
            if (res && res.success === false) {
                setErrors({ summary: res.message || (isEdit ? "更新失败" : "创建失败") });
                return;
            }
            message.success(isEdit ? "端口转发规则已更新" : "已创建端口转发规则");
            onSaved();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : isEdit ? "更新失败" : "创建失败";
            setErrors({ summary: msg });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Drawer open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
            <DrawerContent
                side="right"
                title={isEdit ? "编辑端口转发" : "新增端口转发"}
                description="配置 TCP/UDP 四层监听地址、上游节点负载均衡与安全限额。"
                className={styles.drawerWide}
            >
                <form className={styles.drawerForm} onSubmit={handleSubmit} noValidate>
                    {errors.summary ? (
                        <Alert tone="danger" title="保存前请检查以下内容">
                            {errors.summary}
                        </Alert>
                    ) : null}

                    <Tabs value={tab} onValueChange={(next) => setTab(next as DrawerTab)}>
                        <TabsList>
                            <TabsTrigger value="basic">基础配置</TabsTrigger>
                            <TabsTrigger value="upstream">上游节点</TabsTrigger>
                            <TabsTrigger value="security">限额与安全</TabsTrigger>
                        </TabsList>

                        <TabsContent value="basic">
                            <div className={styles.tabPanel}>
                                <Input
                                    label="规则名称"
                                    placeholder="例如：内网 SSH 转发"
                                    value={name}
                                    onChange={(e) => {
                                        setName(e.target.value);
                                        if (errors.name) {
                                            setErrors((prev) => ({
                                                ...prev,
                                                name: undefined,
                                                summary: undefined,
                                            }));
                                        }
                                    }}
                                    error={errors.name}
                                    required
                                />

                                <div className={styles.fieldGroup}>
                                    <span className={styles.fieldLabel}>转发协议</span>
                                    <SegmentedControl
                                        label="转发协议"
                                        options={PROTOCOL_OPTIONS}
                                        value={String(protocol)}
                                        onValueChange={(next) =>
                                            setProtocol(Number(next) as StreamProtocol)
                                        }
                                        fullWidth
                                    />
                                </div>

                                <div className={pageStyles.formRow2}>
                                    <Input
                                        label="监听地址"
                                        placeholder="0.0.0.0"
                                        value={listenAddress}
                                        onChange={(e) => {
                                            setListenAddress(e.target.value);
                                            if (errors.listenAddress) {
                                                setErrors((prev) => ({
                                                    ...prev,
                                                    listenAddress: undefined,
                                                    summary: undefined,
                                                }));
                                            }
                                        }}
                                        error={errors.listenAddress}
                                        required
                                    />
                                    <Input
                                        label="监听端口"
                                        type="number"
                                        min={1}
                                        max={65535}
                                        placeholder="9000"
                                        value={listenPort}
                                        onChange={(e) => {
                                            setListenPort(e.target.value);
                                            if (errors.listenPort) {
                                                setErrors((prev) => ({
                                                    ...prev,
                                                    listenPort: undefined,
                                                    summary: undefined,
                                                }));
                                            }
                                        }}
                                        error={errors.listenPort}
                                        required
                                    />
                                </div>

                                <Textarea
                                    label="备注描述"
                                    placeholder="可选，例如：将 9000 端口转发到数据库集群"
                                    value={description}
                                    onChange={(e) => setDescription(e.target.value)}
                                    rows={3}
                                />
                            </div>
                        </TabsContent>

                        <TabsContent value="upstream">
                            <div className={styles.tabPanel}>
                                <div className={styles.fieldGroup}>
                                    <span className={styles.fieldLabel}>负载均衡策略</span>
                                    <SegmentedControl
                                        label="负载均衡策略"
                                        options={LB_OPTIONS}
                                        value={String(loadBalancing)}
                                        onValueChange={(next) =>
                                            setLoadBalancing(Number(next) as StreamLoadBalancing)
                                        }
                                        fullWidth
                                    />
                                </div>

                                <div className={styles.upstreamHeader}>
                                    <span className={styles.fieldLabel}>
                                        上游节点（至少 1 个）
                                    </span>
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        onClick={addUpstream}
                                    >
                                        <Plus size={14} className={styles.iconInline} />
                                        添加节点
                                    </Button>
                                </div>

                                <div className={styles.upstreamList}>
                                    {upStreams.map((row, index) => {
                                        const rowErr = errors.upStreams?.[row.key];
                                        const hasRowErr = Boolean(
                                            rowErr?.host || rowErr?.port || rowErr?.weight
                                        );
                                        return (
                                            <div key={row.key} className={styles.upstreamCard}>
                                                <div className={styles.upstreamGrid}>
                                                    <Input
                                                        label={`节点 ${index + 1} 地址`}
                                                        placeholder="127.0.0.1 或内网域名"
                                                        value={row.host}
                                                        onChange={(e) =>
                                                            updateUpstream(row.key, {
                                                                host: e.target.value,
                                                            })
                                                        }
                                                    />
                                                    <Input
                                                        label="端口"
                                                        type="number"
                                                        min={1}
                                                        max={65535}
                                                        placeholder="8080"
                                                        value={row.port}
                                                        onChange={(e) =>
                                                            updateUpstream(row.key, {
                                                                port: e.target.value,
                                                            })
                                                        }
                                                    />
                                                    <Input
                                                        label="权重"
                                                        type="number"
                                                        min={1}
                                                        placeholder="1"
                                                        value={row.weight}
                                                        onChange={(e) =>
                                                            updateUpstream(row.key, {
                                                                weight: e.target.value,
                                                            })
                                                        }
                                                    />
                                                    <div className={styles.removeBtnWrap}>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            iconOnly
                                                            aria-label={`移除节点 ${index + 1}`}
                                                            disabled={upStreams.length <= 1}
                                                            onClick={() => removeUpstream(row.key)}
                                                        >
                                                            <Trash2 size={15} />
                                                        </Button>
                                                    </div>
                                                </div>
                                                {hasRowErr ? (
                                                    <p className={styles.fieldError}>
                                                        {[rowErr?.host, rowErr?.port, rowErr?.weight]
                                                            .filter(Boolean)
                                                            .join(" · ")}
                                                    </p>
                                                ) : null}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </TabsContent>

                        <TabsContent value="security">
                            <div className={styles.tabPanel}>
                                <div className={pageStyles.formRow2}>
                                    <Input
                                        label="连接超时 (ms)"
                                        type="number"
                                        min={1}
                                        value={connectTimeoutMs}
                                        onChange={(e) => {
                                            setConnectTimeoutMs(e.target.value);
                                            if (errors.connectTimeoutMs) {
                                                setErrors((prev) => ({
                                                    ...prev,
                                                    connectTimeoutMs: undefined,
                                                    summary: undefined,
                                                }));
                                            }
                                        }}
                                        error={errors.connectTimeoutMs}
                                    />
                                    <Input
                                        label="空闲超时 (秒)"
                                        type="number"
                                        min={1}
                                        value={idleTimeoutSeconds}
                                        onChange={(e) => {
                                            setIdleTimeoutSeconds(e.target.value);
                                            if (errors.idleTimeoutSeconds) {
                                                setErrors((prev) => ({
                                                    ...prev,
                                                    idleTimeoutSeconds: undefined,
                                                    summary: undefined,
                                                }));
                                            }
                                        }}
                                        error={errors.idleTimeoutSeconds}
                                    />
                                    <Input
                                        label="最大 TCP 连接数"
                                        type="number"
                                        min={1}
                                        value={maxTcpConnections}
                                        onChange={(e) => {
                                            setMaxTcpConnections(e.target.value);
                                            if (errors.maxTcpConnections) {
                                                setErrors((prev) => ({
                                                    ...prev,
                                                    maxTcpConnections: undefined,
                                                    summary: undefined,
                                                }));
                                            }
                                        }}
                                        error={errors.maxTcpConnections}
                                    />
                                    <Input
                                        label="最大 UDP 会话数"
                                        type="number"
                                        min={1}
                                        value={maxUdpSessions}
                                        onChange={(e) => {
                                            setMaxUdpSessions(e.target.value);
                                            if (errors.maxUdpSessions) {
                                                setErrors((prev) => ({
                                                    ...prev,
                                                    maxUdpSessions: undefined,
                                                    summary: undefined,
                                                }));
                                            }
                                        }}
                                        error={errors.maxUdpSessions}
                                    />
                                </div>

                                <div className={styles.switchList}>
                                    <div className={styles.switchCard}>
                                        <div className={styles.switchMeta}>
                                            <span className={styles.switchTitle}>启用规则</span>
                                            <p className={styles.switchHint}>
                                                随网关启动自动监听该转发端口。
                                            </p>
                                        </div>
                                        <Switch
                                            checked={enable}
                                            onCheckedChange={setEnable}
                                            aria-label="启用规则"
                                        />
                                    </div>
                                    <div className={styles.switchCard}>
                                        <div className={styles.switchMeta}>
                                            <span className={styles.switchTitle}>启用黑名单</span>
                                            <p className={styles.switchHint}>
                                                按全局黑名单拦截恶意来源 IP。
                                            </p>
                                        </div>
                                        <Switch
                                            checked={enableBlacklist}
                                            onCheckedChange={setEnableBlacklist}
                                            aria-label="启用黑名单"
                                        />
                                    </div>
                                    <div className={styles.switchCard}>
                                        <div className={styles.switchMeta}>
                                            <span className={styles.switchTitle}>启用白名单</span>
                                            <p className={styles.switchHint}>
                                                白名单优先，启用后仅放行白名单内的来源 IP。
                                            </p>
                                        </div>
                                        <Switch
                                            checked={enableWhitelist}
                                            onCheckedChange={setEnableWhitelist}
                                            aria-label="启用白名单"
                                        />
                                    </div>
                                </div>
                            </div>
                        </TabsContent>
                    </Tabs>

                    <div className={styles.stickyFooter}>
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={onClose}
                            disabled={submitting}
                        >
                            取消
                        </Button>
                        <Button type="submit" variant="primary" loading={submitting}>
                            {isEdit ? "保存修改" : "创建规则"}
                        </Button>
                    </div>
                </form>
            </DrawerContent>
        </Drawer>
    );
}
