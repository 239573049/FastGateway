import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { CopyButton } from "@/components/arc/copy-button/copy-button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Stepper, type StepperStep } from "@/components/arc/stepper/stepper";
import { PrepareCertDns, ValidateCertDns } from "@/services/CertService";
import pageStyles from "@/styles/page.module.css";
import { message } from "@/utils/toast";
import styles from "../cert.module.css";

interface DnsChallengeDialogProps {
    open: boolean;
    item: { id: string; domain: string } | null;
    onClose: () => void;
    onValidated: () => void;
}

interface DnsRecord {
    recordName: string;
    recordType: string;
    recordValue: string;
}

export default function DnsChallengeDialog({
    open,
    item,
    onClose,
    onValidated,
}: DnsChallengeDialogProps) {
    const [preparing, setPreparing] = useState(false);
    const [validating, setValidating] = useState(false);
    const [record, setRecord] = useState<DnsRecord | null>(null);
    const [prepareError, setPrepareError] = useState<string | null>(null);
    const [validateError, setValidateError] = useState<string | null>(null);
    const prepareSeqRef = useRef(0);
    const validateSeqRef = useRef(0);

    const prepare = useCallback(async () => {
        if (!item) return;
        const seq = ++prepareSeqRef.current;
        setPreparing(true);
        setPrepareError(null);
        setValidateError(null);
        setRecord(null);
        try {
            const res = await PrepareCertDns(item.id);
            if (seq !== prepareSeqRef.current) return;
            if (res?.success === false) {
                setPrepareError(res.message || "获取 DNS 验证记录失败，请重试。");
                return;
            }
            const next = res?.data as DnsRecord | undefined;
            if (!next?.recordName || !next?.recordValue) {
                setPrepareError("未返回有效的 TXT 验证记录，请重试。");
                return;
            }
            setRecord(next);
        } catch (err: unknown) {
            if (seq !== prepareSeqRef.current) return;
            const msg = err instanceof Error ? err.message : "获取 DNS 验证记录失败，请重试。";
            setPrepareError(msg);
        } finally {
            if (seq === prepareSeqRef.current) {
                setPreparing(false);
            }
        }
    }, [item]);

    useEffect(() => {
        if (!open) {
            prepareSeqRef.current += 1;
            validateSeqRef.current += 1;
            setPreparing(false);
            setValidating(false);
            setRecord(null);
            setPrepareError(null);
            setValidateError(null);
            return;
        }
        if (item) {
            validateSeqRef.current += 1;
            setValidating(false);
            prepare();
        }
    }, [open, item, prepare]);

    const handleValidate = async () => {
        if (!item || validating || !record) return;
        const seq = ++validateSeqRef.current;
        setValidating(true);
        setValidateError(null);
        try {
            const res = await ValidateCertDns(item.id);
            if (seq !== validateSeqRef.current) return;
            if (res?.success === false) {
                setValidateError(res.message || "DNS 验证失败，请确认 TXT 记录已生效后重试。");
                return;
            }
            message.success("证书签发成功");
            onValidated();
        } catch (err: unknown) {
            if (seq !== validateSeqRef.current) return;
            const msg =
                err instanceof Error
                    ? err.message
                    : "DNS 验证失败，请确认 TXT 记录已生效后重试。";
            setValidateError(msg);
        } finally {
            if (seq === validateSeqRef.current) {
                setValidating(false);
            }
        }
    };

    const currentStep = preparing || !record ? 0 : validating ? 2 : 1;

    const steps: StepperStep[] = [
        {
            id: "prepare",
            label: "获取 TXT 记录",
            description: "向 ACME 申请校验令牌",
            error: prepareError ?? undefined,
        },
        {
            id: "dns",
            label: "添加 DNS 解析",
            description: "在域名解析服务商添加 TXT 记录",
        },
        {
            id: "validate",
            label: "验证并签发",
            description: "校验生效并下载证书",
            error: validateError ?? undefined,
        },
    ];

    const recordRows = record
        ? [
              { label: "记录类型", value: record.recordType || "TXT" },
              { label: "主机记录", value: record.recordName },
              { label: "记录值", value: record.recordValue },
          ]
        : [];

    return (
        <Dialog open={open} onOpenChange={(next) => !next && !validating && onClose()}>
            <DialogContent
                title="DNS-01 验证签发"
                description="泛域名证书需要通过 DNS TXT 记录验证域名所有权。"
                className={styles.dialogWide}
            >
                <div className={styles.dialogBody}>
                    {item?.domain ? (
                        <div className={styles.summaryBox}>
                            <span className={styles.summaryLabel}>目标域名</span>
                            <span className={styles.summaryValue}>{item.domain}</span>
                        </div>
                    ) : null}

                    <Stepper
                        steps={steps}
                        current={currentStep}
                        label="DNS-01 验证步骤"
                        details="current"
                    />

                    {prepareError ? (
                        <Alert tone="danger" title="获取验证记录失败">
                            {prepareError}
                        </Alert>
                    ) : null}

                    {validateError ? (
                        <Alert tone="danger" title="验证并签发失败">
                            {validateError}
                        </Alert>
                    ) : null}

                    {preparing ? (
                        <Skeleton lines={3} label="正在获取 DNS 验证记录" />
                    ) : record ? (
                        <div className={styles.dnsRecords}>
                            {recordRows.map((row) => (
                                <div key={row.label} className={styles.dnsRow}>
                                    <span className={styles.filterLabel}>{row.label}</span>
                                    <div className={styles.dnsValueBox}>
                                        <code className={styles.dnsCode}>{row.value}</code>
                                        <CopyButton
                                            value={row.value}
                                            label={`复制${row.label}`}
                                            iconOnly
                                            variant="plain"
                                            onCopied={() => message.success(`已复制${row.label}`)}
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className={styles.dnsRetry}>
                            <Button type="button" variant="secondary" size="sm" onClick={prepare}>
                                <RefreshCw size={14} className={styles.iconInline} />
                                重新获取记录
                            </Button>
                        </div>
                    )}

                    <Alert tone="warning" title="传播与签发耗时提示">
                        DNS 记录全球生效通常需要数分钟，验证并签发过程可能持续 2 至 3 分钟，请勿在等待期间关闭弹窗。签发成功后，到期时需再次执行 DNS-01 验证续期。
                    </Alert>

                    <div className={pageStyles.dialogFooter}>
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={onClose}
                            disabled={validating}
                        >
                            取消
                        </Button>
                        <Button
                            type="button"
                            variant="primary"
                            onClick={handleValidate}
                            loading={validating}
                            disabled={preparing || !record}
                        >
                            验证并签发
                        </Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
