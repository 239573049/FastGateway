import { useEffect, useState } from "react";
import { useTheme } from "@/components/theme-context";

function readDomDark(): boolean | null {
  if (typeof document === "undefined") return null;
  const themeAttr = document.documentElement.dataset.theme;
  if (themeAttr === "dark") return true;
  if (themeAttr === "light") return false;
  return null;
}

/**
 * Resolves the active theme by combining ThemeProvider's resolvedTheme
 * with document.documentElement.dataset.theme so external DOM updates stay in sync.
 */
export function useIsDark(): boolean {
  const { resolvedTheme } = useTheme();
  const [domDark, setDomDark] = useState<boolean | null>(() => readDomDark());

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setDomDark(readDomDark());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  if (domDark !== null) return domDark;
  return resolvedTheme === "dark";
}
