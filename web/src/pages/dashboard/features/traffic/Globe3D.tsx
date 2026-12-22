import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts";
import { useTheme } from "@/components/theme-context";
import { useIsDark } from "../../hooks/useIsDark";
import { readEChartTheme, type EChartThemeColors } from "../../shared/chart-colors";
import type { GeoItem } from "../../types";
import { ensureWorldMap } from "./map-utils";
import { WorldMap2D } from "./WorldMap2D";
import styles from "./GeoCard.module.css";

let glLoaded = false;

async function loadGl(): Promise<boolean> {
  if (glLoaded) return true;
  const probe = document.createElement("canvas");
  const gl = (probe.getContext("webgl") ||
    probe.getContext("experimental-webgl")) as WebGLRenderingContext | null;
  if (!gl) return false;
  try {
    await import("echarts-gl");
    glLoaded = true;
    return true;
  } catch (error) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    console.warn("echarts-gl load failed, falling back to 2D world map", error);
    return false;
  }
}

function createStarfield(dark: boolean, theme: EChartThemeColors): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const gradient = ctx.createRadialGradient(1024, 512, 120, 1024, 512, 1024);
  gradient.addColorStop(0, theme.globeEnvInner);
  gradient.addColorStop(1, theme.globeEnvOuter);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (dark) {
    ctx.fillStyle = theme.starColor;
    for (let i = 0; i < 360; i++) {
      const x = Math.random() * canvas.width;
      const y = Math.random() * canvas.height;
      const r = Math.random() * 1.1 + 0.2;
      ctx.globalAlpha = Math.random() * 0.65 + 0.2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  return canvas;
}

function buildBaseOption(
  items: GeoItem[],
  mode: "all" | "blocked",
  nameMap: Record<string, string>,
  theme: EChartThemeColors
) {
  const data = items.map((x) => ({
    name: x.name,
    value: mode === "blocked" ? x.blocked : x.count,
  }));
  const max = Math.max(...data.map((x) => x.value), 1);
  const ramp = mode === "blocked" ? theme.sequentialBlocked : theme.sequentialTraffic;

  return {
    backgroundColor: theme.mapOcean,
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
        map: "world",
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        boundingCoords: [
          [-180, 90],
          [180, -90],
        ],
        itemStyle: {
          borderWidth: 0.45,
          borderColor: theme.mapBorder,
          areaColor: theme.mapBase,
        },
        nameMap,
        data,
      },
    ],
  };
}

/**
 * 3D globe backed by an offscreen 2D ECharts choropleth canvas texture.
 * Instance creation is decoupled from data polling so 60s updates repaint the
 * texture in place without resetting camera rotation or flickering.
 */
export function Globe3D({ items, mode }: { items: GeoItem[]; mode: "all" | "blocked" }) {
  const isDark = useIsDark();
  const { accent } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const baseChartRef = useRef<echarts.ECharts | null>(null);
  const globeChartRef = useRef<echarts.ECharts | null>(null);
  const nameMapRef = useRef<Record<string, string> | null>(null);
  const latestDataRef = useRef<{ items: GeoItem[]; mode: "all" | "blocked" }>({ items, mode });
  latestDataRef.current = { items, mode };

  const [fallback, setFallback] = useState(false);
  const [ready, setReady] = useState(false);

  // Initialize ECharts instances only when theme or accent changes.
  useEffect(() => {
    let live = true;
    let observer: ResizeObserver | null = null;
    setReady(false);

    (async () => {
      const ok = await loadGl();
      if (!live) return;
      if (!ok) {
        setFallback(true);
        return;
      }

      let baseChart: echarts.ECharts | null = null;
      let globeChart: echarts.ECharts | null = null;
      try {
        const nameMap = await ensureWorldMap();
        if (!live || !containerRef.current) return;
        nameMapRef.current = nameMap;

        const theme = readEChartTheme(isDark, accent);
        const textureCanvas = document.createElement("canvas");
        textureCanvas.width = 2048;
        textureCanvas.height = 1024;

        baseChart = echarts.init(textureCanvas);
        const { items: initialItems, mode: initialMode } = latestDataRef.current;
        baseChart.setOption(buildBaseOption(initialItems, initialMode, nameMap, theme));

        globeChart = echarts.init(containerRef.current);
        globeChart.setOption({
          backgroundColor: "transparent",
          globe: {
            baseTexture: baseChart,
            environment: createStarfield(isDark, theme),
            shading: "color",
            displacementScale: 0,
            atmosphere: {
              show: true,
              color: theme.globeAtmosphere,
              glowPower: 4,
              innerGlowPower: 1,
            },
            light: {
              ambient: { intensity: 1 },
              main: { intensity: 0.1 },
            },
            viewControl: {
              autoRotate: true,
              autoRotateSpeed: 6,
              autoRotateAfterStill: 3,
              distance: 185,
              minDistance: 120,
              maxDistance: 320,
            },
          },
          series: [],
        } as Record<string, unknown>);

        baseChartRef.current = baseChart;
        globeChartRef.current = globeChart;

        const chartForResize = globeChart;
        observer = new ResizeObserver(() => chartForResize.resize());
        observer.observe(containerRef.current);
        setReady(true);
      } catch (error) {
        globeChart?.dispose();
        baseChart?.dispose();
        globeChartRef.current = null;
        baseChartRef.current = null;
        console.warn("3D globe initialization failed, falling back to 2D world map", error);
        setFallback(true);
      }
    })();

    return () => {
      live = false;
      observer?.disconnect();
      globeChartRef.current?.dispose();
      baseChartRef.current?.dispose();
      globeChartRef.current = null;
      baseChartRef.current = null;
    };
  }, [isDark, accent]);

  // Repaint only the offscreen texture on data/mode changes without resetting rotation.
  useEffect(() => {
    if (!ready || !baseChartRef.current || !globeChartRef.current || !nameMapRef.current) {
      return;
    }
    const theme = readEChartTheme(isDark, accent);
    baseChartRef.current.setOption(
      buildBaseOption(items, mode, nameMapRef.current, theme),
      { notMerge: true }
    );
    globeChartRef.current.setOption(
      { globe: { baseTexture: baseChartRef.current } } as Record<string, unknown>,
      { notMerge: false }
    );
  }, [items, mode, isDark, accent, ready]);

  if (fallback) {
    return <WorldMap2D items={items} mode={mode} />;
  }

  return (
    <div className={styles.globeWrap}>
      <div ref={containerRef} className={styles.globeCanvas} />
      {!ready ? <div className={styles.globeOverlaySkeleton} aria-label="正在加载 3D 地球" /> : null}
    </div>
  );
}
