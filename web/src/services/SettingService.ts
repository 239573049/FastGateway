import { del, get, postJson, putJson } from '@/utils/fetch';

const baseUrl = '/api/v1/setting';

export interface SettingResponse<T> {
  data: T;
  success: boolean;
  message?: string;
}

/** 日志保留天数设置键（与后端 LogRetention.SettingKey 一致） */
export const LOG_RETENTION_KEY = 'log_retention_days';

/** 日志保留天数可选值 */
export const LOG_RETENTION_OPTIONS = [
  { value: '1', label: '1 天' },
  { value: '7', label: '7 天（默认）' },
  { value: '15', label: '15 天' },
  { value: '30', label: '30 天' },
];

/** 管理后台客户端 IP 来源设置键（与后端 AdminLoginGuard.ClientIpSourceSettingKey 一致） */
export const ADMIN_CLIENT_IP_SOURCE_KEY = 'admin_client_ip_source';

/** 取值与后端 ClientIpSource 枚举名称一致 */
export const ADMIN_CLIENT_IP_SOURCE_OPTIONS = [
  { value: 'Default', label: '连接地址（默认）' },
  { value: 'XForwardedFor', label: 'X-Forwarded-For' },
  { value: 'XRealIp', label: 'X-Real-IP' },
  { value: 'CfConnectingIp', label: 'CF-Connecting-IP' },
];

/**
 * 获取单个设置值
 */
export const getSetting = (key: string): Promise<SettingResponse<string | null>> => {
  return get(`${baseUrl}/${encodeURIComponent(key)}`);
};

/**
 * 保存单个设置值
 */
export const setSetting = (key: string, value: string): Promise<SettingResponse<unknown>> => {
  return postJson(`${baseUrl}/${encodeURIComponent(key)}`, { key, value });
};

export interface OriginSettings {
  origins: string[];
  isOverride: boolean;
}

export const getOriginSettings = (): Promise<SettingResponse<OriginSettings>> =>
  get(`${baseUrl}/cors-origins`);

export const setOriginSettings = (origins: string[]): Promise<SettingResponse<OriginSettings>> =>
  putJson(`${baseUrl}/cors-origins`, { origins });

export const resetOriginSettings = (): Promise<SettingResponse<OriginSettings>> =>
  del(`${baseUrl}/cors-origins`);

export interface PeerEndpointMetrics {
  endpoint: string;
  activeTransport: string;
  http3RttMs?: number | null;
  http2RttMs?: number | null;
  totalRequests: number;
  http3Requests: number;
  http2Requests: number;
  fallbacks: number;
  compressedRequestBytesIn: number;
  compressedRequestBytesOut: number;
  compressedResponseBytesIn: number;
  compressedResponseBytesOut: number;
  lastProbeUtcMs: number;
  healthy: boolean;
}

export interface PeerAccelerationSettings {
  secretConfigured: boolean;
  secret: string;
  secretHint: string;
  http3Supported: boolean;
  endpoints: PeerEndpointMetrics[];
}

export interface PeerProbeResult {
  success: boolean;
  message?: string | null;
  authVerified: boolean;
  peerVersion?: string | null;
  recommendedTransport: string;
  http3Supported: boolean;
  http3Available: boolean;
  http3RttMs?: number | null;
  http3Error?: string | null;
  http2Available: boolean;
  http2RttMs?: number | null;
  http2Error?: string | null;
}

export const getPeerAccelerationSettings = (): Promise<SettingResponse<PeerAccelerationSettings>> =>
  get(`${baseUrl}/peer-acceleration`);

export const updatePeerAccelerationSettings = (payload: {
  secret?: string;
  regenerate?: boolean;
}): Promise<SettingResponse<PeerAccelerationSettings>> =>
  putJson(`${baseUrl}/peer-acceleration`, payload);

export const probePeerAcceleration = (payload: {
  target: string;
  secret?: string | null;
}): Promise<SettingResponse<PeerProbeResult>> =>
  postJson(`${baseUrl}/peer-acceleration/probe`, payload);

export const getPeerAccelerationMetrics = (): Promise<SettingResponse<PeerEndpointMetrics[]>> =>
  get(`${baseUrl}/peer-acceleration/metrics`);
