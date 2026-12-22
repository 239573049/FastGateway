import { useEffect, useState } from 'react';
import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Button } from '@/components/arc/button/button';
import { CopyButton } from '@/components/arc/copy-button/copy-button';
import { Drawer, DrawerContent, useDrawerItem } from '@/components/arc/drawer/drawer';
import { Skeleton } from '@/components/arc/skeleton/skeleton';
import { property } from '@/services/FileStorageService';
import { bytesToSize } from '@/utils/byte';
import { toast } from '@/utils/toast';
import { errMessage, formatDateTime, type FsNode } from '../utils/path';
import styles from './Property.module.css';

interface FilePropertyData {
  type?: 'File' | 'Directory' | string;
  name?: string;
  fullName?: string;
  extension?: string;
  length?: number;
  creationTime?: string;
  lastAccessTime?: string;
  lastWriteTime?: string;
}

export interface PropertyDrawerProps {
  open: boolean;
  node: FsNode | null;
  onOpenChange: (open: boolean) => void;
}

export function PropertyDrawer({ open, node, onOpenChange }: PropertyDrawerProps) {
  const displayNode = useDrawerItem(open ? node : null);
  const [data, setData] = useState<FilePropertyData | null>(null);
  const [loadedPath, setLoadedPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetPath = open ? node?.path ?? '' : '';

  useEffect(() => {
    if (!open || !targetPath.trim()) return;
    let active = true;
    setLoading(true);
    setError(null);
    setData(null);

    property(targetPath)
      .then((res) => {
        if (!active) return;
        if (res.success && res.data) {
          setData(res.data as FilePropertyData);
          setLoadedPath(targetPath);
        } else {
          const msg = res.message || '获取属性失败';
          setError(msg);
          setLoadedPath(targetPath);
          toast.error('获取属性失败', msg);
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = errMessage(err);
        setError(msg);
        setLoadedPath(targetPath);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, targetPath]);

  const isFile =
    data?.type === 'File' || (!data && displayNode?.type === 'file');
  const title = isFile ? '文件属性' : '文件夹属性';
  const fullPath = data?.fullName ?? displayNode?.path ?? '';
  const name = data?.name ?? displayNode?.name ?? '-';

  const attributes: Array<{ label: string; tone: 'neutral' | 'warning' | 'info' }> = [];
  if (displayNode?.isReadOnly) attributes.push({ label: '只读', tone: 'warning' });
  if (displayNode?.isHidden) attributes.push({ label: '隐藏', tone: 'neutral' });
  if (displayNode?.isSystem) attributes.push({ label: '系统', tone: 'info' });
  if (attributes.length === 0) attributes.push({ label: '常规', tone: 'neutral' });

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        title={title}
        description={displayNode ? `${displayNode.drive} 中的项目详情` : undefined}
        side="right"
      >
        <div className={styles.content}>
          {loading || (Boolean(targetPath) && loadedPath !== targetPath) ? (
            <Skeleton label="正在加载属性" lines={5} />
          ) : error ? (
            <Alert tone="danger" title="无法读取属性">
              {error}
            </Alert>
          ) : (
            <>
              <div className={styles.summary}>
                <div className={styles.summaryInfo}>
                  <div className={styles.nameRow}>
                    <h3 className={styles.itemName}>{name}</h3>
                    <Badge tone={isFile ? 'info' : 'neutral'} size="sm">
                      {isFile ? '文件' : '文件夹'}
                    </Badge>
                  </div>
                </div>
              </div>

              {fullPath && (
                <div className={styles.pathBlock}>
                  <p className={styles.pathText}>{fullPath}</p>
                  <CopyButton
                    value={fullPath}
                    label="复制路径"
                    iconOnly
                    variant="plain"
                  />
                </div>
              )}

              <dl className={styles.list}>
                <div className={styles.row}>
                  <dt className={styles.label}>名称</dt>
                  <dd className={styles.value}>{name}</dd>
                </div>

                {isFile && (
                  <>
                    <div className={styles.row}>
                      <dt className={styles.label}>扩展名</dt>
                      <dd className={`${styles.value} ${styles.mono}`}>
                        {data?.extension || displayNode?.extension || '无'}
                      </dd>
                    </div>
                    <div className={styles.row}>
                      <dt className={styles.label}>大小</dt>
                      <dd className={styles.value}>
                        {typeof data?.length === 'number'
                          ? bytesToSize(data.length)
                          : typeof displayNode?.size === 'number'
                            ? bytesToSize(displayNode.size)
                            : '-'}
                        {typeof (data?.length ?? displayNode?.size) === 'number' && (
                          <span className={styles.subValue}>
                            ({(data?.length ?? displayNode?.size ?? 0).toLocaleString()} 字节)
                          </span>
                        )}
                      </dd>
                    </div>
                  </>
                )}

                <div className={styles.row}>
                  <dt className={styles.label}>创建时间</dt>
                  <dd className={styles.value}>
                    {formatDateTime(data?.creationTime ?? displayNode?.creationTime)}
                  </dd>
                </div>

                <div className={styles.row}>
                  <dt className={styles.label}>修改时间</dt>
                  <dd className={styles.value}>
                    {formatDateTime(data?.lastWriteTime ?? displayNode?.lastWriteTime)}
                  </dd>
                </div>

                <div className={styles.row}>
                  <dt className={styles.label}>访问时间</dt>
                  <dd className={styles.value}>
                    {formatDateTime(data?.lastAccessTime ?? displayNode?.lastAccessTime)}
                  </dd>
                </div>

                <div className={styles.row}>
                  <dt className={styles.label}>属性</dt>
                  <dd className={styles.value}>
                    <div className={styles.attrs}>
                      {attributes.map((attr) => (
                        <Badge key={attr.label} tone={attr.tone} size="sm" outline>
                          {attr.label}
                        </Badge>
                      ))}
                    </div>
                  </dd>
                </div>
              </dl>
            </>
          )}

          <div className={styles.footer}>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

export default PropertyDrawer;
