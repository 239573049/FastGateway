import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import styles from "./EChart.module.css";

interface EChartProps {
  option: echarts.EChartsOption;
  className?: string;
  onInit?: (chart: echarts.ECharts) => void;
  /** Recreate instance when theme or accent key changes. */
  themeKey?: string;
  /** Merge strategy when updating options; defaults to false to preserve roam/zoom state. */
  notMerge?: boolean;
}

export function EChart({
  option,
  className,
  onInit,
  themeKey,
  notMerge = false,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const onInitRef = useRef(onInit);
  onInitRef.current = onInit;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el);
    chartRef.current = chart;
    onInitRef.current?.(chart);

    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [themeKey]);

  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.setOption(option, { notMerge });
  }, [option, themeKey, notMerge]);

  const cls = [styles.root, className].filter(Boolean).join(" ");
  return <div ref={containerRef} className={cls} />;
}
