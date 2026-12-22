/**
 * Resolves CSS custom properties and color-mix()/oklch() expressions into rgb()/rgba()
 * strings so ECharts (zrender) and WebGL canvas textures render exact Arc theme colors.
 */
let probeCanvas: HTMLCanvasElement | null = null;

function resolveCssColor(cssExpr: string, fallbackVar: string): string {
  if (typeof document === "undefined") return fallbackVar;
  const probe = document.createElement("span");
  probe.style.color = cssExpr;
  probe.style.display = "none";
  document.documentElement.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();

  if (!computed) return fallbackVar;
  if (computed.startsWith("rgb")) return computed;

  if (!probeCanvas) {
    probeCanvas = document.createElement("canvas");
    probeCanvas.width = 1;
    probeCanvas.height = 1;
  }
  const ctx = probeCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return computed;

  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  if (a >= 255) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

export interface EChartThemeColors {
  foreground: string;
  textSecondary: string;
  textMuted: string;
  surface: string;
  surfaceRaised: string;
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentStrong: string;
  danger: string;
  warning: string;
  success: string;
  mapBase: string;
  mapOcean: string;
  mapBorder: string;
  mapEmphasis: string;
  globeEnvInner: string;
  globeEnvOuter: string;
  globeAtmosphere: string;
  starColor: string;
  sequentialTraffic: string[];
  sequentialBlocked: string[];
}

export function readEChartTheme(isDark: boolean, _accent?: string): EChartThemeColors {
  void _accent;
  const foreground = resolveCssColor("var(--foreground)", "currentColor");
  const textSecondary = resolveCssColor("var(--text-secondary)", "currentColor");
  const textMuted = resolveCssColor("var(--text-muted)", "currentColor");
  const surface = resolveCssColor("var(--surface)", "transparent");
  const surfaceRaised = resolveCssColor("var(--surface-raised)", "transparent");
  const surfaceMuted = resolveCssColor("var(--surface-muted)", "transparent");
  const border = resolveCssColor("var(--border)", "transparent");
  const borderStrong = resolveCssColor("var(--border-strong)", "transparent");
  const accent = resolveCssColor("var(--accent)", "currentColor");
  const accentStrong = resolveCssColor("var(--accent-strong)", "currentColor");
  const danger = resolveCssColor("var(--danger)", "currentColor");
  const warning = resolveCssColor("var(--warning)", "currentColor");
  const success = resolveCssColor("var(--success)", "currentColor");

  const mapBase = resolveCssColor(
    isDark
      ? "color-mix(in oklab, var(--foreground) 12%, var(--surface))"
      : "color-mix(in oklab, var(--foreground) 6%, var(--surface))",
    surfaceMuted
  );
  const mapOcean = resolveCssColor(
    isDark
      ? "color-mix(in oklab, var(--accent) 14%, var(--background))"
      : "color-mix(in oklab, var(--accent) 10%, var(--surface))",
    surfaceMuted
  );
  const mapBorder = resolveCssColor(
    isDark
      ? "color-mix(in oklab, var(--foreground) 22%, var(--surface))"
      : "color-mix(in oklab, var(--foreground) 18%, var(--surface))",
    borderStrong
  );
  const mapEmphasis = warning;

  const globeEnvInner = resolveCssColor(
    isDark
      ? "color-mix(in oklab, var(--accent) 10%, var(--background))"
      : "color-mix(in oklab, var(--accent) 5%, var(--surface))",
    surface
  );
  const globeEnvOuter = resolveCssColor(
    isDark
      ? "color-mix(in oklab, var(--foreground) 4%, var(--background))"
      : "color-mix(in oklab, var(--accent) 14%, var(--surface-muted))",
    surfaceMuted
  );
  const globeAtmosphere = resolveCssColor(
    isDark
      ? "color-mix(in oklab, var(--accent) 45%, var(--foreground))"
      : "color-mix(in oklab, var(--accent) 30%, var(--surface))",
    accent
  );
  const starColor = resolveCssColor(
    "color-mix(in oklab, var(--foreground) 85%, var(--surface))",
    foreground
  );

  const stops = [18, 34, 52, 70, 86, 100];
  const sequentialTraffic = stops.map((pct) =>
    resolveCssColor(
      `color-mix(in oklab, var(--accent) ${pct}%, var(--surface))`,
      accent
    )
  );
  const sequentialBlocked = stops.map((pct) =>
    resolveCssColor(
      `color-mix(in oklab, var(--danger) ${pct}%, var(--surface))`,
      danger
    )
  );

  return {
    foreground,
    textSecondary,
    textMuted,
    surface,
    surfaceRaised,
    surfaceMuted,
    border,
    borderStrong,
    accent,
    accentStrong,
    danger,
    warning,
    success,
    mapBase,
    mapOcean,
    mapBorder,
    mapEmphasis,
    globeEnvInner,
    globeEnvOuter,
    globeAtmosphere,
    starColor,
    sequentialTraffic,
    sequentialBlocked,
  };
}

/** Semantic CSS variable color for HTTP status code classes (used directly by Arc DonutChart/SVG). */
export function statusColorOf(statusCode: string): string {
  const first = statusCode.charAt(0);
  if (first === "2") return "var(--success)";
  if (first === "3") return "var(--info)";
  if (first === "4") return "var(--warning)";
  if (first === "5") return "var(--danger)";
  return "var(--text-muted)";
}

/** Series color palette using Arc CSS custom properties directly. */
export const ARC_SERIES_COLORS = [
  "var(--series-1)",
  "var(--series-2)",
  "var(--series-3)",
  "var(--series-4)",
  "var(--tone-teal)",
  "var(--tone-sky)",
  "var(--tone-violet)",
  "var(--tone-rose)",
];
