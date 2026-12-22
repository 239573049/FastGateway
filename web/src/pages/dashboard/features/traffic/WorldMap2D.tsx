import { useEffect, useMemo, useState } from "react";
import { useTheme } from "@/components/theme-context";
import { useIsDark } from "../../hooks/useIsDark";
import { EChart } from "../../shared/EChart";
import { readEChartTheme } from "../../shared/chart-colors";
import type { GeoItem } from "../../types";
import { ensureWorldMap } from "./map-utils";
import styles from "./GeoCard.module.css";

export function WorldMap2D({ items, mode }: { items: GeoItem[]; mode: "all" | "blocked" }) {
  const isDark = useIsDark();
  const { accent } = useTheme();
  const [nameMap, setNameMap] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    ensureWorldMap()
      .then((map) => {
        if (live) setNameMap(map);
      })
      .catch((err) => {
        console.error("Failed to load world map", err);
        if (live) setError("世界地图加载失败，请刷新重试");
      });
    return () => {
      live = false;
    };
  }, []);

  const option = useMemo(() => {
    if (!nameMap) return {};
    const theme = readEChartTheme(isDark, accent);
    const data = items.map((x) => ({
      name: x.name,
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
          map: "world",
          roam: true,
          zoom: 1.35,
          top: 24,
          label: { show: false },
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
          nameMap,
          data,
        },
      ],
    } as Record<string, unknown>;
  }, [items, mode, isDark, accent, nameMap]);

  if (error) {
    return (
      <div className={styles.mapError} role="alert">
        {error}
      </div>
    );
  }

  if (!nameMap) {
    return <div className={styles.mapSkeleton} aria-label="正在加载世界地图" />;
  }

  return <EChart option={option} themeKey={`${isDark ? "dark" : "light"}-${accent}`} />;
}
