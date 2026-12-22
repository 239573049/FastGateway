import {
    PeerAccelerationConfig,
    PeerCompressionMode,
    PeerTransportMode,
} from "@/types";

export const DEFAULT_PEER_ACCELERATION: PeerAccelerationConfig = {
    enable: false,
    secret: null,
    transport: PeerTransportMode.Auto,
    compression: PeerCompressionMode.Auto,
    bypassPeerMiddlewares: true,
    warmConnections: 2,
    preserveOriginalHost: true,
};

export function normalizePeerAcceleration(
    config: PeerAccelerationConfig | null | undefined
): PeerAccelerationConfig | null {
    if (!config) return null;
    const secret = config.secret?.trim() || null;
    const warm = Number.isFinite(config.warmConnections)
        ? Math.min(16, Math.max(0, Math.trunc(config.warmConnections)))
        : 2;
    return {
        enable: Boolean(config.enable),
        secret,
        transport: config.transport ?? PeerTransportMode.Auto,
        compression: config.compression ?? PeerCompressionMode.Auto,
        bypassPeerMiddlewares: config.bypassPeerMiddlewares ?? true,
        warmConnections: warm,
        preserveOriginalHost: config.preserveOriginalHost ?? true,
    };
}

export function validatePeerAcceleration(
    config: PeerAccelerationConfig | null | undefined
): string | null {
    if (!config?.enable) return null;
    const secret = config.secret?.trim() ?? "";
    if (secret.length > 0 && secret.length < 16) {
        return "路由级节点加速共享密钥长度至少为 16 个字符（留空则使用全局密钥）";
    }
    if (secret.length > 256) {
        return "路由级节点加速共享密钥长度不能超过 256 个字符";
    }
    if (
        !Number.isFinite(config.warmConnections) ||
        config.warmConnections < 0 ||
        config.warmConnections > 16
    ) {
        return "预热连接数需在 0 到 16 之间";
    }
    return null;
}
