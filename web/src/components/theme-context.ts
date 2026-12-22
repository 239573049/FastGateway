import { createContext, useContext } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export type AccentName =
  | "blue"
  | "neutral"
  | "violet"
  | "green"
  | "amber"
  | "orange"
  | "coral"
  | "rose";

export const ACCENT_OPTIONS: { value: AccentName; label: string }[] = [
  { value: "blue", label: "海蓝" },
  { value: "neutral", label: "中性灰" },
  { value: "violet", label: "紫罗兰" },
  { value: "green", label: "翡翠绿" },
  { value: "amber", label: "琥珀黄" },
  { value: "orange", label: "暖橙" },
  { value: "coral", label: "珊瑚红" },
  { value: "rose", label: "玫瑰粉" },
];

export interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  accent: AccentName;
  setTheme: (theme: ThemePreference) => void;
  setAccent: (accent: AccentName) => void;
}

export const ThemeContext = createContext<ThemeContextValue>({
  theme: "system",
  resolvedTheme: "light",
  accent: "blue",
  setTheme: () => {},
  setAccent: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}
