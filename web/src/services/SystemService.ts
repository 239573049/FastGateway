import { get } from "@/utils/fetch";

const baseUrl = "/api/v1/system";

export interface ApiResponse<T> {
  data: T;
  success: boolean;
  message?: string;
}

export interface VersionInfo {
  version: string;
  framework: string;
  os: string;
}

export interface GatewayInfo extends VersionInfo {
  name?: string;
  informationalVersion?: string;
  fileVersion?: string;
  product?: string;
  description?: string;
  company?: string;
  yarpVersion?: string;
  osArchitecture?: string;
  processArchitecture?: string;
  machineName?: string;
  environmentName?: string;
  serverTime?: string;
  processId?: number;
  processStartTime?: string;
  uptimeSeconds?: number;
}

export interface SystemResourceInfo {
  activeHttpRequests?: number;
  activeControlConnections?: number;
  activeHttpTunnels?: number;
  activeWebSockets?: number;
  activeTcpConnections?: number;
  activeUdpSessions?: number;
  tcpRejected?: number;
  udpRejected?: number;
  failoverRequests?: number;
  failoverAttempts?: number;
  failoverRetries?: number;
  failoverExhausted?: number;
  checkedAtUtc?: string;
}

/** 获取系统版本信息 */
export const getVersion = (): Promise<ApiResponse<VersionInfo>> => {
  return get(`${baseUrl}/version`);
};

/** 获取网关版本与运行信息 */
export const getGatewayInfo = (): Promise<ApiResponse<GatewayInfo>> => {
  return get(`${baseUrl}/info`);
};

/** 获取实时连接与故障转移资源统计 */
export const getSystemResources = (
  signal?: AbortSignal
): Promise<ApiResponse<SystemResourceInfo>> => {
  return get(`${baseUrl}/resources`, signal ? { signal } : undefined);
};
