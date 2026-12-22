import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BookOpen,
  ExternalLink,
  GitBranch,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";

import { Alert } from "@/components/arc/alert/alert";
import { Avatar } from "@/components/arc/avatar/avatar";
import { AvatarGroup } from "@/components/arc/avatar-group/avatar-group";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { REPO_NAME, REPO_OWNER, REPO_URL } from "@/constants/security";
import { getGatewayInfo, type GatewayInfo } from "@/services/SystemService";
import { message } from "@/utils/toast";
import pageStyles from "@/styles/page.module.css";
import styles from "./about.module.css";

interface GitHubContributor {
  login: string;
  avatar_url: string;
  html_url: string;
  contributions: number;
}

const CONTRIBUTORS_PAGE_URL = `${REPO_URL}/graphs/contributors`;
const CONTRIBUTORS_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contributors?per_page=100`;
const CONTRIBUTORS_CACHE_KEY = "fastgateway:github-contributors:v1";
const CONTRIBUTORS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CONTRIBUTORS_DISPLAY_LIMIT = 12;

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return value.trim().length > 0 ? value : "-";
  return String(value);
}

function formatUptime(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "-";

  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total} 秒`;

  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (minutes > 0 || parts.length === 0) parts.push(`${minutes} 分钟`);
  return parts.join(" ");
}

function buildDiagnosticsMarkdown(info: GatewayInfo | null): string {
  const lines = [
    "### FastGateway 诊断信息",
    "",
    `- 版本: \`${formatValue(info?.version)}\``,
    `- InformationalVersion: \`${formatValue(info?.informationalVersion)}\``,
    `- FileVersion: \`${formatValue(info?.fileVersion)}\``,
    `- YARP 版本: \`${formatValue(info?.yarpVersion)}\``,
    `- 运行时: \`${formatValue(info?.framework)}\``,
    `- 产品 / 公司: \`${formatValue(info?.product)}\` / \`${formatValue(info?.company)}\``,
    `- 操作系统: \`${formatValue(info?.os)}\` (${formatValue(info?.osArchitecture)})`,
    `- 进程架构: \`${formatValue(info?.processArchitecture)}\``,
    `- 运行环境: \`${formatValue(info?.environmentName)}\``,
    `- 机器名: \`${formatValue(info?.machineName)}\``,
    `- 进程 ID: \`${formatValue(info?.processId)}\``,
    `- 启动时间: \`${formatValue(info?.processStartTime)}\``,
    `- 服务时间: \`${formatValue(info?.serverTime)}\``,
    `- 运行时长: \`${formatUptime(info?.uptimeSeconds)}\``,
  ];
  return lines.join("\n");
}

function KeyValueGroup({
  title,
  description,
  rows,
  loading,
}: {
  title: string;
  description: string;
  rows: Array<{ label: string; value: string; plain?: boolean }>;
  loading: boolean;
}) {
  return (
    <section className={pageStyles.group}>
      <div className={styles.groupHeader}>
        <div className={styles.groupTitleWrap}>
          <h2 className={styles.groupTitle}>{title}</h2>
          <p className={styles.groupDesc}>{description}</p>
        </div>
      </div>

      {loading ? (
        <div className={styles.skeletonPad}>
          <Skeleton lines={5} label={`正在加载${title}`} />
        </div>
      ) : (
        <div className={styles.kvList}>
          {rows.map((row) => (
            <div key={row.label} className={styles.kvRow}>
              <span className={styles.kvLabel}>{row.label}</span>
              <span className={`${styles.kvValue} ${row.plain ? styles.kvValuePlain : ""}`}>
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function AboutPage() {
  const [gatewayInfo, setGatewayInfo] = useState<GatewayInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [contributors, setContributors] = useState<GitHubContributor[]>([]);
  const [contributorsLoading, setContributorsLoading] = useState(true);
  const [contributorsFallback, setContributorsFallback] = useState(false);

  const loadGatewayInfo = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getGatewayInfo();
      if (!res?.success || !res.data) {
        throw new Error(res?.message || "读取系统信息失败");
      }
      setGatewayInfo(res.data);
      setLastUpdated(new Date());
    } catch (e) {
      setGatewayInfo(null);
      setError(e instanceof Error ? e.message : "无法连接到 /api/v1/system/info");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGatewayInfo();
  }, [loadGatewayInfo]);

  const loadContributors = useCallback(async (force = false, signal?: AbortSignal) => {
    setContributorsLoading(true);
    setContributorsFallback(false);

    try {
      if (!force) {
        try {
          const cachedRaw = window.localStorage.getItem(CONTRIBUTORS_CACHE_KEY);
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw) as {
              timestamp?: number;
              data?: GitHubContributor[];
            };
            if (
              typeof cached?.timestamp === "number" &&
              Array.isArray(cached?.data) &&
              Date.now() - cached.timestamp < CONTRIBUTORS_CACHE_TTL_MS
            ) {
              if (!signal?.aborted) {
                setContributors(cached.data);
                setContributorsLoading(false);
              }
              return;
            }
          }
        } catch {
          // 忽略本地缓存解析错误，回退到网络请求
        }
      }

      const response = await window.fetch(CONTRIBUTORS_API_URL, {
        headers: { Accept: "application/vnd.github+json" },
        signal,
      });

      if (signal?.aborted) return;

      if (!response.ok) {
        setContributors([]);
        setContributorsFallback(true);
        return;
      }

      const data = (await response.json()) as unknown;
      if (signal?.aborted) return;
      if (!Array.isArray(data)) {
        setContributors([]);
        setContributorsFallback(true);
        return;
      }

      const normalized = (data as Array<Partial<GitHubContributor>>)
        .filter((item) => Boolean(item?.login && item?.avatar_url && item?.html_url))
        .map((item) => ({
          login: String(item.login),
          avatar_url: String(item.avatar_url),
          html_url: String(item.html_url),
          contributions: Number(item.contributions ?? 0),
        }));

      setContributors(normalized);

      try {
        window.localStorage.setItem(
          CONTRIBUTORS_CACHE_KEY,
          JSON.stringify({ timestamp: Date.now(), data: normalized })
        );
      } catch {
        // 忽略配额限制等存储异常
      }
    } catch (e) {
      if (signal?.aborted || (e instanceof DOMException && e.name === "AbortError")) return;
      setContributors([]);
      setContributorsFallback(true);
    } finally {
      if (!signal?.aborted) {
        setContributorsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadContributors(false, controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadContributors]);

  const diagnosticsBundle = useMemo(
    () => buildDiagnosticsMarkdown(gatewayInfo),
    [gatewayInfo]
  );

  const buildRows = useMemo(
    () => [
      { label: "网关版本", value: formatValue(gatewayInfo?.version) },
      { label: "InformationalVersion", value: formatValue(gatewayInfo?.informationalVersion) },
      { label: "FileVersion", value: formatValue(gatewayInfo?.fileVersion) },
      { label: "YARP 版本", value: formatValue(gatewayInfo?.yarpVersion) },
      { label: ".NET 运行时", value: formatValue(gatewayInfo?.framework) },
      { label: "产品名称", value: formatValue(gatewayInfo?.product), plain: true },
      { label: "公司 / 作者", value: formatValue(gatewayInfo?.company), plain: true },
    ],
    [gatewayInfo]
  );

  const runtimeRows = useMemo(
    () => [
      { label: "操作系统", value: formatValue(gatewayInfo?.os), plain: true },
      { label: "系统架构", value: formatValue(gatewayInfo?.osArchitecture) },
      { label: "进程架构", value: formatValue(gatewayInfo?.processArchitecture) },
      { label: "机器名", value: formatValue(gatewayInfo?.machineName) },
      { label: "运行环境", value: formatValue(gatewayInfo?.environmentName) },
      { label: "进程 ID", value: formatValue(gatewayInfo?.processId) },
      { label: "启动时间", value: formatValue(gatewayInfo?.processStartTime) },
      { label: "服务时间", value: formatValue(gatewayInfo?.serverTime) },
      { label: "运行时长", value: formatUptime(gatewayInfo?.uptimeSeconds), plain: true },
    ],
    [gatewayInfo]
  );

  const visibleContributors = useMemo(
    () => contributors.slice(0, CONTRIBUTORS_DISPLAY_LIMIT),
    [contributors]
  );

  const avatarGroupMembers = useMemo(
    () =>
      contributors.map((item) => ({
        name: item.login,
        src: item.avatar_url,
      })),
    [contributors]
  );

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <div className={pageStyles.titleRow}>
            <h1 className={pageStyles.title}>系统信息</h1>
            <Badge tone="neutral" size="sm">
              {loading ? "版本加载中" : `v${formatValue(gatewayInfo?.version)}`}
            </Badge>
            {gatewayInfo?.framework ? (
              <Badge tone="info" size="sm">
                {gatewayInfo.framework}
              </Badge>
            ) : null}
            {gatewayInfo?.environmentName ? (
              <Badge tone="neutral" size="sm">
                {gatewayInfo.environmentName}
              </Badge>
            ) : null}
          </div>
          <p className={pageStyles.subtitle}>
            {gatewayInfo?.description ||
              "自托管反向代理与隧道网关控制台，查看版本构建、运行时环境与开源社区信息。"}
          </p>
        </div>

        <div className={pageStyles.actions}>
          <CopyButton
            value={diagnosticsBundle}
            label="复制诊断信息"
            disabled={!gatewayInfo}
            onCopied={() => message.success("已复制诊断信息（Markdown 格式）")}
          />
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            disabled={loading}
            onClick={() => void loadGatewayInfo()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            刷新
          </Button>
        </div>
      </header>

      {error ? (
        <Alert tone="danger" title="获取系统信息失败">
          <p>{error}</p>
          <div className={styles.alertFooter}>
            <Button variant="secondary" size="sm" onClick={() => void loadGatewayInfo()}>
              <RefreshCw size={14} aria-hidden="true" />
              重试
            </Button>
          </div>
        </Alert>
      ) : null}

      <Tabs defaultValue="overview" className={styles.tabsWrap}>
        <div className={styles.contributorBar}>
          <TabsList>
            <TabsTrigger value="overview">概览</TabsTrigger>
            <TabsTrigger value="runtime">运行环境</TabsTrigger>
            <TabsTrigger value="community">开源与社区</TabsTrigger>
          </TabsList>

          <div className={styles.metaRow}>
            <Badge tone="neutral" size="sm">
              Apache-2.0
            </Badge>
            {lastUpdated ? (
              <span className={pageStyles.tabular}>
                更新时间{" "}
                {lastUpdated.toLocaleTimeString("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </span>
            ) : null}
          </div>
        </div>

        <TabsContent value="overview" className={styles.tabPanel}>
          <section className={pageStyles.group} aria-labelledby="about-overview-title">
            <div className={styles.groupHeader}>
              <div className={styles.groupTitleWrap}>
                <h2 id="about-overview-title" className={styles.groupTitle}>
                  项目概览
                </h2>
                <p className={styles.groupDesc}>基于 .NET 10 与 YARP 的高性能反向代理和内网隧道网关</p>
              </div>
            </div>
            <div className={styles.groupBody}>
              <p className={styles.prose}>
                FastGateway 提供动态 HTTP/HTTPS 与 TCP/UDP 转发、自动 ACME 证书签发续期、访问控制与登录风控、AI 辅助威胁检测以及跨节点 FG-Link 加速协议，面向自托管与多节点部署场景提供统一控制面。
              </p>

              <div className={styles.capabilityGrid}>
                <div className={styles.capabilityItem}>
                  <Zap size={16} className={styles.capabilityIcon} aria-hidden="true" />
                  <div className={styles.capabilityText}>
                    <span className={styles.capabilityTitle}>动态路由与热更新</span>
                    <p className={styles.capabilityDesc}>基于 YARP 的毫秒级路由切换、健康检查与故障转移。</p>
                  </div>
                </div>
                <div className={styles.capabilityItem}>
                  <KeyRound size={16} className={styles.capabilityIcon} aria-hidden="true" />
                  <div className={styles.capabilityText}>
                    <span className={styles.capabilityTitle}>证书托管与自动续期</span>
                    <p className={styles.capabilityDesc}>内置 AOT 兼容 ACME 客户端，自动化申请与轮换 TLS 证书。</p>
                  </div>
                </div>
                <div className={styles.capabilityItem}>
                  <ShieldCheck size={16} className={styles.capabilityIcon} aria-hidden="true" />
                  <div className={styles.capabilityText}>
                    <span className={styles.capabilityTitle}>安全风控与访问控制</span>
                    <p className={styles.capabilityDesc}>支持黑白名单、速率限制、PoW/Turnstile 挑战与 Jev 威胁扫描。</p>
                  </div>
                </div>
                <div className={styles.capabilityItem}>
                  <Activity size={16} className={styles.capabilityIcon} aria-hidden="true" />
                  <div className={styles.capabilityText}>
                    <span className={styles.capabilityTitle}>隧道与节点加速</span>
                    <p className={styles.capabilityDesc}>内置内网穿透代理及基于 HTTP/3 与 Brotli 的 FG-Link 节点互联。</p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <div className={styles.grid2}>
            <section className={pageStyles.group} aria-labelledby="about-quick-title">
              <div className={styles.groupHeader}>
                <div className={styles.groupTitleWrap}>
                  <h2 id="about-quick-title" className={styles.groupTitle}>
                    当前实例摘要
                  </h2>
                  <p className={styles.groupDesc}>来自 /api/v1/system/info</p>
                </div>
              </div>
              {loading ? (
                <div className={styles.skeletonPad}>
                  <Skeleton lines={3} label="正在加载实例摘要" />
                </div>
              ) : (
                <div className={styles.kvList}>
                  <div className={styles.kvRow}>
                    <span className={styles.kvLabel}>版本</span>
                    <span className={styles.kvValue}>{formatValue(gatewayInfo?.version)}</span>
                  </div>
                  <div className={styles.kvRow}>
                    <span className={styles.kvLabel}>运行时</span>
                    <span className={styles.kvValue}>{formatValue(gatewayInfo?.framework)}</span>
                  </div>
                  <div className={styles.kvRow}>
                    <span className={styles.kvLabel}>运行时长</span>
                    <span className={`${styles.kvValue} ${styles.kvValuePlain}`}>
                      {formatUptime(gatewayInfo?.uptimeSeconds)}
                    </span>
                  </div>
                </div>
              )}
            </section>

            <section className={pageStyles.group} aria-labelledby="about-links-title">
              <div className={styles.groupHeader}>
                <div className={styles.groupTitleWrap}>
                  <h2 id="about-links-title" className={styles.groupTitle}>
                    快速链接
                  </h2>
                  <p className={styles.groupDesc}>源码仓库、说明文档与社区入口</p>
                </div>
              </div>
              <div className={styles.groupBody}>
                <div className={styles.linksRow}>
                  <a
                    href={REPO_URL}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.linkAnchor}
                  >
                    <GitBranch size={14} aria-hidden="true" />
                    GitHub 仓库
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  <a
                    href={`${REPO_URL}#readme`}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.linkAnchor}
                  >
                    <BookOpen size={14} aria-hidden="true" />
                    文档 README
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  <a
                    href={CONTRIBUTORS_PAGE_URL}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.linkAnchor}
                  >
                    <Users size={14} aria-hidden="true" />
                    贡献者列表
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
                <p className={styles.quietNote}>
                  提交 Issue 时，可点击页面右上角「复制诊断信息」一键附上当前实例环境摘要。
                </p>
              </div>
            </section>
          </div>
        </TabsContent>

        <TabsContent value="runtime" className={styles.tabPanel}>
          <KeyValueGroup
            title="构建与版本信息"
            description="用于核对程序集版本、YARP 依赖与发行构建标识。"
            rows={buildRows}
            loading={loading}
          />
          <KeyValueGroup
            title="运行时状态"
            description="当前主机、进程标识与连续运行时长。"
            rows={runtimeRows}
            loading={loading}
          />
        </TabsContent>

        <TabsContent value="community" className={styles.tabPanel}>
          <section className={`${pageStyles.group} ${styles.contributorsCard}`} aria-labelledby="about-contributors-title">
            <div className={styles.groupHeader}>
              <div className={styles.groupTitleWrap}>
                <h2 id="about-contributors-title" className={styles.groupTitle}>
                  贡献者
                </h2>
                <p className={styles.groupDesc}>感谢所有为 {REPO_NAME} 提交代码与反馈的开发者。</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={contributorsLoading}
                disabled={contributorsLoading}
                onClick={() => void loadContributors(true)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                刷新列表
              </Button>
            </div>

            <div className={styles.groupBody}>
              {contributorsLoading ? (
                <Skeleton lines={3} avatar label="正在加载贡献者列表" />
              ) : contributors.length > 0 ? (
                <>
                  <div className={styles.contributorBar}>
                    <AvatarGroup
                      members={avatarGroupMembers}
                      max={10}
                      size="md"
                      label="GitHub 贡献者"
                    />
                    <a
                      href={CONTRIBUTORS_PAGE_URL}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.linkAnchor}
                    >
                      查看全部 ({contributors.length})
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>

                  <div className={styles.contributorGrid}>
                    {visibleContributors.map((person) => (
                      <a
                        key={person.login}
                        href={person.html_url}
                        target="_blank"
                        rel="noreferrer"
                        className={styles.contributorCard}
                      >
                        <Avatar name={person.login} src={person.avatar_url} size="sm" />
                        <div className={styles.contributorMeta}>
                          <span className={styles.contributorName}>{person.login}</span>
                          <span className={styles.contributorCount}>
                            {person.contributions.toLocaleString("en-US")} 次提交
                          </span>
                        </div>
                      </a>
                    ))}
                  </div>
                </>
              ) : (
                <p className={styles.quietNote}>
                  {contributorsFallback
                    ? "当前无法从 GitHub 获取贡献者数据（可能受网络环境或接口频率限制影响）。"
                    : "暂无贡献者数据。"}
                  {" "}
                  <a
                    href={CONTRIBUTORS_PAGE_URL}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.inlineLink}
                  >
                    前往 GitHub 查看
                  </a>
                </p>
              )}

              <p className={styles.quietNote}>
                贡献者列表来自 GitHub 公开接口，并在浏览器本地缓存 6 小时以减少请求次数。
              </p>
            </div>
          </section>

          <section className={pageStyles.group} aria-labelledby="about-license-title">
            <div className={styles.groupHeader}>
              <div className={styles.groupTitleWrap}>
                <h2 id="about-license-title" className={styles.groupTitle}>
                  开源协议
                </h2>
                <p className={styles.groupDesc}>Apache License 2.0</p>
              </div>
            </div>
            <div className={styles.groupBody}>
              <p className={styles.prose}>
                本项目遵循 Apache-2.0 开源协议发布。你可以自由使用、修改与分发，完整条款请参阅仓库根目录的{" "}
                <a
                  href={`${REPO_URL}/blob/main/LICENSE`}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.inlineLink}
                >
                  LICENSE
                </a>{" "}
                文件。
              </p>
            </div>
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
