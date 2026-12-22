"use client";

import { useEffect, useState } from "react";
import { ContrastIcon, EclipseIcon, Moon02Icon, MoonEclipseIcon, MoonStarIcon, MoonsetIcon, Sun03Icon, SunriseIcon } from "@hugeicons/core-free-icons";
import { Icon as Glyph } from "../lib/icons";
import { Button } from "../button/button";
import styles from "./theme-switch.module.css";

export type ThemeSwitchVariant = "reveal" | "eclipse" | "split" | "rise";
export type Theme = "light" | "dark";

export interface ThemeSwitchProps {
  theme: Theme;
  variant?: ThemeSwitchVariant;
  onThemeChange: (next: Theme, variant: ThemeSwitchVariant, trigger: HTMLElement) => void;
  label?: string;
  iconOnly?: boolean;
}

/** A stored preference usually reaches the theme prop just after hydration. That correction swaps the icon in place;
 *  only changes after the first painted frames animate, so a page that loads in dark mode never spins its switches. */
function useSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setSettled(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  return settled;
}

const faces = {
  reveal: [Sun03Icon, Moon02Icon],
  eclipse: [EclipseIcon, MoonEclipseIcon],
  split: [ContrastIcon, MoonStarIcon],
  rise: [SunriseIcon, MoonsetIcon],
} as const;

export function ThemeSwitch({ theme, variant = "reveal", onThemeChange, label, iconOnly = false }: ThemeSwitchProps) {
  const settled = useSettled();
  const [Sun, Moon] = faces[variant];
  const next = theme === "light" ? "dark" : "light";
  const classes = [styles.themeSwitch, styles[variant], iconOnly ? styles.iconOnly : "", settled ? styles.settled : ""].join(" ");

  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      className={classes}
      data-theme={theme}
      aria-label={label ?? `Switch to ${next} mode`}
      aria-pressed={theme === "dark"}
      onClick={event => onThemeChange(next, variant, event.currentTarget)}
    >
      <span className={styles.iconWrap}>
        <span className={styles.sun}><Glyph icon={Sun} /></span>
        <span className={styles.moon}><Glyph icon={Moon} /></span>
      </span>
      {!iconOnly && <span className={styles.label}>Switch theme</span>}
    </Button>
  );
}

export default ThemeSwitch;
