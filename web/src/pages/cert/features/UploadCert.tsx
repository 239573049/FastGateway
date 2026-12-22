import { useEffect, useState, type FormEvent } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { FileDropzone } from "@/components/arc/file-dropzone/file-dropzone";
import { Input } from "@/components/arc/input/input";
import { PasswordField } from "@/components/arc/password-field/password-field";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { UploadCert } from "@/services/CertService";
import pageStyles from "@/styles/page.module.css";
import { message } from "@/utils/toast";
import styles from "../cert.module.css";

type CertFileFormat = "pfx" | "pem";

interface UploadCertDialogProps {
    open: boolean;
    editItem?: { id: string; domain: string } | null;
    onClose: () => void;
    onUploaded: () => void;
}

const FORMAT_OPTIONS = [
    { value: "pfx", label: "PFX / P12" },
    { value: "pem", label: "PEM / CRT + KEY" },
];

export default function UploadCertDialog({
    open,
    editItem,
    onClose,
    onUploaded,
}: UploadCertDialogProps) {
    const [domain, setDomain] = useState("");
    const [certType, setCertType] = useState<CertFileFormat>("pfx");
    const [password, setPassword] = useState("");
    const [certFile, setCertFile] = useState<File | null>(null);
    const [keyFile, setKeyFile] = useState<File | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [resetSeed, setResetSeed] = useState(0);

    useEffect(() => {
        if (open) {
            setDomain(editItem?.domain ?? "");
            setCertType("pfx");
            setPassword("");
            setCertFile(null);
            setKeyFile(null);
            setError(null);
            setSubmitting(false);
            setResetSeed((prev) => prev + 1);
        }
    }, [open, editItem]);

    const handleFormatChange = (next: string) => {
        const format: CertFileFormat = next === "pem" ? "pem" : "pfx";
        if (format === certType) return;
        setCertType(format);
        setCertFile(null);
        setKeyFile(null);
        setError(null);
        setResetSeed((prev) => prev + 1);
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (submitting) return;

        const trimmedDomain = domain.trim();
        if (!trimmedDomain) {
            setError("请输入证书绑定的域名。");
            return;
        }
        if (!certFile) {
            setError(
                certType === "pem"
                    ? "请上传证书文件（.pem、.crt 或 .cer）。"
                    : "请上传证书文件（.pfx 或 .p12）。"
            );
            return;
        }
        if (certType === "pem" && !keyFile) {
            setError("PEM / CRT 格式需要同时上传私钥文件（.key 或 .pem）。");
            return;
        }

        const formData = new FormData();
        if (editItem?.id) formData.append("id", editItem.id);
        formData.append("domain", trimmedDomain);
        formData.append("certType", certType);
        formData.append("file", certFile);
        if (certType === "pem" && keyFile) {
            formData.append("keyFile", keyFile);
        }
        if (certType === "pfx") {
            formData.append("password", password);
        }

        setError(null);
        setSubmitting(true);
        try {
            const res = await UploadCert(formData);
            if (res && res.success === false) {
                setError(res.message || "上传证书失败，请检查文件格式与密码。");
                return;
            }
            message.success(editItem ? "证书已更新" : "证书上传成功");
            onUploaded();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : "上传证书失败，请检查文件格式与密码。";
            setError(msg);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
            <DialogContent
                title={editItem ? "重新上传证书" : "上传自定义证书"}
                description={
                    editItem
                        ? "上传新证书文件以替换当前域名正在使用的自定义证书。"
                        : "支持上传 PFX / P12 或 PEM / CRT + KEY 格式的现有 TLS 证书。"
                }
                className={styles.dialogWide}
            >
                <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
                    {error ? (
                        <Alert tone="danger" title="无法上传">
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
                        disabled={Boolean(editItem)}
                        description={
                            editItem
                                ? "替换已有证书时域名已锁定。"
                                : "作为 SNI 匹配主机名，请与证书 SAN 保持一致。"
                        }
                        required
                    />

                    <div className={styles.fieldGroup}>
                        <span className={styles.fieldLabel}>证书格式</span>
                        <SegmentedControl
                            label="证书格式"
                            options={FORMAT_OPTIONS}
                            value={certType}
                            onValueChange={handleFormatChange}
                            fullWidth
                        />
                    </div>

                    <div className={styles.fieldGroup}>
                        <span className={styles.fieldLabel}>
                            {certType === "pem"
                                ? "证书文件（.pem / .crt / .cer）"
                                : "证书文件（.pfx / .p12）"}
                        </span>
                        <FileDropzone
                            key={`cert-${resetSeed}-${certType}`}
                            accept={certType === "pem" ? ".pem,.crt,.cer" : ".pfx,.p12"}
                            multiple={false}
                            maxFiles={1}
                            label={certType === "pem" ? "选择证书文件" : "选择 PFX / P12 文件"}
                            description="拖拽文件至此，或点击从本地选择"
                            dropLabel="释放以添加证书文件"
                            note={certType === "pem" ? "支持 .pem, .crt, .cer" : "支持 .pfx, .p12"}
                            onFilesChange={(files) => {
                                setCertFile(files[0] ?? null);
                                if (error) setError(null);
                            }}
                        />
                    </div>

                    {certType === "pem" ? (
                        <div className={styles.fieldGroup}>
                            <span className={styles.fieldLabel}>私钥文件（.key / .pem）</span>
                            <FileDropzone
                                key={`key-${resetSeed}`}
                                accept=".key,.pem"
                                multiple={false}
                                maxFiles={1}
                                label="选择私钥文件"
                                description="拖拽私钥文件至此，或点击从本地选择"
                                dropLabel="释放以添加私钥文件"
                                note="支持 .key, .pem"
                                onFilesChange={(files) => {
                                    setKeyFile(files[0] ?? null);
                                    if (error) setError(null);
                                }}
                            />
                        </div>
                    ) : (
                        <PasswordField
                            label="证书密码（可选）"
                            placeholder="若证书未设置密码可留空"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            messages={{
                                showPassword: "显示密码",
                                hidePassword: "隐藏密码",
                            }}
                        />
                    )}

                    <Alert tone="info" title="自动续期说明">
                        手动上传的自定义证书不会参与自动续期，请在临近过期前手动重新上传替换。
                    </Alert>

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
                            {editItem ? "确认替换" : "上传证书"}
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
