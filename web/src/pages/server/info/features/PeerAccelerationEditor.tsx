import { useEffect, useRef, useState } from "react";
import {
    Activity01Icon,
    CancelCircleIcon,
    CheckmarkCircle02Icon,
    FlashIcon,
} from "@hugeicons/core-free-icons";

import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Icon } from "@/components/arc/lib/icons";
import { NumberField } from "@/components/arc/number-field/number-field";
import { Select } from "@/components/arc/select/select";
import { Switch } from "@/components/arc/switch/switch";
import { probePeerAcceleration, type PeerProbeResult } from "@/services/SettingService";
import {
    PeerCompressionMode,
    PeerTransportMode,
    type PeerAccelerationConfig,
} from "@/types";
import { toast } from "@/utils/toast";

import { DEFAULT_PEER_ACCELERATION } from "./peerAcceleration";
import styles from "../info.module.css";

interface PeerAccelerationEditorProps {
    value?: PeerAccelerationConfig | null;
    probeTarget?: string | null;
    error?: string | null;
    onChange: (next: PeerAccelerationConfig) => void;
    onClearError?: () => void;
}

const TRANSPORT_OPTIONS = [
    {
        value: PeerTransportMode.Auto.toString(),
        label: "自动择优 (HTTP/3 QUIC 优先，劣化切保活 H2)",
    },
    {
        value: PeerTransportMode.Http3Only.toString(),
        label: "强制 HTTP/3 (QUIC)",
    },
    {
        value: PeerTransportMode.Http2KeepAlive.toString(),
        label: "强制保活多连接 HTTP/2 (禁 UDP 机房适用)",
    },
];

const COMPRESSION_OPTIONS = [
    {
        value: PeerCompressionMode.Auto.toString(),
        label: "智能压缩 (推荐: 跳过已压缩内容与 SSE)",
    },
    {
        value: PeerCompressionMode.BrotliFastest.toString(),
        label: "强制 Brotli Fastest 流式压缩",
    },
    {
        value: PeerCompressionMode.None.toString(),
        label: "关闭跨洋压缩",
    },
];

export default function PeerAccelerationEditor({
    value,
    probeTarget,
    error,
    onChange,
    onClearError,
}: PeerAccelerationEditorProps) {
    const current: PeerAccelerationConfig = {
        ...DEFAULT_PEER_ACCELERATION,
        ...(value ?? {}),
    };

    const [probing, setProbing] = useState(false);
    const [probeResult, setProbeResult] = useState<PeerProbeResult | null>(null);
    const probeSeqRef = useRef(0);

    useEffect(() => {
        probeSeqRef.current += 1;
        setProbing(false);
        setProbeResult(null);
    }, [probeTarget]);

    // Always preserve draft fields even when enable is toggled off; normalize on submit.
    const patch = (partial: Partial<PeerAccelerationConfig>) => {
        onChange({
            ...current,
            ...partial,
        });
        onClearError?.();
    };

    const handleProbe = async () => {
        const target = probeTarget?.trim();
        if (!target) {
            toast.error("请先填写对端 FastGateway 服务地址");
            return;
        }

        const seq = ++probeSeqRef.current;
        setProbing(true);
        setProbeResult(null);
        try {
            const res = await probePeerAcceleration({
                target,
                secret: current.secret?.trim() || null,
            });
            if (seq !== probeSeqRef.current) return;
            if (res?.success === false) {
                toast.error(res.message || "探测请求失败");
                return;
            }
            if (res?.data) {
                setProbeResult(res.data);
                if (res.data.success) {
                    toast.success(res.data.message || "加速链路探测成功");
                } else {
                    toast.error(res.data.message || "加速链路探测失败");
                }
            } else {
                toast.error(res?.message || "探测请求失败");
            }
        } catch {
            if (seq !== probeSeqRef.current) return;
            toast.error("探测加速链路失败，请检查对端地址与网络连通性");
        } finally {
            if (seq === probeSeqRef.current) {
                setProbing(false);
            }
        }
    };

    return (
        <div className={styles.sectionBox}>
            <h4 className={styles.sectionBoxTitle}>
                <span className={styles.sectionTitleInline}>
                    <Icon icon={FlashIcon} size={16} />
                    FastGateway 节点间加速 (FG-Link)
                </span>
            </h4>

            <div className={styles.switchCard}>
                <div className={styles.switchCopy}>
                    <span className={styles.switchTitle}>启用内置低延迟加速协议</span>
                    <p className={styles.switchDesc}>
                        跨区域自动启用 HTTP/3 (QUIC) 零队头阻塞、热连接池预热、双向流式 Brotli 压缩与对端冗余中间件旁路。关闭开关不会清空草稿。
                    </p>
                </div>
                <Switch
                    aria-label="启用 FG-Link 节点加速"
                    checked={current.enable}
                    onCheckedChange={(checked) => {
                        probeSeqRef.current += 1;
                        setProbing(false);
                        setProbeResult(null);
                        patch({ enable: checked });
                    }}
                />
            </div>

            {error ? (
                <Alert tone="danger" title="节点加速配置有误">
                    {error}
                </Alert>
            ) : null}

            {current.enable ? (
                <>
                    <div className={styles.fieldGrid}>
                        <Select
                            label="传输层策略"
                            value={current.transport.toString()}
                            options={TRANSPORT_OPTIONS}
                            onValueChange={(next) =>
                                patch({ transport: Number(next) as PeerTransportMode })
                            }
                        />
                        <Select
                            label="跨洋双向流压缩"
                            value={current.compression.toString()}
                            options={COMPRESSION_OPTIONS}
                            onValueChange={(next) =>
                                patch({ compression: Number(next) as PeerCompressionMode })
                            }
                        />
                    </div>

                    <div className={styles.fieldGrid}>
                        <NumberField
                            label="后台预热连接数"
                            description="范围 0 到 16，预先建连免除首包握手 RTT。"
                            min={0}
                            max={16}
                            step={1}
                            value={current.warmConnections}
                            onValueChange={(next) => patch({ warmConnections: next })}
                        />
                        <Input
                            label="独立共享密钥 (可选)"
                            type="password"
                            placeholder="留空则使用全局加速密钥"
                            description="需与对端 FastGateway 加速密钥一致 (至少 16 位)。"
                            value={current.secret ?? ""}
                            onChange={(e) => patch({ secret: e.target.value })}
                        />
                    </div>

                    <div className={styles.fieldGrid}>
                        <div className={styles.switchCard}>
                            <div className={styles.switchCopy}>
                                <span className={styles.switchTitle}>对端旁路冗余中间件</span>
                                <p className={styles.switchDesc}>
                                    验签后跳过对端重复黑白名单/限流/风控并还原真实 IP。
                                </p>
                            </div>
                            <Switch
                                aria-label="对端旁路冗余中间件"
                                checked={current.bypassPeerMiddlewares}
                                onCheckedChange={(checked) =>
                                    patch({ bypassPeerMiddlewares: checked })
                                }
                            />
                        </div>

                        <div className={styles.switchCard}>
                            <div className={styles.switchCopy}>
                                <span className={styles.switchTitle}>透传访客原始 Host</span>
                                <p className={styles.switchDesc}>
                                    确保对端 FastGateway 按原始域名正确命中路由。
                                </p>
                            </div>
                            <Switch
                                aria-label="透传访客原始 Host"
                                checked={current.preserveOriginalHost}
                                onCheckedChange={(checked) =>
                                    patch({ preserveOriginalHost: checked })
                                }
                            />
                        </div>
                    </div>

                    <div className={styles.probeBar}>
                        <span className={styles.metaLabel}>
                            探测目标:{" "}
                            <code className={styles.codePill}>
                                {probeTarget?.trim() || "请先填写上游服务地址"}
                            </code>
                        </span>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={probing}
                            disabled={!probeTarget?.trim()}
                            onClick={() => void handleProbe()}
                        >
                            <Icon icon={Activity01Icon} size={14} />
                            探测加速链路
                        </Button>
                    </div>

                    {probeResult ? (
                        <div className={styles.probeResultBox}>
                            <div className={styles.probeResultHead}>
                                <Icon
                                    icon={
                                        probeResult.success
                                            ? CheckmarkCircle02Icon
                                            : CancelCircleIcon
                                    }
                                    size={16}
                                />
                                <span>{probeResult.message}</span>
                                {probeResult.peerVersion ? (
                                    <Badge tone="neutral" variant="outline" size="sm">
                                        {probeResult.peerVersion}
                                    </Badge>
                                ) : null}
                            </div>
                            <div className={styles.probeMetrics}>
                                <div className={styles.probeMetricCell}>
                                    <span className={styles.probeMetricLabel}>
                                        HTTP/3 (QUIC)
                                    </span>
                                    <span className={styles.probeMetricValue}>
                                        {probeResult.http3Available
                                            ? `${probeResult.http3RttMs ?? "-"} ms`
                                            : probeResult.http3Error || "不可用"}
                                    </span>
                                </div>
                                <div className={styles.probeMetricCell}>
                                    <span className={styles.probeMetricLabel}>
                                        HTTP/2 (KeepAlive)
                                    </span>
                                    <span className={styles.probeMetricValue}>
                                        {probeResult.http2Available
                                            ? `${probeResult.http2RttMs ?? "-"} ms`
                                            : probeResult.http2Error || "不可用"}
                                    </span>
                                </div>
                            </div>
                        </div>
                    ) : null}
                </>
            ) : value && (value.secret || value.warmConnections !== 2) ? (
                <p className={styles.fieldHint}>
                    已暂存加速参数草稿，重新开启「启用内置低延迟加速协议」后可继续编辑。
                </p>
            ) : null}
        </div>
    );
}
