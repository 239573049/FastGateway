import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, RefreshCw, SlidersHorizontal, Undo2 } from "lucide-react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Drawer, DrawerContent, useDrawerItem } from "@/components/arc/drawer/drawer";
import { MetricCard } from "@/components/arc/metric-card/metric-card";
import { Pagination } from "@/components/arc/pagination/pagination";
import { SearchField } from "@/components/arc/search-field/search-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { AddAbnormalIpToBlacklist } from "@/services/AbnormalIpService";
import { getAdminChallengeConfig } from "@/services/AuthorizationService";
import {
  getRiskDecisions,
  getRiskModelEvaluations,
  getRiskSettings,
  getRiskTags,
  removeRiskTag,
} from "@/services/RiskService";
import {
  RiskModelMode,
  type RiskDecision,
  type RiskModelEvaluation,
  type RiskSettings,
  type RiskTag,
} from "@/types";
import { message } from "@/utils/toast";
import { formatIsoTs, formatPercent } from "../shared/utils";
import pageStyles from "@/styles/page.module.css";
import styles from "../security.module.css";

const PAGE_SIZE = 10;

const TAG_KIND_LABELS: Record<string, string> = {
  block: "临时封禁",
  account_under_attack: "账号被攻击",
  admin_lock: "后台登录锁定",
  model_suspect: "AI 模型判定",
};

const SUBJECT_LABELS: Record<string, string> = {
  ip: "IP",
  subnet: "网段",
  account: "账号",
};

const PROVIDER_LABELS: Record<string, string> = {
  pow: "计算验证",
  turnstile: "Turnstile",
};

const SIGNALS = [
  "IP 10 分钟内登录失败 5 / 20 / 50 次：+30 / +60 / +90",
  "IP 10 分钟内尝试 5 / 15 个账号：+40 / +70",
  "同一网段 10 分钟内失败 30 次：+30",
  "非浏览器客户端：+20；24 小时内被封禁过：+30",
  "封禁时长按 24 小时内次数升级：5 分钟 -> 30 分钟 -> 24 小时",
];

function usePaged<T>(items: T[]) {
  const [page, setPageState] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const setPage = useCallback(
    (next: number) => {
      setPageState(Math.min(Math.max(1, next), pageCount));
    },
    [pageCount],
  );
  useEffect(() => {
    if (page > pageCount) {
      setPageState(pageCount);
    }
  }, [page, pageCount]);
  const rows = useMemo(
    () => items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
    [items, current],
  );
  return { rows, current, pageCount, setPage };
}

export default function RiskEventsPage() {
  const [activeTab, setActiveTab] = useState("tags");
  const [tags, setTags] = useState<RiskTag[]>([]);
  const [decisions, setDecisions] = useState<RiskDecision[]>([]);
  const [evaluations, setEvaluations] = useState<RiskModelEvaluation[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<RiskTag | null>(null);
  const dialogRemoveTarget = useDrawerItem(removeTarget);
  const [removing, setRemoving] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [turnstileConfigured, setTurnstileConfigured] = useState(true);
  const [settings, setSettings] = useState<RiskSettings | null>(null);
  const requestSeqRef = useRef(0);

  const [tagQuery, setTagQuery] = useState("");
  const [decisionQuery, setDecisionQuery] = useState("");
  const [evaluationQuery, setEvaluationQuery] = useState("");

  const loadData = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    Promise.all([getRiskTags(), getRiskDecisions(), getRiskModelEvaluations()])
      .then(([tagRes, decisionRes, evaluationRes]) => {
        if (seq !== requestSeqRef.current) return;
        const errors: string[] = [];
        if (tagRes?.success === false) {
          errors.push(tagRes.message || "加载活跃标签失败");
        } else {
          setTags(Array.isArray(tagRes?.data) ? tagRes.data : []);
        }
        if (decisionRes?.success === false) {
          errors.push(decisionRes.message || "加载风控决策失败");
        } else {
          setDecisions(Array.isArray(decisionRes?.data) ? decisionRes.data : []);
        }
        if (evaluationRes?.success === false) {
          errors.push(evaluationRes.message || "加载模型评估失败");
        } else {
          setEvaluations(Array.isArray(evaluationRes?.data) ? evaluationRes.data : []);
        }
        if (errors.length > 0) {
          message.error(errors[0]);
        }
        setHasLoaded(true);
      })
      .catch((error) => {
        if (seq === requestSeqRef.current) {
          message.error(error instanceof Error && error.message ? error.message : "加载风控数据失败");
        }
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    let live = true;
    getAdminChallengeConfig()
      .then((res) => {
        if (live) setTurnstileConfigured(res?.data?.configured ?? false);
      })
      .catch(() => {
        // Avoid false alarm when config endpoint is unavailable
      });
    getRiskSettings()
      .then((res) => {
        if (live) setSettings(res?.data ?? null);
      })
      .catch(() => {
        // Keep drawer clean if settings fail to load
      });
    return () => {
      live = false;
    };
  }, []);

  const filteredTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter((item) =>
      [item.subject, item.host ?? "", item.reason ?? "", TAG_KIND_LABELS[item.kind] ?? item.kind]
        .some((field) => field.toLowerCase().includes(q)),
    );
  }, [tags, tagQuery]);

  const filteredDecisions = useMemo(() => {
    const q = decisionQuery.trim().toLowerCase();
    if (!q) return decisions;
    return decisions.filter((item) =>
      [item.ip, item.host ?? "", item.path ?? "", item.reason ?? "", item.action ?? ""]
        .some((field) => field.toLowerCase().includes(q)),
    );
  }, [decisions, decisionQuery]);

  const filteredEvaluations = useMemo(() => {
    const q = evaluationQuery.trim().toLowerCase();
    if (!q) return evaluations;
    return evaluations.filter((item) =>
      [item.ip, item.host ?? "", item.model ?? "", item.error ?? ""]
        .some((field) => field.toLowerCase().includes(q)),
    );
  }, [evaluations, evaluationQuery]);

  const tagPage = usePaged(filteredTags);
  const decisionPage = usePaged(filteredDecisions);
  const evaluationPage = usePaged(filteredEvaluations);

  const usesTurnstile =
    settings?.mediumProvider === "turnstile" || settings?.strongProvider === "turnstile";

  async function handleConfirmRemoveTag() {
    if (!removeTarget) return;
    setRemoving(true);
    setBusyId(removeTarget.id);
    try {
      const res = await removeRiskTag(removeTarget.id);
      if (res?.success === false) {
        message.error(res.message || "解除失败");
        return;
      }
      message.success("已解除风控标签");
      setRemoveTarget(null);
      loadData();
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : "解除失败");
    } finally {
      setRemoving(false);
      setBusyId(null);
    }
  }

  async function handleBlacklist(tag: RiskTag) {
    setBusyId(tag.id);
    try {
      const res = (await AddAbnormalIpToBlacklist(tag.subject)) as { success?: boolean; message?: string } | undefined;
      if (res?.success === false) {
        message.error(res.message || "加入黑名单失败");
        return;
      }
      message.success(`已将 ${tag.subject} 加入黑名单`);
      loadData();
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : "加入黑名单失败");
    } finally {
      setBusyId(null);
    }
  }

  const ruleRows = settings
    ? [
        {
          label: "要求人机验证",
          value: `>= ${settings.challengeThreshold} 分 · ${PROVIDER_LABELS[settings.mediumProvider] ?? settings.mediumProvider}`,
        },
        {
          label: "强验证",
          value: `>= ${settings.strongChallengeThreshold} 分 · ${PROVIDER_LABELS[settings.strongProvider] ?? settings.strongProvider}`,
        },
        {
          label: "临时封禁",
          value: `>= ${settings.blockThreshold} 分`,
        },
        {
          label: "一次验证可尝试次数",
          value: `${settings.clearanceQuota} 次 / ${settings.clearanceMinutes} 分钟`,
        },
      ]
    : [];

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>登录风控</h1>
          <p className={pageStyles.subtitle}>
            对开启登录保护的路由按 IP、网段与账号聚合登录失败，执行人机验证、临时封禁与后台锁定。
          </p>
        </div>
        <div className={pageStyles.actions}>
          <Button type="button" variant="secondary" onClick={() => setRulesOpen(true)}>
            <SlidersHorizontal size={15} aria-hidden="true" />
            规则阈值
          </Button>
          <Button type="button" variant="secondary" onClick={loadData} disabled={loading}>
            <RefreshCw size={15} aria-hidden="true" />
            刷新
          </Button>
        </div>
      </header>

      {!turnstileConfigured && usesTurnstile && (
        <Alert tone="warning" title="Turnstile 未配置">
          当前设置启用了 Cloudflare Turnstile，但 appsettings 的 BotProtection 节未配置密钥，对应档位会自动降级为加难的计算验证。
        </Alert>
      )}

      <section className={pageStyles.kpiGrid} aria-label="风控统计">
        <MetricCard label="活跃风控标签" value={tags.length} context="到期后自动解除，仅本节点内存" />
        <MetricCard label="最近决策" value={decisions.length} context="最多保留最近 500 条处置记录" />
        <MetricCard label="AI 模型评估" value={evaluations.length} context="最多保留最近 1000 条评估记录" />
      </section>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList aria-label="风控数据分类">
          <TabsTrigger value="tags">活跃标签 ({tags.length})</TabsTrigger>
          <TabsTrigger value="decisions">风控决策 ({decisions.length})</TabsTrigger>
          <TabsTrigger value="evaluations">AI 模型评估 ({evaluations.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="tags" className={styles.tabsPanel}>
          <div className={styles.tabToolbar}>
            <div className={styles.searchWrap}>
              <SearchField
                label="筛选标签"
                value={tagQuery}
                onValueChange={(value) => {
                  setTagQuery(value);
                  tagPage.setPage(1);
                }}
                placeholder="按对象、IP、域名或原因搜索"
              />
            </div>
            <span className={pageStyles.paginationMeta}>匹配 {filteredTags.length} 条</span>
          </div>

          <section className={pageStyles.tableCard}>
            <div className={pageStyles.tableScroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>风控对象</th>
                    <th>原因</th>
                    <th>到期时间</th>
                    <th className={styles.actionsCol}>操作</th>
                  </tr>
                </thead>
                <tbody aria-busy={loading} className={loading && hasLoaded ? styles.refreshingBody : undefined}>
                  {loading && !hasLoaded ? (
                    <tr>
                      <td colSpan={5} className={styles.loadingCell}>加载中...</td>
                    </tr>
                  ) : tagPage.rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className={styles.emptyCell}>
                        {tagQuery.trim() ? "没有匹配的活跃标签" : "当前无活跃风控标签"}
                      </td>
                    </tr>
                  ) : (
                    tagPage.rows.map((tag) => {
                      const busy = busyId === tag.id;
                      return (
                        <tr key={tag.id}>
                          <td>
                            <Badge
                              tone={tag.kind === "account_under_attack" ? "warning" : "danger"}
                              size="sm"
                            >
                              {TAG_KIND_LABELS[tag.kind] ?? tag.kind}
                            </Badge>
                          </td>
                          <td>
                            <div className={styles.cellStack}>
                              <div className={styles.ipCell}>
                                <span className={styles.monoText}>{tag.subject}</span>
                                <CopyButton value={tag.subject} iconOnly variant="plain" label={`复制 ${tag.subject}`} />
                              </div>
                              <span className={styles.cellSub}>
                                {SUBJECT_LABELS[tag.subjectType] ?? tag.subjectType}
                                {tag.host ? ` · ${tag.host}` : " · 管理后台"}
                              </span>
                            </div>
                          </td>
                          <td>
                            <span className={styles.cellSub}>{tag.reason || "-"}</span>
                          </td>
                          <td>
                            <span className={`${styles.monoText} ${styles.cellMuted}`}>{formatIsoTs(tag.expiresAt)}</span>
                          </td>
                          <td className={styles.actionsCol}>
                            <div className={styles.rowActions}>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => setRemoveTarget(tag)}
                              >
                                <Undo2 size={14} aria-hidden="true" />
                                解除标签
                              </Button>
                              {tag.subjectType === "ip" && (
                                <Button
                                  type="button"
                                  variant="danger"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => handleBlacklist(tag)}
                                >
                                  <Ban size={14} aria-hidden="true" />
                                  加入黑名单
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filteredTags.length > 0 && (
              <div className={pageStyles.paginationRow}>
                <span className={pageStyles.paginationMeta}>
                  第 {(tagPage.current - 1) * PAGE_SIZE + 1}-{Math.min(tagPage.current * PAGE_SIZE, filteredTags.length)} 条 / 共 {filteredTags.length} 条
                </span>
                <Pagination page={tagPage.current} pageCount={tagPage.pageCount} onPageChange={tagPage.setPage} label="活跃标签分页" />
              </div>
            )}
          </section>
        </TabsContent>

        <TabsContent value="decisions" className={styles.tabsPanel}>
          <div className={styles.tabToolbar}>
            <div className={styles.searchWrap}>
              <SearchField
                label="筛选决策"
                value={decisionQuery}
                onValueChange={(value) => {
                  setDecisionQuery(value);
                  decisionPage.setPage(1);
                }}
                placeholder="按 IP、域名、路径或原因搜索"
              />
            </div>
            <span className={pageStyles.paginationMeta}>匹配 {filteredDecisions.length} 条</span>
          </div>

          <section className={pageStyles.tableCard}>
            <div className={pageStyles.tableScroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>IP</th>
                    <th>请求目标</th>
                    <th>处置动作</th>
                    <th className={styles.numCol}>分数</th>
                    <th>原因</th>
                  </tr>
                </thead>
                <tbody aria-busy={loading} className={loading && hasLoaded ? styles.refreshingBody : undefined}>
                  {loading && !hasLoaded ? (
                    <tr>
                      <td colSpan={6} className={styles.loadingCell}>加载中...</td>
                    </tr>
                  ) : decisionPage.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className={styles.emptyCell}>
                        {decisionQuery.trim() ? "没有匹配的风控决策" : "暂无风控决策记录"}
                      </td>
                    </tr>
                  ) : (
                    decisionPage.rows.map((item, idx) => (
                      <tr key={`${item.time}-${item.ip}-${idx}`}>
                        <td>
                          <span className={`${styles.monoText} ${styles.cellMuted}`}>{formatIsoTs(item.time)}</span>
                        </td>
                        <td>
                          <div className={styles.ipCell}>
                            <span className={styles.monoText}>{item.ip}</span>
                            <CopyButton value={item.ip} iconOnly variant="plain" label={`复制 ${item.ip}`} />
                          </div>
                        </td>
                        <td>
                          <span
                            className={`${styles.monoText} ${styles.truncate}`}
                            title={`${item.host}${item.path}`}
                          >
                            {item.host}{item.path}
                          </span>
                        </td>
                        <td>
                          <Badge tone={item.action === "block" ? "danger" : "warning"} size="sm">
                            {item.action === "block" ? "封禁" : "要求验证"}
                          </Badge>
                        </td>
                        <td className={styles.numCol}>
                          <span className={styles.monoText}>{item.score}</span>
                        </td>
                        <td>
                          <span className={styles.cellSub}>{item.reason || "-"}</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filteredDecisions.length > 0 && (
              <div className={pageStyles.paginationRow}>
                <span className={pageStyles.paginationMeta}>
                  第 {(decisionPage.current - 1) * PAGE_SIZE + 1}-{Math.min(decisionPage.current * PAGE_SIZE, filteredDecisions.length)} 条 / 共 {filteredDecisions.length} 条
                </span>
                <Pagination page={decisionPage.current} pageCount={decisionPage.pageCount} onPageChange={decisionPage.setPage} label="风控决策分页" />
              </div>
            )}
          </section>
        </TabsContent>

        <TabsContent value="evaluations" className={styles.tabsPanel}>
          <div className={styles.tabToolbar}>
            <div className={styles.searchWrap}>
              <SearchField
                label="筛选评估"
                value={evaluationQuery}
                onValueChange={(value) => {
                  setEvaluationQuery(value);
                  evaluationPage.setPage(1);
                }}
                placeholder="按 IP、域名、模型或错误搜索"
              />
            </div>
            <span className={pageStyles.paginationMeta}>匹配 {filteredEvaluations.length} 条</span>
          </div>

          <section className={pageStyles.tableCard}>
            <div className={pageStyles.tableScroll}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>IP</th>
                    <th>脚本 / 撞库 / 猜密码</th>
                    <th className={styles.numCol}>模型分 / 规则分</th>
                    <th>模式</th>
                    <th>后续反馈</th>
                    <th className={styles.numCol}>延迟</th>
                  </tr>
                </thead>
                <tbody aria-busy={loading} className={loading && hasLoaded ? styles.refreshingBody : undefined}>
                  {loading && !hasLoaded ? (
                    <tr>
                      <td colSpan={7} className={styles.loadingCell}>加载中...</td>
                    </tr>
                  ) : evaluationPage.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className={styles.emptyCell}>
                        {evaluationQuery.trim() ? "没有匹配的模型评估记录" : "暂无 AI 模型评估记录"}
                      </td>
                    </tr>
                  ) : (
                    evaluationPage.rows.map((item, idx) => (
                      <tr key={`${item.time}-${item.ip}-${idx}`}>
                        <td>
                          <span className={`${styles.monoText} ${styles.cellMuted}`}>{formatIsoTs(item.time)}</span>
                        </td>
                        <td>
                          <div className={styles.ipCell}>
                            <span className={styles.monoText}>{item.ip}</span>
                            <CopyButton value={item.ip} iconOnly variant="plain" label={`复制 ${item.ip}`} />
                          </div>
                        </td>
                        <td>
                          {item.error ? (
                            <span className={styles.fieldError}>{item.error}</span>
                          ) : (
                            <span className={`${styles.monoText} ${pageStyles.tabular}`}>
                              {formatPercent(item.automated)} / {formatPercent(item.credentialStuffing)} / {formatPercent(item.passwordGuessing)}
                            </span>
                          )}
                        </td>
                        <td className={styles.numCol}>
                          <span className={styles.monoText}>
                            {item.modelScore ?? "-"} / {item.ruleScore}
                          </span>
                        </td>
                        <td>
                          <Badge
                            tone={item.applied ? "danger" : item.mode === RiskModelMode.Enforce ? "warning" : "neutral"}
                            size="sm"
                          >
                            {item.mode === RiskModelMode.Enforce
                              ? item.applied
                                ? "已计入"
                                : "参与决策"
                              : "影子模式"}
                          </Badge>
                        </td>
                        <td>
                          {item.laterLoginSucceeded || item.laterChallengePassed ? (
                            <div className={styles.badgeList}>
                              {item.laterLoginSucceeded && <Badge tone="success" size="sm">登录成功</Badge>}
                              {item.laterChallengePassed && <Badge tone="info" size="sm">通过验证</Badge>}
                            </div>
                          ) : (
                            <span className={styles.cellMuted}>-</span>
                          )}
                        </td>
                        <td className={styles.numCol}>
                          <span className={styles.monoText}>{item.latencyMs} ms</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filteredEvaluations.length > 0 && (
              <div className={pageStyles.paginationRow}>
                <span className={pageStyles.paginationMeta}>
                  第 {(evaluationPage.current - 1) * PAGE_SIZE + 1}-{Math.min(evaluationPage.current * PAGE_SIZE, filteredEvaluations.length)} 条 / 共 {filteredEvaluations.length} 条
                </span>
                <Pagination page={evaluationPage.current} pageCount={evaluationPage.pageCount} onPageChange={evaluationPage.setPage} label="模型评估分页" />
              </div>
            )}
          </section>
        </TabsContent>
      </Tabs>

      <Dialog open={removeTarget !== null} onOpenChange={(open) => { if (!open && !removing) setRemoveTarget(null); }}>
        <DialogContent
          title="确认解除风控标签"
          description={
            dialogRemoveTarget
              ? `即将解除「${dialogRemoveTarget.subject}」的${TAG_KIND_LABELS[dialogRemoveTarget.kind] ?? dialogRemoveTarget.kind}标签`
              : undefined
          }
        >
          <p className={styles.confirmText}>
            解除后该对象将立即恢复正常访问判定，不会将其加入永久黑名单。
          </p>
          <div className={pageStyles.dialogFooter}>
            <Button type="button" variant="secondary" onClick={() => setRemoveTarget(null)} disabled={removing}>
              取消
            </Button>
            <Button type="button" variant="danger" onClick={handleConfirmRemoveTag} loading={removing}>
              确认解除
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Drawer open={rulesOpen} onOpenChange={setRulesOpen}>
        <DrawerContent
          title="风控判定规则与阈值"
          description="风险分由以下信号实时累加，随统计窗口滑动自动衰减。"
          side="right"
        >
          <div className={styles.drawerStack}>
            {!turnstileConfigured && usesTurnstile && (
              <Alert tone="warning" title="Turnstile 未配置">
                BotProtection 密钥缺失，相关验证档位已自动降级为加难的计算验证。
              </Alert>
            )}

            <section className={styles.drawerSection}>
              <h3 className={styles.drawerSectionTitle}>当前阈值配置</h3>
              {ruleRows.length > 0 ? (
                <div>
                  {ruleRows.map((rule) => (
                    <div key={rule.label} className={styles.ruleRow}>
                      <span className={styles.ruleLabel}>{rule.label}</span>
                      <span className={styles.ruleValue}>{rule.value}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.fieldHint}>暂未获取到阈值配置。</p>
              )}
            </section>

            <section className={styles.drawerSection}>
              <h3 className={styles.drawerSectionTitle}>累加信号规则</h3>
              <ul className={styles.signalList}>
                {SIGNALS.map((signal) => (
                  <li key={signal}>{signal}</li>
                ))}
              </ul>
            </section>

            <Alert tone="info" title="状态说明">
              风控状态保存在当前节点内存中，进程重启后自动清空；集群模式下每个节点独立统计。
            </Alert>
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
