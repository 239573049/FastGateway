import { useEffect, useMemo, useState } from "react";
import { useTheme } from "@/components/theme-context";
import { useIsDark } from "../../hooks/useIsDark";
import { EChart } from "../../shared/EChart";
import { readEChartTheme } from "../../shared/chart-colors";
import type { GeoItem } from "../../types";
import { ensureChinaMap, normalizeProvince } from "./map-utils";
import styles from "./GeoCard.module.css";

export function ChinaMap({ items, mode }: { items: GeoItem[]; mode: "all" | "blocked" }) {
  const isDark = useIsDark();
  const { accent } = useTheme();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    ensureChinaMap()
      .then(() => {
        if (live) setReady(true);
      })
      .catch((err) => {
        console.error("Failed to load china map", err);
        if (live) setError("中国地图加载失败，请刷新重试");
      });
    return () => {
      live = false;
    };
  }, []);

  const option = useMemo(() => {
    const theme = readEChartTheme(isDark, accent);
    const data = items.map((x) => ({
      name: normalizeProvince(x.name),
      value: mode === "blocked" ? x.blocked : x.count,
    }));
    const max = Math.max(...data.map((x) => x.value), 1);
    const ramp = mode === "blocked" ? theme.sequentialBlocked : theme.sequentialTraffic;

    return {
      backgroundColor: "transparent",
      tooltip: {
        triggerOn: "mousemove",
        backgroundColor: theme.surfaceRaised,
        borderColor: theme.border,
        textStyle: { color: theme.foreground, fontSize: 12 },
        formatter: (params: { name?: string; value?: number }) =>
          `${params.name ?? "-"}<br/>${mode === "blocked" ? "拦截" : "访问"}：${params.value || 0}`,
      },
      visualMap: {
        type: "continuous",
        min: 0,
        max,
        show: false,
        inRange: { color: ramp },
      },
      series: [
        {
          type: "map",
          name: mode === "blocked" ? "拦截" : "访问量",
          map: "china",
          roam: true,
          zoom: 1.2,
          label: { show: false, color: theme.textSecondary },
          itemStyle: {
            borderWidth: 0.5,
            borderColor: theme.mapBorder,
            areaColor: theme.mapBase,
          },
          emphasis: {
            label: { show: true, color: theme.foreground },
            itemStyle: { areaColor: theme.mapEmphasis },
          },
          select: { disabled: true },
          data,
        },
      ],
    } as Record<string, unknown>;
  }, [items, mode, isDark, accent]);

  if (error) {
    return (
      <div className={styles.mapError} role="alert">
        {error}
      </div>
    );
  }

  if (!ready) {
    return <div className={styles.mapSkeleton} aria-label="正在加载中国地图" />;
  }

  return <EChart option={option} themeKey={`${isDark ? "dark" : "light"}-${accent}`} />;
}
