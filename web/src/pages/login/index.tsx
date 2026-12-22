import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { PasswordField } from "@/components/arc/password-field/password-field";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { ThemeSwitch } from "@/components/arc/theme-switch/theme-switch";
import { useTheme } from "@/components/theme-context";
import SliderCaptcha from "@/components/SliderCaptcha";
import TurnstileWidget from "@/components/TurnstileWidget";
import {
  Auth,
  getAdminChallengeConfig,
  type BotChallengeConfig,
  type PowChallenge,
  type PowSolution,
} from "@/services/AuthorizationService";
import { solvePow } from "@/utils/pow";
import styles from "./login.module.css";

const isPowChallenge = (data: unknown): data is PowChallenge =>
  typeof data === "object" && data !== null && "challenge" in data && "difficulty" in data;

const LoginPage = () => {
  const navigate = useNavigate();
  const { resolvedTheme, setTheme } = useTheme();

  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [challengeConfig, setChallengeConfig] = useState<BotChallengeConfig | null>(null);
  const [challengeConfigLoading, setChallengeConfigLoading] = useState(true);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const [sliderTicket, setSliderTicket] = useState<string | null>(null);
  const [sliderKey, setSliderKey] = useState(0);

  const sliderRequired = Boolean(challengeConfig?.sliderEnabled);
  const turnstileMisconfigured = Boolean(
    challengeConfig?.enabled && (!challengeConfig.configured || !challengeConfig.siteKey)
  );
  const isDev = import.meta.env.DEV;

  useEffect(() => {
    let disposed = false;
    getAdminChallengeConfig()
      .then((response) => {
        if (!disposed) setChallengeConfig(response.success ? response.data : null);
      })
      .catch(() => {
        if (!disposed) setChallengeConfig(null);
      })
      .finally(() => {
        if (!disposed) setChallengeConfigLoading(false);
      });

    return () => {
      disposed = true;
    };
  }, []);

  const resetChallenges = () => {
    setTurnstileToken(null);
    if (challengeConfig?.enabled) {
      setTurnstileKey((key) => key + 1);
    }
    if (sliderRequired) {
      setSliderTicket(null);
      setSliderKey((key) => key + 1);
    }
  };

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    if (!password) {
      setErrorMessage("请输入管理员密码");
      return;
    }
    if (sliderRequired && !sliderTicket) {
      setErrorMessage("请先完成滑块拼图验证");
      return;
    }
    if (challengeConfig?.enabled && !turnstileToken) {
      setErrorMessage("请先完成 Cloudflare 人机验证");
      return;
    }

    setLoading(true);
    try {
      let response = await Auth(password, turnstileToken, null, sliderTicket);

      const challenge = isPowChallenge(response.data) ? response.data : null;
      if (!response.success && challenge) {
        setVerifying(true);
        const solution: PowSolution = {
          state: challenge.state,
          solution: await solvePow(challenge.challenge, challenge.difficulty),
        };
        setVerifying(false);
        response = await Auth(password, turnstileToken, solution, sliderTicket);
      }

      if (response.success && typeof response.data === "string") {
        localStorage.setItem("token", response.data);
        navigate("/dashboard", { replace: true });
        return;
      }

      resetChallenges();
      setErrorMessage(response.message || "密码不正确或验证未通过，请重试");
    } catch (error) {
      resetChallenges();
      setErrorMessage(
        error instanceof Error && error.message ? error.message : "登录失败，请检查网络后重试"
      );
    } finally {
      setVerifying(false);
      setLoading(false);
    }
  };

  return (
    <div className={styles.shell}>
      <div className={styles.backdrop} aria-hidden="true" />

      <div className={styles.topControls}>
        {isDev && (
          <Badge tone="warning" size="sm">
            开发模式
          </Badge>
        )}
        <ThemeSwitch
          theme={resolvedTheme}
          iconOnly
          label={resolvedTheme === "dark" ? "切换到浅色外观" : "切换到深色外观"}
          onThemeChange={(next) => setTheme(next)}
        />
      </div>

      <main className={styles.card}>
        <div className={styles.brandHeader}>
          <div className={styles.brandRow}>
            <span className={styles.brandMark} aria-hidden="true">
              <ShieldCheck size={18} strokeWidth={1.75} />
            </span>
            <span className={styles.brandName}>FastGateway</span>
          </div>
          <h1 className={styles.title}>登录控制台</h1>
          <p className={styles.subtitle}>输入管理员密码以管理网关路由、证书与安全策略。</p>
        </div>

        <form onSubmit={handleLogin} className={styles.form} noValidate>
          <PasswordField
            label="管理员密码"
            placeholder="请输入管理员密码"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            autoComplete="current-password"
            autoFocus
            disabled={loading}
            messages={{ showPassword: "显示密码", hidePassword: "隐藏密码" }}
          />

          {challengeConfigLoading && (
            <div className={styles.challengeBlock} aria-busy="true">
              <Skeleton lines={2} label="正在加载验证配置" />
            </div>
          )}

          {!challengeConfigLoading && sliderRequired && (
            <div className={styles.challengeBlock}>
              <span className={styles.challengeLabel}>安全验证</span>
              <SliderCaptcha
                key={sliderKey}
                onTicket={(ticket) => {
                  setSliderTicket(ticket);
                  if (ticket && errorMessage) setErrorMessage(null);
                }}
                disabled={loading}
              />
            </div>
          )}

          {!challengeConfigLoading &&
            challengeConfig?.enabled &&
            challengeConfig.configured &&
            challengeConfig.siteKey && (
              <div className={styles.challengeBlock}>
                <span className={styles.challengeLabel}>人机验证</span>
                <TurnstileWidget
                  key={turnstileKey}
                  siteKey={challengeConfig.siteKey}
                  onToken={(token) => {
                    setTurnstileToken(token);
                    if (token && errorMessage) setErrorMessage(null);
                  }}
                  onError={() => setErrorMessage("人机验证加载失败，请刷新页面后重试")}
                />
                <p className={styles.challengeHint}>登录前需要完成 Cloudflare 人机验证。</p>
              </div>
            )}

          {turnstileMisconfigured && (
            <Alert tone="warning" title="人机验证配置不完整">
              服务端已启用 Turnstile 验证，但未配置有效的 SiteKey 或密钥，请联系管理员检查配置。
            </Alert>
          )}

          {verifying && (
            <Alert tone="info" title="正在完成安全计算">
              检测到登录频率较高，系统正在后台执行工作量证明验证，请稍候。
            </Alert>
          )}

          {errorMessage && (
            <Alert tone="danger" title="无法登录">
              {errorMessage}
            </Alert>
          )}

          <Button
            type="submit"
            size="lg"
            loading={loading}
            disabled={loading || challengeConfigLoading || turnstileMisconfigured}
            className={styles.submitBtn}
          >
            {verifying ? "正在安全验证" : loading ? "正在登录" : "登录控制台"}
          </Button>
        </form>

        <p className={styles.footerNote}>
          仅限授权管理员访问。如需重置管理员密码，请在服务端更新 PASSWORD 环境变量并重启网关。
        </p>
      </main>
    </div>
  );
};

export default LoginPage;
