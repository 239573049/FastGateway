import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  LogOut,
  Menu,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  Info,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { Badge } from "@/components/arc/badge/badge";
import { Breadcrumb } from "@/components/arc/breadcrumb/breadcrumb";
import { CommandPalette, type CommandItem } from "@/components/arc/command-palette/command-palette";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Kbd } from "@/components/arc/kbd/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { StatusDot } from "@/components/arc/status-dot/status-dot";
import { ThemeSwitch } from "@/components/arc/theme-switch/theme-switch";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { UserMenu } from "@/components/arc/user-menu/user-menu";
import { motionTokensV2 as motionTokens } from "@/components/arc/lib/motion-tokens";
import {
  ACCENT_OPTIONS,
  useTheme,
  type AccentName,
  type ThemePreference,
} from "@/components/theme-context";
import { DefaultPasswordBanner } from "@/components/DefaultPasswordBanner";
import { preloadRoute } from "@/routes/lazy-pages";
import {
  ALL_NAV_ITEMS,
  NAV_GROUPS,
  findNavByPath,
  getBreadcrumbsForPath,
} from "./nav-config";
import styles from "./AppShell.module.css";

const SIDEBAR_STORAGE_KEY = "fastgateway-sidebar-collapsed";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function readHasToken(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(localStorage.getItem("token"));
  } catch {
    return false;
  }
}

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const { theme, resolvedTheme, accent, setTheme, setAccent } = useTheme();

  const [authenticated, setAuthenticated] = useState<boolean>(() => readHasToken());
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const chordPrefixRef = useRef<number>(0);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);

  // Hydrate sidebar collapse preference and enforce auth guard on client
  useEffect(() => {
    const hasToken = readHasToken();
    setAuthenticated(hasToken);
    if (!hasToken) {
      navigate("/login", { replace: true });
      return;
    }
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1");
    } catch {
      // Ignore storage access failures
    }
  }, [navigate]);

  useEffect(() => {
    if (!paletteOpen) return;
    const triggerEl = searchTriggerRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      triggerEl?.focus();
    };
  }, [paletteOpen]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleSignOut = useCallback(() => {
    localStorage.removeItem("token");
    navigate("/login", { replace: true });
  }, [navigate]);

  // Global keyboard shortcuts: Cmd/Ctrl+K for CommandPalette, plus G + key navigation chords
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }

      if (paletteOpen || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      const key = event.key.toLowerCase();
      const now = Date.now();
      if (chordPrefixRef.current > 0 && now - chordPrefixRef.current < 900) {
        chordPrefixRef.current = 0;
        const match = ALL_NAV_ITEMS.find((item) => item.chordKey === key);
        if (match) {
          event.preventDefault();
          navigate(match.path);
          return;
        }
      }

      if (key === "g") {
        chordPrefixRef.current = now;
      } else {
        chordPrefixRef.current = 0;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, paletteOpen]);

  // Close mobile drawer when route changes
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const activeNav = useMemo(
    () => findNavByPath(location.pathname),
    [location.pathname]
  );

  const breadcrumbs = useMemo(
    () => getBreadcrumbsForPath(location.pathname),
    [location.pathname]
  );

  const commandItems = useMemo<CommandItem[]>(() => {
    const navCommands: CommandItem[] = ALL_NAV_ITEMS.map((item) => {
      const IconComp = item.icon;
      return {
        id: `nav:${item.id}`,
        label: item.label,
        description: item.description,
        group: "页面导航",
        keywords: item.keywords,
        shortcut: item.shortcut,
        icon: <IconComp size={16} strokeWidth={1.75} aria-hidden="true" />,
      };
    });

    const themeCommands: CommandItem[] = [
      {
        id: "theme:light",
        label: "切换到浅色外观",
        description: "始终使用浅色主题",
        group: "外观",
        keywords: ["light", "theme", "浅色"],
        icon: <Sun size={16} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        id: "theme:dark",
        label: "切换到深色外观",
        description: "始终使用深色主题",
        group: "外观",
        keywords: ["dark", "theme", "深色"],
        icon: <Moon size={16} strokeWidth={1.75} aria-hidden="true" />,
      },
      {
        id: "theme:system",
        label: "外观跟随系统",
        description: "自动匹配操作系统浅色或深色偏好",
        group: "外观",
        keywords: ["system", "auto", "theme", "系统"],
        icon: <Monitor size={16} strokeWidth={1.75} aria-hidden="true" />,
      },
    ];

    const accentCommands: CommandItem[] = ACCENT_OPTIONS.map((opt) => ({
      id: `accent:${opt.value}`,
      label: `强调色: ${opt.label}`,
      group: "强调色",
      keywords: ["accent", "color", opt.value, opt.label],
      icon: <Palette size={16} strokeWidth={1.75} aria-hidden="true" />,
    }));

    const accountCommands: CommandItem[] = [
      {
        id: "action:logout",
        label: "退出登录",
        description: "清除本地会话并返回登录页",
        group: "账户",
        keywords: ["logout", "signout", "退出"],
        icon: <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />,
      },
    ];

    return [...navCommands, ...themeCommands, ...accentCommands, ...accountCommands];
  }, []);

  const handleCommandSelect = useCallback(
    (item: CommandItem) => {
      setPaletteOpen(false);
      if (item.id.startsWith("nav:")) {
        const id = item.id.slice(4);
        const target = ALL_NAV_ITEMS.find((n) => n.id === id);
        if (target) navigate(target.path);
        return;
      }
      if (item.id.startsWith("theme:")) {
        setTheme(item.id.slice(6) as ThemePreference);
        return;
      }
      if (item.id.startsWith("accent:")) {
        setAccent(item.id.slice(7) as AccentName);
        return;
      }
      if (item.id === "action:logout") {
        handleSignOut();
      }
    },
    [handleSignOut, navigate, setAccent, setTheme]
  );

  const renderNavGroups = (isCollapsed: boolean, layoutScope: string) =>
    NAV_GROUPS.map((group) => (
      <div key={group.id} className={styles.navGroup}>
        <div className={styles.groupLabel} aria-hidden={isCollapsed || undefined}>
          {group.label}
        </div>
        {group.items.map((item) => {
          const IconComp = item.icon;
          const isActive = activeNav?.id === item.id;
          const linkEl = (
            <Link
              key={item.id}
              to={item.path}
              className={styles.navLink}
              data-active={isActive ? "true" : "false"}
              aria-current={isActive ? "page" : undefined}
              aria-label={isCollapsed ? item.label : undefined}
              onMouseEnter={() => preloadRoute(item.path)}
              onFocus={() => preloadRoute(item.path)}
            >
              {isActive && (
                <motion.span
                  layoutId={`nav-active-${layoutScope}`}
                  className={styles.navActivePill}
                  transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                  aria-hidden="true"
                />
              )}
              <IconComp
                size={18}
                strokeWidth={1.75}
                className={styles.navIcon}
                aria-hidden="true"
              />
              {!isCollapsed && (
                <>
                  <span className={styles.navLabel}>{item.label}</span>
                  {item.badge && (
                    <Badge size="sm" tone="info" className={styles.navBadge}>
                      {item.badge}
                    </Badge>
                  )}
                </>
              )}
            </Link>
          );

          if (isCollapsed) {
            return (
              <Tooltip key={item.id} content={item.label} side="right">
                {linkEl}
              </Tooltip>
            );
          }

          return linkEl;
        })}
      </div>
    ));

  return (
    <div className={styles.shell}>
      <aside
        className={styles.sidebar}
        data-collapsed={collapsed ? "true" : "false"}
        aria-label="主导航"
      >
        <div className={styles.brandRow}>
          <Link
            to="/dashboard"
            className={styles.brandLink}
            aria-label={collapsed ? "FastGateway 控制台" : undefined}
          >
            <span className={styles.brandMark} aria-hidden="true">
              <ShieldCheck size={16} strokeWidth={1.75} />
            </span>
            {!collapsed && (
              <span className={styles.brandText}>
                <span className={styles.brandName}>FastGateway</span>
                <span className={styles.brandSub}>Gateway Console</span>
              </span>
            )}
          </Link>
        </div>

        <nav className={styles.navScroll} aria-label="功能菜单">
          {renderNavGroups(collapsed, "desktop")}
        </nav>

        <div className={styles.sidebarFooter}>
          {!collapsed && (
            <StatusDot status="online" label="网关运行中" showLabel size="sm" />
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            onClick={toggleCollapsed}
            aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
          >
            {collapsed ? (
              <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
            )}
          </Button>
        </div>
      </aside>

      <div className={styles.mainColumn}>
        <header className={styles.topbar}>
          <div className={styles.topbarLeft}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              className={styles.mobileMenuBtn}
              aria-label="打开导航菜单"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={18} strokeWidth={1.75} aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              className={styles.desktopCollapseBtn}
              aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
              onClick={toggleCollapsed}
            >
              {collapsed ? (
                <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden="true" />
              )}
            </Button>

            <Breadcrumb items={breadcrumbs} ariaLabel="当前位置" />
          </div>

          <div className={styles.topbarRight}>
            <button
              ref={searchTriggerRef}
              type="button"
              className={styles.searchTrigger}
              onClick={() => setPaletteOpen(true)}
              aria-label="打开命令面板"
            >
              <Search size={15} strokeWidth={1.75} aria-hidden="true" />
              <span className={styles.searchPlaceholder}>搜索页面或操作</span>
              <Kbd keys={["mod", "k"]} size="sm" />
            </button>

            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label="切换强调色"
                >
                  <Palette size={16} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end">
                <div className={styles.accentGrid} role="listbox" aria-label="选择强调色">
                  {ACCENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={accent === opt.value}
                      data-selected={accent === opt.value ? "true" : "false"}
                      className={styles.accentOption}
                      onClick={() => setAccent(opt.value)}
                    >
                      <span
                        className={styles.accentDot}
                        data-swatch={opt.value}
                        aria-hidden="true"
                      />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            <ThemeSwitch
              theme={resolvedTheme}
              iconOnly
              label={resolvedTheme === "dark" ? "切换到浅色外观" : "切换到深色外观"}
              onThemeChange={(next) => setTheme(next)}
            />

            <UserMenu
              user={{
                name: "管理员",
                email: "FastGateway Admin",
                plan: "控制台",
              }}
              theme={theme}
              showTheme
              onThemeChange={(next) => setTheme(next)}
              items={[
                {
                  label: "系统设置",
                  icon: <Settings size={15} strokeWidth={1.75} aria-hidden="true" />,
                  keys: ["G", ","],
                  onSelect: () => navigate("/setting"),
                },
                {
                  label: "系统信息",
                  icon: <Info size={15} strokeWidth={1.75} aria-hidden="true" />,
                  onSelect: () => navigate("/about"),
                },
              ]}
              onSignOut={handleSignOut}
              align="end"
            />
          </div>
        </header>

        <main className={styles.content}>
          {authenticated && <DefaultPasswordBanner />}
          <motion.div
            key={location.pathname}
            className={styles.pageMotion}
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              reduced
                ? { duration: 0 }
                : {
                    duration: motionTokens.duration.standard,
                    ease: [...motionTokens.ease.enter],
                  }
            }
          >
            {authenticated ? <Outlet /> : null}
          </motion.div>
        </main>
      </div>

      <Drawer open={mobileOpen} onOpenChange={setMobileOpen}>
        <DrawerContent title="FastGateway" description="导航菜单" side="left">
          <nav className={styles.drawerNav} aria-label="移动端菜单">
            {renderNavGroups(false, "mobile")}
          </nav>
        </DrawerContent>
      </Drawer>

      <AnimatePresence>
        {paletteOpen && (
          <motion.div
            className={styles.paletteOverlay}
            role="dialog"
            aria-modal="true"
            aria-label="全局命令面板"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={
              reduced
                ? { duration: 0 }
                : {
                    duration: motionTokens.duration.fast,
                    ease: [...motionTokens.ease.standard],
                  }
            }
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setPaletteOpen(false);
              }
            }}
          >
            <motion.div
              className={styles.paletteContainer}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
              transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            >
              <CommandPalette
                items={commandItems}
                placeholder="输入页面名称、功能或外观选项"
                label="全局命令面板"
                autoFocus
                onSelect={handleCommandSelect}
                onClose={() => setPaletteOpen(false)}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default AppShell;
