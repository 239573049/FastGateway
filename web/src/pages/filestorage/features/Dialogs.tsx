import { Alert } from '@/components/arc/alert/alert';
import { Button } from '@/components/arc/button/button';
import { Dialog, DialogContent } from '@/components/arc/dialog/dialog';
import { useDrawerItem } from '@/components/arc/drawer/drawer';
import { Input } from '@/components/arc/input/input';
import { Textarea } from '@/components/arc/textarea/textarea';
import pageStyles from '@/styles/page.module.css';
import { dirname, type FsNode } from '../utils/path';

export interface CreateFolderDialogProps {
  open: boolean;
  targetPath?: string;
  value: string;
  loading: boolean;
  onValueChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
}

export function CreateFolderDialog({
  open,
  targetPath,
  value,
  loading,
  onValueChange,
  onOpenChange,
  onSubmit,
}: CreateFolderDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="新建文件夹"
        description={targetPath ? `目标目录：${targetPath}` : '未选择目标目录'}
      >
        <form
          className={pageStyles.formStack}
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <Input
            label="文件夹名称"
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            placeholder="例如：configs"
            autoFocus
          />
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={loading}>
              创建
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface CreateFileDialogProps {
  open: boolean;
  targetPath?: string;
  fileName: string;
  content: string;
  loading: boolean;
  onFileNameChange: (value: string) => void;
  onContentChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
}

export function CreateFileDialog({
  open,
  targetPath,
  fileName,
  content,
  loading,
  onFileNameChange,
  onContentChange,
  onOpenChange,
  onSubmit,
}: CreateFileDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="新建文件"
        description={targetPath ? `目标目录：${targetPath}` : '未选择目标目录'}
      >
        <form
          className={pageStyles.formStack}
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <Input
            label="文件名"
            value={fileName}
            onChange={(e) => onFileNameChange(e.target.value)}
            placeholder="例如：nginx.conf"
            autoFocus
          />
          <Textarea
            label="初始内容（可选）"
            value={content}
            onChange={(e) => onContentChange(e.target.value)}
            placeholder="留空则创建空文件"
            rows={6}
            className={pageStyles.mono}
          />
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={loading}>
              创建
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface RenameDialogProps {
  open: boolean;
  target: FsNode | null;
  value: string;
  loading: boolean;
  onValueChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
}

export function RenameDialog({
  open,
  target,
  value,
  loading,
  onValueChange,
  onOpenChange,
  onSubmit,
}: RenameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="重命名"
        description={target?.path ?? '未选择项目'}
      >
        <form
          className={pageStyles.formStack}
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <Input
            label="新名称"
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            placeholder="请输入新名称"
            autoFocus
          />
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={loading}>
              确定
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ZipDialogProps {
  open: boolean;
  target: FsNode | null;
  value: string;
  loading: boolean;
  onValueChange: (value: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
}

export function ZipDialog({
  open,
  target,
  value,
  loading,
  onValueChange,
  onOpenChange,
  onSubmit,
}: ZipDialogProps) {
  const outputDir = target ? dirname(target.path) : '-';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="打包为 ZIP"
        description={
          target ? `源路径：${target.path} · 输出到：${outputDir}` : '未选择项目'
        }
      >
        <form
          className={pageStyles.formStack}
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          <Input
            label="ZIP 文件名"
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            placeholder="例如：archive.zip"
            autoFocus
          />
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" loading={loading}>
              开始打包
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ConfirmState {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'warning' | 'danger' | 'info';
  alertTitle?: string;
}

export interface ConfirmDialogProps {
  state: ConfirmState | null;
  onResolve: (confirmed: boolean) => void;
}

export function ConfirmDialog({ state, onResolve }: ConfirmDialogProps) {
  const displayState = useDrawerItem(state);
  const isDanger = displayState?.tone === 'danger';
  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) onResolve(false);
      }}
    >
      <DialogContent title={displayState?.title ?? '确认操作'}>
        <div className={pageStyles.formStack}>
          {displayState?.alertTitle ? (
            <Alert tone={displayState.tone ?? 'warning'} title={displayState.alertTitle}>
              {displayState.description}
            </Alert>
          ) : (
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              {displayState?.description}
            </p>
          )}
          <div className={pageStyles.dialogFooter}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onResolve(false)}
            >
              {displayState?.cancelLabel ?? '取消'}
            </Button>
            <Button
              type="button"
              variant={isDanger ? 'danger' : 'primary'}
              onClick={() => onResolve(true)}
            >
              {displayState?.confirmLabel ?? '确定'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
