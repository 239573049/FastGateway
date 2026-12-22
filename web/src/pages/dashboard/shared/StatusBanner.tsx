import { Alert } from "@/components/arc/alert/alert";
import type { StatisticsOverview } from "../types";

export function StatusBanner({ overview }: { overview: StatisticsOverview | null }) {
  if (!overview) return null;

  return (
    <>
      {overview.available === false ? (
        <Alert tone="danger" title="统计服务不可用">
          {overview.unavailableReason?.trim()
            ? overview.unavailableReason
            : "统计数据库未能启动，仪表盘无法记录流量（网关转发不受影响）。请检查运行日志中的统计数据库初始化信息。"}
        </Alert>
      ) : null}
      {overview.droppedEntries > 0 ? (
        <Alert tone="warning" title="检测到统计写入丢弃">
          当前窗口有 {overview.droppedEntries.toLocaleString("zh-CN")} 条统计事件因队列背压被丢弃，展示数值可能略低于实际流量。
        </Alert>
      ) : null}
    </>
  );
}
