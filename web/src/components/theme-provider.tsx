import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ACCENT_OPTIONS,
  ThemeContext,
  type AccentName,
  type ResolvedTheme,
  type ThemePreference,
} from "./theme-context";

interface ThemeProviderProps {
  children: ReactNode;
  defaultTheme?: ThemePreference;
  defaultAccent?: AccentName;
  storageKey?: string;
  accentStorageKey?: string;
}

function resolveSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStoredTheme(storageKey: string, fallback: ThemePreference): ThemePreference {
  if (typeof window === "undefined") return fallback;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === "light" || stored === "dark" || stored === "system") {
      return stored;
    }
  } catch {
    // Ignore storage access errors
  }
  return fallback;
}

function readStoredAccent(storageKey: string, fallback: AccentName): AccentName {
  if (typeof window === "undefined") return fallback;
  try {
    const stored = localStorage.getItem(storageKey) as AccentName | null;
    if (stored && ACCENT_OPTIONS.some((o) => o.value === stored)) {
      return stored;
    }
  } catch {
    // Ignore storage access errors
  }
  return fallback;
}

export function ThemeProvider({
  children,
  defaultTheme = "system",
  defaultAccent = "blue",
  storageKey = "fastgateway-theme",
  accentStorageKey = "fastgateway-accent",
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<ThemePreference>(() =>
    readStoredTheme(storageKey, defaultTheme)
  );
  const [accent, setAccentState] = useState<AccentName>(() =>
    readStoredAccent(accentStorageKey, defaultAccent)
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => resolveSystemTheme());

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? "dark" : "light");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = theme === "system" ? systemTheme : theme;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.accent = accent;
    root.classList.toggle("dark", resolvedTheme === "dark");
  }, [resolvedTheme, accent]);

  const setTheme = useCallback(
    (next: ThemePreference) => {
      try {
        localStorage.setItem(storageKey, next);
      } catch {
        // Ignore storage errors
      }
      setThemeState(next);
    },
    [storageKey]
  );

  const setAccent = useCallback(
    (next: AccentName) => {
      try {
        localStorage.setItem(accentStorageKey, next);
      } catch {
        // Ignore storage errors
      }
      setAccentState(next);
    },
    [accentStorageKey]
  );

  const value = useMemo(
    () => ({ theme, resolvedTheme, accent, setTheme, setAccent }),
    [theme, resolvedTheme, accent, setTheme, setAccent]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
