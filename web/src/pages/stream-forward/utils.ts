import { StreamLoadBalancing, StreamProtocol, type StreamForward } from "@/types";

export type StreamStatusFilter = "all" | "online" | "offline";
export type StreamProtocolFilter = "all" | "tcp" | "udp" | "both";

export function protocolLabel(protocol: StreamProtocol): string {
    switch (protocol) {
        case StreamProtocol.Udp:
            return "UDP";
        case StreamProtocol.Both:
            return "TCP+UDP";
        case StreamProtocol.Tcp:
        default:
            return "TCP";
    }
}

export function protocolColor(protocol: StreamProtocol): "sky" | "violet" | "teal" {
    switch (protocol) {
        case StreamProtocol.Udp:
            return "violet";
        case StreamProtocol.Both:
            return "teal";
        case StreamProtocol.Tcp:
        default:
            return "sky";
    }
}

export function lbLabel(lb: StreamLoadBalancing): string {
    switch (lb) {
        case StreamLoadBalancing.LeastConnections:
            return "最少连接";
        case StreamLoadBalancing.Random:
            return "随机";
        case StreamLoadBalancing.RoundRobin:
        default:
            return "轮询";
    }
}

export function createDefaultStreamForward(): StreamForward {
    return {
        id: null,
        name: "",
        description: "",
        enable: true,
        protocol: StreamProtocol.Tcp,
        listenPort: 9000,
        listenAddress: "0.0.0.0",
        upStreams: [{ host: "", port: 0, weight: 1 }],
        loadBalancing: StreamLoadBalancing.RoundRobin,
        connectTimeoutMs: 5000,
        idleTimeoutSeconds: 300,
        maxTcpConnections: 4096,
        maxUdpSessions: 4096,
        enableBlacklist: true,
        enableWhitelist: false,
        onLine: false,
        activeConnections: 0,
        udpSessions: 0,
    };
}
