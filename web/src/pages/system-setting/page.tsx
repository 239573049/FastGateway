import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import pageStyles from "@/styles/page.module.css";
import AdminLoginProtectionCard from "./features/AdminLoginProtectionCard";
import LogRetentionCard from "./features/LogRetentionCard";
import OriginSettingsCard from "./features/OriginSettingsCard";
import PeerAccelerationSettingsCard from "./features/PeerAccelerationSettingsCard";
import RiskModelProviderCard from "./features/RiskModelProviderCard";
import RiskSettingsCard from "./features/RiskSettingsCard";
import styles from "./system-setting.module.css";

export default function SystemSettingPage() {
  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <div className={pageStyles.titleGroup}>
          <h1 className={pageStyles.title}>系统设置</h1>
          <p className={pageStyles.subtitle}>
            管理日志保留、跨域来源、登录安全、AI 风控模型以及 FG-Link 节点间加速配置。
          </p>
        </div>
      </header>

      <Tabs defaultValue="general" className={styles.tabsWrap}>
        <TabsList>
          <TabsTrigger value="general">常规配置</TabsTrigger>
          <TabsTrigger value="security">登录安全</TabsTrigger>
          <TabsTrigger value="ai-risk">AI 风控与威胁扫描</TabsTrigger>
          <TabsTrigger value="peer">节点加速</TabsTrigger>
        </TabsList>

        <TabsContent value="general" forceMount className={styles.tabPanel}>
          <LogRetentionCard />
          <OriginSettingsCard />
        </TabsContent>

        <TabsContent value="security" forceMount className={styles.tabPanel}>
          <AdminLoginProtectionCard />
          <RiskSettingsCard />
        </TabsContent>

        <TabsContent value="ai-risk" forceMount className={styles.tabPanel}>
          <RiskModelProviderCard />
        </TabsContent>

        <TabsContent value="peer" forceMount className={styles.tabPanel}>
          <PeerAccelerationSettingsCard />
        </TabsContent>
      </Tabs>
    </div>
  );
}
