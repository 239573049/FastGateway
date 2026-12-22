import { useEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Input } from "@/components/arc/input/input";
import { Switch } from "@/components/arc/switch/switch";
import { CreateCert } from "@/services/CertService";
import pageStyles from "@/styles/page.module.css";
import { message } from "@/utils/toast";
import { isWildcardDomain } from "../types";
import styles from "../cert.module.css";

interface CreateCertDialogProps {
    open: boolean;
    onClose: () => void;
    onCreated: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function CreateCertDialog({
    open,
    onClose,
    onCreated,
}: CreateCertDialogProps) {
    const [domain, setDomain] = useState("");
    const [email, setEmail] = useState("");
    const [autoRenew, setAutoRenew] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (open) {
            setDomain("");
            setEmail("");
            setAutoRenew(true);
            setError(null);
            setSubmitting(false);
        }
    }, [open]);

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (submitting) return;

        const trimmedDomain = domain.trim();
        const trimmedEmail = email.trim();

        if (!trimmedDomain) {
            setError("请输入域名（如 example.com 或 *.example.com）。");
            return;
        }
        if (!trimmedEmail) {
            setError("请输入通知邮箱地址。");
            return;
        }
        if (!EMAIL_RE.test(trimmedEmail)) {
            setError("邮箱格式不正确，请检查后重试。");
            return;
        }

        setError(null);
        setSubmitting(true);
        try {
            const res = await CreateCert({
                domain: trimmedDomain,
                email: trimmedEmail,
                autoRenew,
            });
            if (res && res.success === false) {
                setError(res.message || "创建证书失败，请稍后重试。");
                return;
            }
            message.success("已创建证书配置");
            onCreated();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : "创建证书失败，请稍后重试。";
            setError(msg);
        } finally {
            setSubmitting(false);
        }
    };

    const isWildcard = isWildcardDomain(domain);

    return (
        <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
            <DialogContent
                title="申请证书"
                description="添加域名与通知邮箱配置，保存后可在列表中发起 HTTP-01 或 DNS-01 签发。"
                className={styles.dialogMedium}
            >
                <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
                    {error ? (
                        <Alert tone="danger" title="无法提交">
                            {error}
                        </Alert>
                    ) : null}

                    <Input
                        label="证书域名"
                        placeholder="example.com 或 *.example.com"
                        value={domain}
                        onChange={(e) => {
                            setDomain(e.target.value);
                            if (error) setError(null);
                        }}
                        description="泛域名（*.example.com）仅支持通过 DNS-01 验证签发。"
                        autoFocus
                        required
                    />

                    {isWildcard ? (
                        <Alert tone="info" title="泛域名证书提示">
                            泛域名证书需通过手动 DNS-01 添加 TXT 记录完成验证，不支持 HTTP-01 自动续期。
                        </Alert>
                    ) : null}

                    <Input
                        label="通知邮箱"
                        type="email"
                        placeholder="ops@example.com"
                        value={email}
                        onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError(null);
                        }}
                        description="用于 ACME 账户注册及证书到期通知。"
                        required
                    />

                    <div className={styles.switchCard}>
                        <div className={styles.switchMeta}>
                            <span className={styles.switchTitle}>自动续期</span>
                            <p className={styles.switchHint}>
                                开启后系统将在证书临期时自动尝试续签（仅适用于 HTTP-01 证书）。
                            </p>
                        </div>
                        <Switch
                            checked={autoRenew}
                            onCheckedChange={setAutoRenew}
                            aria-label="自动续期"
                        />
                    </div>

                    <div className={pageStyles.dialogFooter}>
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={onClose}
                            disabled={submitting}
                        >
                            取消
                        </Button>
                        <Button type="submit" variant="primary" loading={submitting}>
                            创建配置
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
