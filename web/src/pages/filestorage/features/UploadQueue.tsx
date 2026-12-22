import type { FC } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { Progress } from '@/components/arc/progress/progress';
import { Tooltip } from '@/components/arc/tooltip/tooltip';
import type { UploadStatus, UploadTask } from '../hooks/useUpload';
import { formatFileSize } from '../utils/path';
import styles from './UploadQueue.module.css';

function statusMeta(task: UploadTask): { label: string; tone: BadgeTone } {
  const map: Record<UploadStatus, { label: string; tone: BadgeTone }> = {
    pending: { label: '排队中', tone: 'neutral' },
    uploading: { label: '上传中', tone: 'info' },
    merging: { label: '合并中', tone: 'warning' },
    success: { label: '已完成', tone: 'success' },
    canceled: { label: '已取消', tone: 'neutral' },
    error: { label: '失败', tone: 'danger' },
  };
  return map[task.status];
}

function detailText(task: UploadTask): string {
  switch (task.status) {
    case 'uploading':
      return task.totalChunks > 1
        ? `${task.uploadedChunks}/${task.totalChunks} 片`
        : formatFileSize(task.size);
    case 'merging':
      return '合并分片';
    case 'success':
      return formatFileSize(task.size);
    case 'pending':
      return formatFileSize(task.size);
    default:
      return formatFileSize(task.size);
  }
}

export type UploadQueueProps = {
  tasks: UploadTask[];
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onClear: () => void;
};

/**
 * Persistent bottom upload queue inside the left file-tree pane.
 */
export const UploadQueue: FC<UploadQueueProps> = ({
  tasks,
  onCancel,
  onRetry,
  onClear,
}) => {
  if (tasks.length === 0) return null;

  const finishedCount = tasks.filter(
    (t) => t.status === 'success' || t.status === 'canceled',
  ).length;

  return (
    <section className={styles.queue} aria-label="上传队列">
      <div className={styles.header}>
        <span className={styles.title}>上传队列 ({tasks.length})</span>
        {finishedCount > 0 && (
          <Button variant="ghost" size="sm" onClick={onClear}>
            <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
            清除已完成
          </Button>
        )}
      </div>

      <div className={styles.list}>
        {tasks.map((task) => {
          const active =
            task.status === 'pending' ||
            task.status === 'uploading' ||
            task.status === 'merging';
          const badge = statusMeta(task);

          return (
            <div key={task.id} className={styles.row}>
              <div className={styles.rowTop}>
                <span className={styles.name} title={task.fileName}>
                  {task.fileName}
                </span>
                <Badge tone={badge.tone} size="sm" dot>
                  {badge.label}
                </Badge>
                <div className={styles.actions}>
                  {active && (
                    <Tooltip content={task.status === 'merging' ? '正在合并分片' : '取消上传'}>
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        disabled={task.status === 'merging'}
                        aria-label={`取消上传 ${task.fileName}`}
                        onClick={() => onCancel(task.id)}
                      >
                        <X size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  )}
                  {(task.status === 'error' || task.status === 'canceled') && (
                    <Tooltip content="重新上传">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label={`重新上传 ${task.fileName}`}
                        onClick={() => onRetry(task.id)}
                      >
                        <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  )}
                </div>
              </div>

              {active ? (
                <Progress
                  value={task.progress}
                  max={100}
                  label={detailText(task)}
                  showValue
                />
              ) : (
                <span className={styles.meta}>{detailText(task)}</span>
              )}

              {task.error && <p className={styles.error}>{task.error}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
};
