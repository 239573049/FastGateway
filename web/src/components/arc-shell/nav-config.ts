import {
  Activity,
  Ban,
  FolderOpen,
  Gauge,
  Globe,
  Info,
  KeyRound,
  LayoutDashboard,
  Network,
  Radio,
  ScrollText,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItemConfig {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  badge?: string;
  shortcut?: string;
  chordKey?: string;
  keywords?: string[];
  description?: string;
}

export interface NavGroupConfig {
  id: string;
  label: string;
  items: NavItemConfig[];
}

export const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: "overview",
    label: "概览",
    items: [
      {
        id: "dashboard",
        label: "仪表盘",
        path: "/dashboard",
        icon: LayoutDashboard,
        shortcut: "G D",
        chordKey: "d",
        keywords: ["dashboard", "traffic", "qps", "stats", "流量", "监控", "总览"],
        description: "实时 QPS、流量趋势与安全态势",
      },
    ],
  },
  {
    id: "gateway",
    label: "核心转发",
    items: [
      {
        id: "server",
        label: "服务管理",
        path: "/server",
        icon: Server,
        shortcut: "G S",
        chordKey: "s",
        keywords: ["server", "proxy", "yarp", "http", "https", "路由", "反向代理"],
        description: "HTTP/HTTPS 监听节点与域名路由",
      },
      {
        id: "stream-forward",
        label: "端口转发",
        path: "/stream-forward",
        icon: Radio,
        chordKey: "p",
        shortcut: "G P",
        keywords: ["tcp", "udp", "stream", "port", "四层转发"],
        description: "TCP / UDP 四层流量转发规则",
      },
      {
        id: "tunnel",
        label: "隧道节点",
        path: "/tunnel",
        icon: Network,
        shortcut: "G T",
        chordKey: "t",
        keywords: ["tunnel", "agent", "nat", "穿透", "内网穿透"],
        description: "内网穿透代理节点与密钥配置",
      },
      {
        id: "cluster",
        label: "集群管理",
        path: "/cluster",
        icon: Globe,
        keywords: ["cluster", "master", "worker", "sync", "主从同步"],
        description: "Master / Worker 节点组网与配置同步",
      },
    ],
  },
  {
    id: "security",
    label: "安全中心",
    items: [
      {
        id: "security-overview",
        label: "安全总览",
        path: "/security/overview",
        icon: Shield,
        shortcut: "G O",
        chordKey: "o",
        keywords: ["security", "waf", "attack", "防御", "安全态势"],
        description: "全站拦截趋势、攻击来源与原因分布",
      },
      {
        id: "security-visitors",
        label: "访客详情",
        path: "/security/visitors",
        icon: Users,
        shortcut: "G V",
        chordKey: "v",
        keywords: ["visitor", "ip", "jev", "threat", "访客", "封禁"],
        description: "IP 访问画像、Jev 威胁扫描与一键封禁",
      },
      {
        id: "security-access",
        label: "访问控制",
        path: "/security/access",
        icon: Ban,
        shortcut: "G A",
        chordKey: "a",
        keywords: ["blacklist", "whitelist", "region", "geo", "黑名单", "白名单", "地区封禁"],
        description: "IP 黑白名单与地区级拦截策略",
      },
      {
        id: "security-rate-limit",
        label: "限流策略",
        path: "/security/rate-limit",
        icon: Gauge,
        shortcut: "G R",
        chordKey: "r",
        keywords: ["rate", "limit", "throttle", "qps", "限流"],
        description: "按端点与周期的请求速率限制规则",
      },
      {
        id: "security-risk",
        label: "登录风控",
        path: "/security/risk",
        icon: ShieldAlert,
        keywords: ["risk", "login", "ai", "model", "风控", "锁定"],
        description: "风险标签、风控决策与 AI 模型评估记录",
      },
      {
        id: "security-logs",
        label: "拦截日志",
        path: "/security/logs",
        icon: ScrollText,
        shortcut: "G L",
        chordKey: "l",
        keywords: ["logs", "blocked", "403", "429", "日志"],
        description: "被拦截请求明细与快速排查",
      },
      {
        id: "cert",
        label: "证书管理",
        path: "/cert",
        icon: KeyRound,
        badge: "SSL",
        shortcut: "G C",
        chordKey: "c",
        keywords: ["ssl", "tls", "acme", "https", "certificate", "证书"],
        description: "ACME 自动签发、DNS 验证与自定义证书",
      },
    ],
  },
  {
    id: "system",
    label: "工具与系统",
    items: [
      {
        id: "filestorage",
        label: "文件管理",
        path: "/filestorage",
        icon: FolderOpen,
        shortcut: "G F",
        chordKey: "f",
        keywords: ["files", "storage", "upload", "static", "文件", "静态站点"],
        description: "服务器目录浏览、在线编辑与分片上传",
      },
      {
        id: "setting",
        label: "系统设置",
        path: "/setting",
        icon: Settings,
        shortcut: "G ,",
        chordKey: ",",
        keywords: ["settings", "config", "cors", "jev", "fg-link", "设置"],
        description: "日志保留、CORS、风控引擎与节点加速",
      },
      {
        id: "about",
        label: "系统信息",
        path: "/about",
        icon: Info,
        keywords: ["about", "version", "runtime", "关于", "版本"],
        description: "版本信息、运行环境与开源社区",
      },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItemConfig[] = NAV_GROUPS.flatMap((g) => g.items);

export function findNavByPath(pathname: string): NavItemConfig | undefined {
  if (pathname === "/" || pathname === "") {
    return ALL_NAV_ITEMS.find((i) => i.path === "/dashboard");
  }
  if (pathname.startsWith("/server/")) {
    return ALL_NAV_ITEMS.find((i) => i.path === "/server");
  }
  return ALL_NAV_ITEMS.find(
    (item) => pathname === item.path || pathname.startsWith(`${item.path}/`)
  );
}

export function getBreadcrumbsForPath(pathname: string) {
  if (pathname.startsWith("/server/") && pathname.length > "/server/".length) {
    return [
      { label: "服务管理", href: "/server" },
      { label: "路由与上游管理" },
    ];
  }
  const current = findNavByPath(pathname);
  if (!current) {
    return [{ label: "控制台" }];
  }
  const group = NAV_GROUPS.find((g) => g.items.some((i) => i.id === current.id));
  if (group) {
    return [{ label: group.label }, { label: current.label }];
  }
  return [{ label: current.label }];
}

export { Activity };
