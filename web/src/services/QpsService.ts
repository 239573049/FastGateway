import { get } from "@/utils/fetch";

export interface QpsHistoryItem {
  time: string;
  qps: number;
}

export interface QpsRealtimeData {
  qps: number;
  qpsHistory?: QpsHistoryItem[];
  now?: string;
  requests?: {
    total: number;
    success: number;
    failed: number;
    successRate: number;
  };
  responseTime?: {
    avg: number;
    p95: number;
    p99: number;
    min: number;
    max: number;
  };
  system?: {
    cpu?: { usage: number; cores: number };
    memory?: {
      usage: number;
      total: number;
      used: number;
      available: number;
      workingSet: number;
      gc: number;
    };
    disk?: { readBytesPerSec: number; writeBytesPerSec: number };
  };
  service?: {
    isOnline: boolean;
    uptime?: {
      days: number;
      hours: number;
      minutes: number;
      seconds: number;
      totalSeconds: number;
    };
    lastUpdate?: string;
  };
}

export const getQpsData = (signal?: AbortSignal): Promise<QpsRealtimeData> => {
  return get("/api/v1/qps", signal ? { signal } : undefined);
};
