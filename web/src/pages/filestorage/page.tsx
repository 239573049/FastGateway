import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  FileArchive,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Info,
  Loader2,
  PackageOpen,
  PanelLeftClose,
  PanelLeftOpen,
  PencilLine,
  RefreshCw,
  Save,
  Scissors,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import {
  oneDark,
  oneLight,
} from 'react-syntax-highlighter/dist/esm/styles/prism';

import { Alert } from '@/components/arc/alert/alert';
import { Badge } from '@/components/arc/badge/badge';
import { Breadcrumb, type BreadcrumbItem } from '@/components/arc/breadcrumb/breadcrumb';
import { Button } from '@/components/arc/button/button';
import type { ContextMenuItem } from '@/components/arc/context-menu/context-menu';
import contextMenuStyles from '@/components/arc/context-menu/context-menu.module.css';
import { CopyButton } from '@/components/arc/copy-button/copy-button';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { SearchField } from '@/components/arc/search-field/search-field';
import SegmentedControl from '@/components/arc/segmented-control/segmented-control';
import { Skeleton } from '@/components/arc/skeleton/skeleton';
import { Textarea } from '@/components/arc/textarea/textarea';
import { Tooltip } from '@/components/arc/tooltip/tooltip';
import { useTheme } from '@/components/theme-context';
import {
  copyFile,
  createDirectory,
  createFile,
  createZipFromPath,
  deleteFile,
  getDirectory,
  getDrives,
  getFileContent,
  moveFile,
  renameFile,
  saveFileContent,
  unzipFiles,
  type DriveInfo,
} from '@/services/FileStorageService';
import { toast } from '@/utils/toast';
import {
  ConfirmDialog,
  CreateFileDialog,
  CreateFolderDialog,
  RenameDialog,
  ZipDialog,
  type ConfirmState,
} from './features/Dialogs';
import { PropertyDrawer } from './features/Property';
import { UploadQueue } from './features/UploadQueue';
import { useUpload } from './hooks/useUpload';
import { downloadToDisk } from './utils/download';
import {
  MAX_OPEN_BYTES,
  buildPathSegments,
  dirname,
  errMessage,
  filterTreeNodes,
  findNodeByPath,
  formatDateTime,
  formatFileSize,
  iconFromFileName,
  isPathEqualOrUnder,
  isZipNode,
  joinPath,
  languageFromExtension,
  normalizeExtension,
  replacePathPrefix,
  toChildren,
  updateNodeByPath,
  type BusyOp,
  type ClipboardEntry,
  type FsNode,
  type OpenTab,
} from './utils/path';
import styles from './page.module.css';

const DEFAULT_SIDEBAR_WIDTH = 304;
const MIN_SIDEBAR_WIDTH = 240;
const MAX_SIDEBAR_WIDTH = 520;

const EDITOR_MODES = [
  { value: 'view', label: '预览' },
  { value: 'edit', label: '编辑' },
];

type PrismStyle = Record<string, CSSProperties>;

function buildSyntaxStyle(resolvedTheme: 'light' | 'dark'): PrismStyle {
  const base = (resolvedTheme === 'dark' ? oneDark : oneLight) as PrismStyle;
  const preKey = 'pre[class*="language-"]';
  const codeKey = 'code[class*="language-"]';
  return {
    ...base,
    [preKey]: {
      ...(base[preKey] ?? {}),
      background: 'transparent',
      margin: 0,
    },
    [codeKey]: {
      ...(base[codeKey] ?? {}),
      background: 'transparent',
    },
  };
}

function isLocalFileDrag(event: ReactDragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || target.isContentEditable;
}

const FileStoragePage = () => {
  const { resolvedTheme } = useTheme();
  const syntaxStyle = useMemo(
    () => buildSyntaxStyle(resolvedTheme),
    [resolvedTheme],
  );

  const [tree, setTree] = useState<FsNode[]>([]);
  const [openFolders, setOpenFolders] = useState<string[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [loadingDrives, setLoadingDrives] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');

  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [resizing, setResizing] = useState(false);

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');

  const [renameOpen, setRenameOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameTarget, setRenameTarget] = useState<FsNode | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [clipboard, setClipboard] = useState<ClipboardEntry | null>(null);
  const [pasting, setPasting] = useState(false);

  const [zipOpen, setZipOpen] = useState(false);
  const [zipTarget, setZipTarget] = useState<FsNode | null>(null);
  const [zipName, setZipName] = useState('');
  const [busyOp, setBusyOp] = useState<BusyOp>(null);

  const [propertyOpen, setPropertyOpen] = useState(false);
  const [propertyTarget, setPropertyTarget] = useState<FsNode | null>(null);

  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const [dropTargetPath, setDropTargetPath] = useState<string>('');

  const [ctxMenu, setCtxMenu] = useState<{
    node: FsNode;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement | null>(null);
  const ctxTriggerRef = useRef<HTMLElement | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadDirRef = useRef<{ path: string; drive: string } | null>(null);
  const dragStartRef = useRef<{ x: number; width: number } | null>(null);

  const askConfirm = useCallback((options: ConfirmState): Promise<boolean> => {
    return new Promise((resolve) => {
      if (confirmResolverRef.current) {
        confirmResolverRef.current(false);
      }
      confirmResolverRef.current = resolve;
      setConfirmState(options);
    });
  }, []);

  const resolveConfirm = useCallback((confirmed: boolean) => {
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmState(null);
    resolver?.(confirmed);
  }, []);

  useEffect(() => {
    return () => {
      confirmResolverRef.current?.(false);
      confirmResolverRef.current = null;
    };
  }, []);

  const selectedNode = useMemo(
    () => (selectedPath ? findNodeByPath(tree, selectedPath) ?? null : null),
    [tree, selectedPath],
  );

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [tabs, activeTabId],
  );

  const targetDirectory = useMemo(() => {
    const fallback = tree[0];
    if (!selectedNode) {
      if (!fallback) return null;
      return { path: fallback.path, drive: fallback.drive };
    }
    if (selectedNode.type === 'file') {
      return {
        path: dirname(selectedNode.path),
        drive: selectedNode.drive || fallback?.drive || '',
      };
    }
    return { path: selectedNode.path, drive: selectedNode.drive };
  }, [tree, selectedNode]);

  const activeDrive = useMemo(() => {
    if (selectedNode?.drive) return selectedNode.drive;
    return tree[0]?.drive ?? '';
  }, [selectedNode, tree]);

  const refreshDrives = useCallback(async () => {
    setLoadingDrives(true);
    try {
      const res = await getDrives();
      const drives = res?.data ?? [];

      const driveNodes: FsNode[] = drives.map((drive: DriveInfo) => ({
        type: 'drive',
        name: drive.name,
        path: drive.name,
        drive: drive.name,
        loadState: 'idle',
      }));

      setTree(driveNodes);
      setOpenFolders(driveNodes.length ? [driveNodes[0].path] : []);
      setSelectedPath(driveNodes.length ? driveNodes[0].path : '');
    } catch (error) {
      toast.error('获取盘符失败', errMessage(error));
      setTree([]);
      setOpenFolders([]);
      setSelectedPath('');
    } finally {
      setLoadingDrives(false);
    }
  }, []);

  const loadFolderChildren = useCallback(async (node: FsNode, force = false) => {
    if (node.type === 'file') return;
    if (!force && node.loadState && node.loadState !== 'idle') return;

    setTree((prev) =>
      updateNodeByPath(prev, node.path, (n) => ({
        ...n,
        loadState: 'loading',
        error: undefined,
      })),
    );

    try {
      const res = await getDirectory(node.path, node.drive);
      if (!res?.success) {
        throw new Error(res?.message || '加载目录失败');
      }

      const listing = res.data ?? { directories: [], files: [] };
      const children = toChildren(listing);

      setTree((prev) =>
        updateNodeByPath(prev, node.path, (n) => ({
          ...n,
          children,
          loadState: 'loaded',
          error: undefined,
        })),
      );
    } catch (error) {
      setTree((prev) =>
        updateNodeByPath(prev, node.path, (n) => ({
          ...n,
          loadState: 'error',
          error: errMessage(error),
        })),
      );
    }
  }, []);

  const refreshDirectoryNode = useCallback(
    (path: string) => {
      const node = findNodeByPath(tree, path);
      if (node && node.type !== 'file') {
        setOpenFolders((prev) => (prev.includes(path) ? prev : [...prev, path]));
        void loadFolderChildren(node, true);
        return;
      }

      if (tree.length === 0) {
        void refreshDrives();
      }
    },
    [tree, loadFolderChildren, refreshDrives],
  );

  const toggleFolder = useCallback((node: FsNode) => {
    setSelectedPath(node.path);
    setOpenFolders((prev) =>
      prev.includes(node.path)
        ? prev.filter((p) => p !== node.path)
        : [...prev, node.path],
    );
  }, []);

  const openProperties = useCallback((node: FsNode) => {
    setPropertyTarget(node);
    setPropertyOpen(true);
  }, []);

  const openFile = useCallback(
    async (node: FsNode) => {
      if (node.type !== 'file') return;

      setSelectedPath(node.path);

      if (typeof node.size === 'number' && node.size > MAX_OPEN_BYTES) {
        toast.error('文件超过 5MB，无法在线打开');
        return;
      }

      const extension =
        normalizeExtension(node.extension) ||
        normalizeExtension(node.name.includes('.') ? `.${node.name.split('.').pop()}` : '');
      const language = languageFromExtension(extension);

      const existing = tabs.find((t) => t.id === node.path);
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }

      const tab: OpenTab = {
        id: node.path,
        title: node.name,
        path: node.path,
        drive: node.drive,
        extension: extension || undefined,
        size: node.size,
        lastWriteTime: node.lastWriteTime,
        language,
        content: '',
        draft: '',
        loadState: 'loading',
        mode: 'view',
        isDirty: false,
        saving: false,
      };

      setTabs((prev) => (prev.some((t) => t.id === tab.id) ? prev : [...prev, tab]));
      setActiveTabId(tab.id);

      try {
        const res = await getFileContent(node.path, node.drive);
        if (!res?.success) {
          throw new Error(res?.message || '读取文件失败');
        }

        const content = res.data?.content ?? '';
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  content,
                  draft: content,
                  loadState: 'loaded',
                  mode: 'view',
                  isDirty: false,
                }
              : t,
          ),
        );
      } catch (error) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  loadState: 'error',
                  error: errMessage(error),
                }
              : t,
          ),
        );
      }
    },
    [tabs],
  );

  const closeTab = useCallback(
    async (tabId: string) => {
      const closing = tabs.find((t) => t.id === tabId);
      if (!closing) return;

      if (closing.isDirty) {
        const ok = await askConfirm({
          title: '放弃未保存的修改？',
          alertTitle: `“${closing.title}” 存在未保存的修改`,
          description: '关闭此标签页将丢失当前未保存的内容，确定继续吗？',
          confirmLabel: '放弃并关闭',
          cancelLabel: '继续编辑',
          tone: 'warning',
        });
        if (!ok) return;
      }

      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const nextTabs = prev.filter((t) => t.id !== tabId);
        setActiveTabId((current) => {
          if (current !== tabId) return current;
          if (nextTabs.length === 0) return '';
          const nextIndex = Math.min(idx, nextTabs.length - 1);
          return nextTabs[nextIndex].id;
        });
        return nextTabs;
      });
    },
    [tabs, askConfirm],
  );

  const setTabMode = useCallback((tabId: string, mode: OpenTab['mode']) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, mode } : t)));
  }, []);

  const discardTabChanges = useCallback(
    async (tabId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab || !tab.isDirty) return;

      const ok = await askConfirm({
        title: '撤销未保存的修改？',
        description: `确定将 “${tab.title}” 恢复为上次保存的内容吗？`,
        confirmLabel: '放弃修改',
        tone: 'warning',
      });
      if (!ok) return;

      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? { ...t, draft: t.content, isDirty: false, mode: 'view' }
            : t,
        ),
      );
    },
    [tabs, askConfirm],
  );

  const updateTabDraft = useCallback((tabId: string, draft: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId ? { ...t, draft, isDirty: draft !== t.content } : t,
      ),
    );
  }, []);

  const saveTab = useCallback(
    async (tabId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      if (!tab || tab.loadState !== 'loaded' || !tab.isDirty || tab.saving) return;

      const nextSize = new Blob([tab.draft]).size;
      if (nextSize > MAX_OPEN_BYTES) {
        toast.error('内容超过 5MB，无法保存');
        return;
      }

      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, saving: true } : t)),
      );

      try {
        const res = await saveFileContent(tab.path, tab.drive, tab.draft);
        if (!res?.success) throw new Error(res?.message || '保存失败');

        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  content: t.draft,
                  size: nextSize,
                  isDirty: false,
                  saving: false,
                }
              : t,
          ),
        );
        toast.success('保存成功', tab.title);
      } catch (error) {
        setTabs((prev) =>
          prev.map((t) => (t.id === tabId ? { ...t, saving: false } : t)),
        );
        toast.error('保存失败', errMessage(error));
      }
    },
    [tabs],
  );

  const openCreateFolder = useCallback(() => {
    setNewFolderName('');
    setCreateFolderOpen(true);
  }, []);

  const openCreateFile = useCallback(() => {
    setNewFileName('');
    setNewFileContent('');
    setCreateFileOpen(true);
  }, []);

  const openRename = useCallback((node: FsNode) => {
    if (node.type === 'drive') return;
    setRenameTarget(node);
    setRenameValue(node.name);
    setRenameOpen(true);
  }, []);

  const handleRename = useCallback(async () => {
    if (!renameTarget || renameTarget.type === 'drive' || renaming) return;

    const newName = renameValue.trim();
    if (!newName) {
      toast.error('请输入新名称');
      return;
    }
    if (newName === renameTarget.name) {
      setRenameOpen(false);
      setRenameTarget(null);
      return;
    }

    setRenaming(true);
    const oldPath = renameTarget.path;
    const parentPath = dirname(oldPath);
    const newPath = joinPath(parentPath, newName);

    try {
      const res = await renameFile(oldPath, renameTarget.drive, newName);
      if (!res?.success) throw new Error(res?.message || '重命名失败');

      setTabs((prev) =>
        prev.map((t) => {
          if (renameTarget.type === 'file') {
            if (t.path !== oldPath) return t;
            const extension = normalizeExtension(
              newName.includes('.') ? `.${newName.split('.').pop()}` : '',
            );
            return {
              ...t,
              id: newPath,
              title: newName,
              path: newPath,
              extension: extension || undefined,
              language: languageFromExtension(extension),
            };
          }

          if (!isPathEqualOrUnder(t.path, oldPath)) return t;
          const updatedPath = replacePathPrefix(t.path, oldPath, newPath);
          return { ...t, id: updatedPath, path: updatedPath };
        }),
      );

      setActiveTabId((current) => replacePathPrefix(current, oldPath, newPath));
      setOpenFolders((prev) => prev.map((p) => replacePathPrefix(p, oldPath, newPath)));
      setSelectedPath((prev) => replacePathPrefix(prev, oldPath, newPath));

      refreshDirectoryNode(parentPath);
      toast.success('重命名成功', newName);
      setRenameOpen(false);
      setRenameTarget(null);
    } catch (error) {
      toast.error('重命名失败', errMessage(error));
    } finally {
      setRenaming(false);
    }
  }, [renameTarget, renameValue, renaming, refreshDirectoryNode]);

  const handleDelete = useCallback(
    async (node: FsNode) => {
      if (node.type === 'drive') return;

      const affectedTabs = tabs.filter((t) => isPathEqualOrUnder(t.path, node.path));
      const dirtyCount = affectedTabs.filter((t) => t.isDirty).length;
      const label = node.type === 'directory' ? '文件夹' : '文件';

      const ok = await askConfirm({
        title: `删除${label}`,
        alertTitle: `确定删除${label} “${node.name}” 吗？`,
        description:
          node.type === 'directory'
            ? '文件夹内的全部内容将被永久删除，无法恢复。'
            : '删除后无法恢复，请谨慎操作。',
        confirmLabel: '确认删除',
        tone: 'danger',
      });
      if (!ok) return;

      if (dirtyCount > 0) {
        const okDirty = await askConfirm({
          title: '存在未保存的修改',
          alertTitle: `有 ${dirtyCount} 个打开的文件包含未保存内容`,
          description: '继续删除将丢失这些修改，确定继续吗？',
          confirmLabel: '仍然删除',
          tone: 'danger',
        });
        if (!okDirty) return;
      }

      try {
        const res = await deleteFile(node.path, node.drive);
        if (!res?.success) throw new Error(res?.message || '删除失败');

        const parentPath = dirname(node.path);

        if (node.type === 'directory') {
          setOpenFolders((prev) => prev.filter((p) => !isPathEqualOrUnder(p, node.path)));
          setSelectedPath((prev) =>
            isPathEqualOrUnder(prev, node.path) ? parentPath : prev,
          );
        } else {
          setSelectedPath((prev) => (prev === node.path ? parentPath : prev));
        }

        setTabs((prev) => {
          const nextTabs = prev.filter((t) => !isPathEqualOrUnder(t.path, node.path));
          setActiveTabId((current) => {
            if (!current) return '';
            if (nextTabs.some((t) => t.id === current)) return current;
            return nextTabs[0]?.id ?? '';
          });
          return nextTabs;
        });

        refreshDirectoryNode(parentPath);
        toast.success('删除成功', node.name);
      } catch (error) {
        toast.error('删除失败', errMessage(error));
      }
    },
    [tabs, askConfirm, refreshDirectoryNode],
  );

  const resolveDirectory = useCallback(
    (node?: FsNode | null): { path: string; drive: string } | null => {
      if (!node) return targetDirectory;
      if (node.type === 'file') return { path: dirname(node.path), drive: node.drive };
      return { path: node.path, drive: node.drive };
    },
    [targetDirectory],
  );

  const { tasks: uploadTasks, enqueue, cancelTask, retryTask, clearFinished } = useUpload({
    onFileDone: (task) => refreshDirectoryNode(task.targetPath),
  });

  const pickFilesFor = useCallback((dir: { path: string; drive: string } | null) => {
    if (!dir) {
      toast.error('请先选择一个目录');
      return;
    }
    pendingUploadDirRef.current = dir;
    fileInputRef.current?.click();
  }, []);

  const onFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const dir = pendingUploadDirRef.current ?? targetDirectory;
      const files = Array.from(event.target.files ?? []);
      event.target.value = '';
      pendingUploadDirRef.current = null;
      if (!dir || files.length === 0) return;
      enqueue(files, dir.path, dir.drive);
    },
    [enqueue, targetDirectory],
  );

  const handleDownload = useCallback(async (node: FsNode) => {
    if (node.type !== 'file') return;
    try {
      await downloadToDisk(node.path, node.drive, node.name);
    } catch (error) {
      toast.error('下载失败', errMessage(error));
    }
  }, []);

  const openZipDialog = useCallback((node: FsNode) => {
    if (node.type === 'drive') return;
    setZipTarget(node);
    setZipName(
      node.type === 'directory'
        ? `${node.name}.zip`
        : `${node.name.replace(/\.[^.]+$/, '') || node.name}.zip`,
    );
    setZipOpen(true);
  }, []);

  const handleCreateZip = useCallback(async () => {
    if (!zipTarget || busyOp) return;

    const name = zipName.trim();
    if (!name) {
      toast.error('请输入 ZIP 文件名');
      return;
    }

    const finalName = /\.zip$/i.test(name) ? name : `${name}.zip`;
    const outputDir = dirname(zipTarget.path);

    try {
      const listing = await getDirectory(outputDir, zipTarget.drive);
      const exists = (listing?.data?.files ?? []).some((f) => f.name === finalName);
      if (exists) {
        const ok = await askConfirm({
          title: '覆盖已有压缩包？',
          alertTitle: `“${finalName}” 已存在`,
          description: '继续打包将覆盖同级目录中的同名文件，确定继续吗？',
          confirmLabel: '覆盖并打包',
          tone: 'warning',
        });
        if (!ok) return;
      }
    } catch {
      // Let backend report directory errors
    }

    setBusyOp('zip');
    setZipOpen(false);
    const toastId = toast.loading(`正在打包 “${zipTarget.name}”`, '大目录可能需要较长时间');
    try {
      const res = await createZipFromPath(zipTarget.path, zipTarget.drive, finalName);
      if (!res?.success) throw new Error(res?.message || '打包失败');
      toast.update(toastId, {
        type: 'success',
        title: `已生成 ${finalName}`,
        description: undefined,
      });
      refreshDirectoryNode(outputDir);
    } catch (error) {
      toast.update(toastId, {
        type: 'error',
        title: '打包失败',
        description: errMessage(error),
      });
    } finally {
      setBusyOp(null);
    }
  }, [zipTarget, zipName, busyOp, askConfirm, refreshDirectoryNode]);

  const handleUnzip = useCallback(
    async (node: FsNode) => {
      if (node.type !== 'file' || busyOp) return;

      const outputName = node.name.replace(/\.zip$/i, '');
      const ok = await askConfirm({
        title: '解压压缩包',
        alertTitle: `将解压到 “${outputName}” 目录`,
        description: '如果该目录已存在，其中的全部内容将被删除后覆盖，确定继续吗？',
        confirmLabel: '确认解压',
        tone: 'warning',
      });
      if (!ok) return;

      const parent = dirname(node.path);
      setBusyOp('unzip');
      const toastId = toast.loading(`正在解压 “${node.name}”`);
      try {
        const res = await unzipFiles(node.path, node.drive);
        if (!res?.success) throw new Error(res?.message || '解压失败');
        toast.update(toastId, {
          type: 'success',
          title: `已解压到 ${outputName}`,
          description: undefined,
        });
        refreshDirectoryNode(parent);
      } catch (error) {
        toast.update(toastId, {
          type: 'error',
          title: '解压失败',
          description: errMessage(error),
        });
      } finally {
        setBusyOp(null);
      }
    },
    [busyOp, askConfirm, refreshDirectoryNode],
  );

  const handlePaste = useCallback(
    async (dir: { path: string; drive: string } | null) => {
      if (!clipboard || !dir || pasting) return;
      const { mode, node: source } = clipboard;

      if (source.drive !== dir.drive) {
        toast.error('暂不支持跨盘符的复制或移动');
        return;
      }

      const targetPath = joinPath(dir.path, source.name);

      if (targetPath === source.path) {
        if (mode === 'cut') {
          setClipboard(null);
          return;
        }
        toast.error('目标目录与源目录相同，请先重命名或换个目录');
        return;
      }

      if (source.type === 'directory' && isPathEqualOrUnder(dir.path, source.path)) {
        toast.error('不能把文件夹粘贴到它自己或其子目录中');
        return;
      }

      setPasting(true);
      try {
        let conflict = false;
        try {
          const listing = await getDirectory(dir.path, dir.drive);
          const entries = [
            ...(listing?.data?.directories ?? []),
            ...(listing?.data?.files ?? []),
          ];
          conflict = entries.some((x) => x.name === source.name);
        } catch {
          // Let backend report errors
        }

        if (conflict) {
          const label = source.type === 'directory' ? '文件夹' : '文件';
          const ok = await askConfirm({
            title: '目标已存在',
            alertTitle: `已存在同名${label} “${source.name}”`,
            description: '继续粘贴将覆盖目标目录中的现有内容，确定继续吗？',
            confirmLabel: '覆盖并粘贴',
            tone: 'warning',
          });
          if (!ok) return;

          if (mode === 'cut') {
            const delRes = await deleteFile(targetPath, dir.drive);
            if (!delRes?.success) {
              toast.error('覆盖失败', delRes?.message || '无法删除目标项');
              return;
            }
          }
        }

        const res =
          mode === 'copy'
            ? await copyFile(source.path, targetPath, dir.drive)
            : await moveFile(source.path, targetPath, dir.drive);
        if (!res?.success) throw new Error(res?.message || '粘贴失败');

        if (mode === 'cut') {
          setTabs((prev) =>
            prev.map((t) =>
              isPathEqualOrUnder(t.path, source.path)
                ? {
                    ...t,
                    id: replacePathPrefix(t.path, source.path, targetPath),
                    path: replacePathPrefix(t.path, source.path, targetPath),
                  }
                : t,
            ),
          );
          setActiveTabId((current) => replacePathPrefix(current, source.path, targetPath));
          setOpenFolders((prev) =>
            prev.map((p) => replacePathPrefix(p, source.path, targetPath)),
          );
          setSelectedPath((prev) => replacePathPrefix(prev, source.path, targetPath));

          refreshDirectoryNode(dirname(source.path));
          setClipboard(null);
        }

        refreshDirectoryNode(dir.path);
        toast.success(mode === 'copy' ? '复制成功' : '移动成功', source.name);
      } catch (error) {
        toast.error('粘贴失败', errMessage(error));
      } finally {
        setPasting(false);
      }
    },
    [clipboard, pasting, askConfirm, refreshDirectoryNode],
  );

  // Global dragover/drop prevention so dropped files never navigate the browser tab
  useEffect(() => {
    const prevent = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const dropFilesInto = useCallback(
    (event: ReactDragEvent, dir: { path: string; drive: string } | null) => {
      const items = Array.from(event.dataTransfer.items ?? []);
      const entries = items.map((item) => item.webkitGetAsEntry?.() ?? null);
      const files = Array.from(event.dataTransfer.files ?? []);

      const hasDirectory = entries.some((entry) => entry?.isDirectory);
      const uploadable =
        entries.length === files.length
          ? files.filter((_, i) => entries[i]?.isFile !== false)
          : files;

      if (hasDirectory) {
        toast.error('暂不支持拖拽文件夹上传，请先压缩为 zip');
      }
      if (uploadable.length === 0 || !dir) return;

      enqueue(uploadable, dir.path, dir.drive);
    },
    [enqueue],
  );

  const onNodeDragOver = useCallback((event: ReactDragEvent, node: FsNode) => {
    if (node.type === 'file' || !isLocalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDropTargetPath((prev) => (prev === node.path ? prev : node.path));
  }, []);

  const onNodeDragLeave = useCallback((event: ReactDragEvent, node: FsNode) => {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setDropTargetPath((prev) => (prev === node.path ? '' : prev));
  }, []);

  const onNodeDrop = useCallback(
    (event: ReactDragEvent, node: FsNode) => {
      if (node.type === 'file' || !isLocalFileDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setDropTargetPath('');
      setSelectedPath(node.path);
      setOpenFolders((prev) => (prev.includes(node.path) ? prev : [...prev, node.path]));
      dropFilesInto(event, { path: node.path, drive: node.drive });
    },
    [dropFilesInto],
  );

  const onPanelDragOver = useCallback((event: ReactDragEvent) => {
    if (!isLocalFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const onPanelDrop = useCallback(
    (event: ReactDragEvent) => {
      if (!isLocalFileDrag(event)) return;
      event.preventDefault();
      setDropTargetPath('');
      dropFilesInto(event, targetDirectory);
    },
    [dropFilesInto, targetDirectory],
  );

  const handleCreateFolder = useCallback(async () => {
    if (!targetDirectory) {
      toast.error('没有可用目标目录');
      return;
    }
    const name = newFolderName.trim();
    if (!name) {
      toast.error('请输入文件夹名称');
      return;
    }
    if (creatingFolder) return;

    setCreatingFolder(true);
    try {
      const res = await createDirectory(targetDirectory.path, targetDirectory.drive, name);
      if (!res?.success) throw new Error(res?.message || '创建失败');

      toast.success('文件夹创建成功', name);
      setCreateFolderOpen(false);
      setNewFolderName('');
      refreshDirectoryNode(targetDirectory.path);
    } catch (error) {
      toast.error('创建失败', errMessage(error));
    } finally {
      setCreatingFolder(false);
    }
  }, [targetDirectory, newFolderName, creatingFolder, refreshDirectoryNode]);

  const handleCreateFile = useCallback(async () => {
    if (!targetDirectory) {
      toast.error('没有可用目标目录');
      return;
    }
    const name = newFileName.trim();
    if (!name) {
      toast.error('请输入文件名');
      return;
    }
    if (creatingFile) return;

    setCreatingFile(true);
    try {
      const res = await createFile(
        targetDirectory.path,
        targetDirectory.drive,
        name,
        newFileContent,
      );
      if (!res?.success) throw new Error(res?.message || '创建失败');

      toast.success('文件创建成功', name);
      setCreateFileOpen(false);
      setNewFileName('');
      setNewFileContent('');
      refreshDirectoryNode(targetDirectory.path);
    } catch (error) {
      toast.error('创建失败', errMessage(error));
    } finally {
      setCreatingFile(false);
    }
  }, [targetDirectory, newFileName, newFileContent, creatingFile, refreshDirectoryNode]);

  const onTreeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (isEditableElement(event.target)) return;
      if (!selectedNode) return;

      const isMod = event.ctrlKey || event.metaKey;

      if (event.key === 'F2' && selectedNode.type !== 'drive') {
        event.preventDefault();
        openRename(selectedNode);
        return;
      }

      if (event.key === 'Delete' && selectedNode.type !== 'drive') {
        event.preventDefault();
        void handleDelete(selectedNode);
        return;
      }

      if (isMod && event.key.toLowerCase() === 'c' && selectedNode.type !== 'drive') {
        event.preventDefault();
        setClipboard({ mode: 'copy', node: selectedNode });
        toast.info('已复制到剪贴板', selectedNode.name);
        return;
      }

      if (isMod && event.key.toLowerCase() === 'x' && selectedNode.type !== 'drive') {
        event.preventDefault();
        setClipboard({ mode: 'cut', node: selectedNode });
        toast.info('已剪切到剪贴板', selectedNode.name);
        return;
      }

      if (isMod && event.key.toLowerCase() === 'v' && clipboard) {
        event.preventDefault();
        void handlePaste(resolveDirectory(selectedNode));
      }
    },
    [selectedNode, clipboard, openRename, handleDelete, handlePaste, resolveDirectory],
  );

  // Split pane resizer
  const onResizerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      dragStartRef.current = { x: event.clientX, width: sidebarWidth };
      setResizing(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [sidebarWidth],
  );

  const onResizerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragStartRef.current) return;
      const delta = event.clientX - dragStartRef.current.x;
      const next = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, dragStartRef.current.width + delta),
      );
      setSidebarWidth(next);
    },
    [],
  );

  const onResizerPointerUp = useCallback(() => {
    dragStartRef.current = null;
    setResizing(false);
  }, []);

  const onResizerKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 24;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSidebarWidth((prev) => Math.max(MIN_SIDEBAR_WIDTH, prev - step));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSidebarWidth((prev) => Math.min(MAX_SIDEBAR_WIDTH, prev + step));
    }
  }, []);

  useEffect(() => {
    void refreshDrives();
  }, [refreshDrives]);

  useEffect(() => {
    if (!openFolders.length) return;
    for (const folderPath of openFolders) {
      const node = findNodeByPath(tree, folderPath);
      if (!node || node.type === 'file') continue;
      if (!node.loadState || node.loadState === 'idle') {
        void loadFolderChildren(node);
      }
    }
  }, [openFolders, tree, loadFolderChildren]);

  useEffect(() => {
    if (tabs.length === 0) return;
    if (tabs.some((t) => t.id === activeTabId)) return;
    setActiveTabId(tabs[0].id);
  }, [tabs, activeTabId]);

  const breadcrumbItems = useMemo<BreadcrumbItem[]>(() => {
    if (!selectedNode) {
      return activeDrive ? [{ label: activeDrive }] : [{ label: '根目录' }];
    }
    const segments = buildPathSegments(selectedNode.path, selectedNode.drive);
    return segments.map((seg, index) => {
      const isLast = index === segments.length - 1;
      if (isLast) return { label: seg.label };
      return {
        label: seg.label,
        onClick: () => {
          setSelectedPath(seg.path);
          setOpenFolders((prev) => (prev.includes(seg.path) ? prev : [...prev, seg.path]));
        },
      };
    });
  }, [selectedNode, activeDrive]);

  const filteredTree = useMemo(
    () => (searchQuery.trim() ? filterTreeNodes(tree, searchQuery) : tree),
    [tree, searchQuery],
  );

  const buildContextMenuItems = useCallback(
    (node: FsNode): ContextMenuItem[] => {
      const items: ContextMenuItem[] = [];
      const pasteDir = resolveDirectory(node);
      const canPaste = Boolean(
        clipboard && !pasting && pasteDir && pasteDir.drive === clipboard.node.drive,
      );

      if (node.type === 'file') {
        items.push({
          id: 'open',
          label: '打开',
          icon: <FileText size={15} strokeWidth={1.75} />,
          onSelect: () => void openFile(node),
        });
        items.push({
          id: 'download',
          label: '下载',
          icon: <Download size={15} strokeWidth={1.75} />,
          onSelect: () => void handleDownload(node),
        });
      }

      if (node.type !== 'file') {
        items.push({
          id: 'new-folder',
          label: '新建文件夹',
          icon: <FolderPlus size={15} strokeWidth={1.75} />,
          onSelect: () => {
            setSelectedPath(node.path);
            openCreateFolder();
          },
        });
        items.push({
          id: 'new-file',
          label: '新建文件',
          icon: <FilePlus size={15} strokeWidth={1.75} />,
          onSelect: () => {
            setSelectedPath(node.path);
            openCreateFile();
          },
        });
        items.push({
          id: 'upload',
          label: '上传文件',
          icon: <Upload size={15} strokeWidth={1.75} />,
          onSelect: () => {
            setSelectedPath(node.path);
            pickFilesFor({ path: node.path, drive: node.drive });
          },
        });
      }

      if (node.type !== 'drive') {
        items.push({
          id: 'copy',
          label: '复制',
          icon: <Copy size={15} strokeWidth={1.75} />,
          onSelect: () => {
            setClipboard({ mode: 'copy', node });
            toast.info('已复制到剪贴板', node.name);
          },
        });
        items.push({
          id: 'cut',
          label: '剪切',
          icon: <Scissors size={15} strokeWidth={1.75} />,
          onSelect: () => {
            setClipboard({ mode: 'cut', node });
            toast.info('已剪切到剪贴板', node.name);
          },
        });
      }

      items.push({
        id: 'paste',
        label: clipboard ? `粘贴 “${clipboard.node.name}”` : '粘贴',
        icon: <ClipboardPaste size={15} strokeWidth={1.75} />,
        disabled: !canPaste,
        onSelect: () => void handlePaste(pasteDir),
      });

      if (node.type !== 'drive') {
        items.push({
          id: 'zip',
          label: '打包为 ZIP',
          icon: <FileArchive size={15} strokeWidth={1.75} />,
          disabled: busyOp !== null,
          onSelect: () => openZipDialog(node),
        });
      }

      if (isZipNode(node)) {
        items.push({
          id: 'unzip',
          label: '解压到当前目录',
          icon: <PackageOpen size={15} strokeWidth={1.75} />,
          disabled: busyOp !== null,
          onSelect: () => void handleUnzip(node),
        });
      }

      items.push({
        id: 'property',
        label: '属性',
        icon: <Info size={15} strokeWidth={1.75} />,
        onSelect: () => openProperties(node),
      });

      if (node.type !== 'drive') {
        items.push({
          id: 'rename',
          label: '重命名',
          icon: <PencilLine size={15} strokeWidth={1.75} />,
          onSelect: () => openRename(node),
        });
      }

      items.push({
        id: 'refresh',
        label: '刷新',
        icon: <RefreshCw size={15} strokeWidth={1.75} />,
        onSelect: () =>
          refreshDirectoryNode(node.type === 'file' ? dirname(node.path) : node.path),
      });

      if (node.type !== 'drive') {
        items.push({
          id: 'delete',
          label: '删除',
          icon: <Trash2 size={15} strokeWidth={1.75} />,
          destructive: true,
          onSelect: () => void handleDelete(node),
        });
      }

      return items;
    },
    [
      clipboard,
      pasting,
      busyOp,
      resolveDirectory,
      openFile,
      handleDownload,
      openCreateFolder,
      openCreateFile,
      pickFilesFor,
      handlePaste,
      openZipDialog,
      handleUnzip,
      openProperties,
      openRename,
      refreshDirectoryNode,
      handleDelete,
    ],
  );

  const closeContextMenu = useCallback((restoreFocus = false) => {
    setCtxMenu(null);
    if (restoreFocus) {
      ctxTriggerRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const openContextMenuAt = useCallback(
    (node: FsNode, x: number, y: number, trigger: HTMLElement) => {
      ctxTriggerRef.current = trigger;
      setSelectedPath(node.path);
      const estW = 208;
      const estH = 300;
      const left = Math.max(8, Math.min(x, window.innerWidth - estW - 8));
      const top = Math.max(8, Math.min(y, window.innerHeight - estH - 8));
      setCtxMenu({ node, x, y, left, top });
    },
    [],
  );

  const handleRowContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>, node: FsNode) => {
      event.preventDefault();
      event.stopPropagation();
      openContextMenuAt(node, event.clientX, event.clientY, event.currentTarget);
    },
    [openContextMenuAt],
  );

  const handleRowContextMenuKey = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>, node: FsNode) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        openContextMenuAt(node, rect.left + 12, rect.bottom + 4, event.currentTarget);
        return true;
      }
      return false;
    },
    [openContextMenuAt],
  );

  useLayoutEffect(() => {
    const el = ctxMenuRef.current;
    if (!ctxMenu || !el) return;
    const left = Math.max(8, Math.min(ctxMenu.x, window.innerWidth - el.offsetWidth - 8));
    const top = Math.max(8, Math.min(ctxMenu.y, window.innerHeight - el.offsetHeight - 8));
    if (left !== ctxMenu.left || top !== ctxMenu.top) {
      setCtxMenu((prev) => (prev ? { ...prev, left, top } : null));
    }
  }, [ctxMenu]);

  useEffect(() => {
    if (!ctxMenu) return;
    ctxMenuRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true });

    const onPointerDown = (event: PointerEvent) => {
      if (!ctxMenuRef.current?.contains(event.target as Node)) {
        closeContextMenu(false);
      }
    };
    const onViewportChange = (event: Event) => {
      if (event.target instanceof Node && ctxMenuRef.current?.contains(event.target)) return;
      closeContextMenu(false);
    };

    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [ctxMenu, closeContextMenu]);

  const onCtxMenuKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const buttons = Array.from(
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
      );
      if (event.key === 'Escape') {
        event.preventDefault();
        closeContextMenu(true);
        return;
      }
      if (buttons.length === 0) return;
      const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      let nextIdx = -1;
      if (event.key === 'ArrowDown') nextIdx = (currentIdx + 1) % buttons.length;
      else if (event.key === 'ArrowUp')
        nextIdx = currentIdx <= 0 ? buttons.length - 1 : currentIdx - 1;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = buttons.length - 1;
      if (nextIdx >= 0) {
        event.preventDefault();
        buttons[nextIdx]?.focus({ preventScroll: true });
      }
    },
    [closeContextMenu],
  );

  const ctxMenuItems = useMemo(
    () => (ctxMenu ? buildContextMenuItems(ctxMenu.node) : []),
    [ctxMenu, buildContextMenuItems],
  );

  const renderTreeNodes = (nodes: FsNode[], depth: number) =>
    nodes.map((node) => {
      const isSelected = selectedPath === node.path;
      const isCut =
        clipboard?.mode === 'cut' && isPathEqualOrUnder(node.path, clipboard.node.path);
      const isDropTarget = dropTargetPath === node.path;
      const indent = depth * 14 + 8;

      if (node.type === 'file') {
        const Icon = iconFromFileName(node.name, node.extension);
        return (
          <div key={node.path} className={styles.treeRowWrap}>
            <button
              type="button"
              role="treeitem"
              aria-selected={isSelected}
              className={[
                styles.treeRow,
                isSelected ? styles.treeRowSelected : '',
                isCut ? styles.treeRowCut : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ paddingLeft: indent }}
              onClick={(e) => {
                e.stopPropagation();
                void openFile(node);
              }}
              onContextMenu={(e) => handleRowContextMenu(e, node)}
              onKeyDown={(e) => {
                if (handleRowContextMenuKey(e, node)) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  void openFile(node);
                }
              }}
            >
              <span className={styles.chevronPlaceholder} aria-hidden="true" />
              <span className={styles.nodeIcon} aria-hidden="true">
                <Icon size={15} strokeWidth={1.75} />
              </span>
              <span className={styles.nodeLabel} title={node.path}>
                {node.name}
              </span>
              {typeof node.size === 'number' && (
                <span className={styles.nodeMeta}>{formatFileSize(node.size)}</span>
              )}
            </button>
          </div>
        );
      }

      const isExpanded = searchQuery.trim()
        ? true
        : openFolders.includes(node.path);
      const isLoading = node.loadState === 'loading';
      const isError = node.loadState === 'error';
      const isLoaded = node.loadState === 'loaded';
      const FolderIcon =
        node.type === 'drive' ? HardDrive : isExpanded ? FolderOpen : Folder;

      return (
        <div key={node.path} role="treeitem" aria-expanded={isExpanded} aria-selected={isSelected}>
          <div
            className={[
              styles.treeRowWrap,
              isDropTarget ? styles.treeRowDropActive : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onDragOver={(e) => onNodeDragOver(e, node)}
            onDragLeave={(e) => onNodeDragLeave(e, node)}
            onDrop={(e) => onNodeDrop(e, node)}
          >
            <button
              type="button"
              className={[
                styles.treeRow,
                isSelected ? styles.treeRowSelected : '',
                isCut ? styles.treeRowCut : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ paddingLeft: indent }}
              onClick={(e) => {
                e.stopPropagation();
                toggleFolder(node);
              }}
              onContextMenu={(e) => handleRowContextMenu(e, node)}
              onKeyDown={(e) => {
                if (handleRowContextMenuKey(e, node)) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  toggleFolder(node);
                } else if (e.key === 'ArrowRight' && !isExpanded) {
                  e.preventDefault();
                  e.stopPropagation();
                  toggleFolder(node);
                } else if (e.key === 'ArrowLeft' && isExpanded) {
                  e.preventDefault();
                  e.stopPropagation();
                  toggleFolder(node);
                }
              }}
            >
              <span
                className={[
                  styles.chevron,
                  isExpanded ? styles.chevronOpen : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-hidden="true"
              >
                <ChevronRight size={14} strokeWidth={1.75} />
              </span>
              <span className={styles.nodeIcon} aria-hidden="true">
                <FolderIcon size={15} strokeWidth={1.75} />
              </span>
              <span className={styles.nodeLabel} title={node.path}>
                {node.name}
              </span>
            </button>
          </div>

          {isExpanded && (
            <div role="group">
              {isLoading && (
                <div className={styles.treeStatus} style={{ paddingLeft: indent + 20 }}>
                  <Loader2 size={13} strokeWidth={1.75} className={styles.spin} />
                  加载中...
                </div>
              )}

              {isError && (
                <div className={styles.treeError} style={{ paddingLeft: indent + 20 }}>
                  <span>加载失败：{node.error ?? '未知错误'}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void loadFolderChildren(node, true)}
                  >
                    重试
                  </Button>
                </div>
              )}

              {isLoaded && (!node.children || node.children.length === 0) && (
                <div className={styles.treeStatus} style={{ paddingLeft: indent + 20 }}>
                  空目录
                </div>
              )}

              {node.children && node.children.length > 0 && renderTreeNodes(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });

  const canPasteSelection = Boolean(
    clipboard && !pasting && targetDirectory && targetDirectory.drive === clipboard.node.drive,
  );

  const activeFileNode = useMemo(
    () => (activeTab ? findNodeByPath(tree, activeTab.path) ?? null : null),
    [tree, activeTab],
  );

  const workspaceStyle = sidebarCollapsed
    ? undefined
    : ({ '--fs-sidebar-width': `${sidebarWidth}px` } as CSSProperties);

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>文件管理</h1>
            {activeDrive && (
              <Badge
                tone="neutral"
                size="sm"
                icon={<HardDrive size={12} strokeWidth={1.75} />}
              >
                {activeDrive}
              </Badge>
            )}
          </div>
          <div className={styles.breadcrumbRow}>
            <Breadcrumb items={breadcrumbItems} ariaLabel="当前路径" />
          </div>
        </div>

        <div className={styles.topActions}>
          <Button
            variant="secondary"
            size="sm"
            disabled={!targetDirectory}
            onClick={openCreateFolder}
          >
            <FolderPlus size={15} strokeWidth={1.75} aria-hidden="true" />
            新建文件夹
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!targetDirectory}
            onClick={openCreateFile}
          >
            <FilePlus size={15} strokeWidth={1.75} aria-hidden="true" />
            新建文件
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!targetDirectory}
            onClick={() => pickFilesFor(targetDirectory)}
          >
            <Upload size={15} strokeWidth={1.75} aria-hidden="true" />
            上传文件
          </Button>
          <Tooltip content="刷新目录树">
            <Button
              variant="secondary"
              size="sm"
              iconOnly
              aria-label="刷新"
              disabled={loadingDrives}
              onClick={() => void refreshDrives()}
            >
              <RefreshCw
                size={15}
                strokeWidth={1.75}
                className={loadingDrives ? styles.spin : undefined}
                aria-hidden="true"
              />
            </Button>
          </Tooltip>
        </div>
      </header>

      <div
        className={[
          styles.workspace,
          sidebarCollapsed ? styles.workspaceCollapsed : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={workspaceStyle}
      >
        {!sidebarCollapsed && (
          <aside className={styles.sidebar} onKeyDown={onTreeKeyDown}>
            <div className={styles.sidebarHeader}>
              <span className={styles.sidebarTitle}>
                <HardDrive size={14} strokeWidth={1.75} aria-hidden="true" />
                文件目录
              </span>
              <Tooltip content="收起目录栏">
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label="收起目录栏"
                  onClick={() => setSidebarCollapsed(true)}
                >
                  <PanelLeftClose size={15} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </Tooltip>
            </div>

            <div className={`${styles.searchWrap} ${styles.srLabelField}`}>
              <SearchField
                label="筛选已加载文件"
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="筛选已加载文件或目录..."
              />
            </div>

            {selectedNode && (
              <div className={styles.contextBar} role="toolbar" aria-label="选中项操作">
                {selectedNode.type === 'file' && (
                  <>
                    <Tooltip content="打开文件">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="打开文件"
                        onClick={() => void openFile(selectedNode)}
                      >
                        <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="下载">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="下载"
                        onClick={() => void handleDownload(selectedNode)}
                      >
                        <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </>
                )}

                {selectedNode.type !== 'drive' && (
                  <>
                    <Tooltip content="重命名 (F2)">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="重命名"
                        onClick={() => openRename(selectedNode)}
                      >
                        <PencilLine size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="复制 (Ctrl+C)">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="复制"
                        onClick={() => {
                          setClipboard({ mode: 'copy', node: selectedNode });
                          toast.info('已复制到剪贴板', selectedNode.name);
                        }}
                      >
                        <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="剪切 (Ctrl+X)">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="剪切"
                        onClick={() => {
                          setClipboard({ mode: 'cut', node: selectedNode });
                          toast.info('已剪切到剪贴板', selectedNode.name);
                        }}
                      >
                        <Scissors size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </>
                )}

                <Tooltip content="粘贴 (Ctrl+V)">
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label="粘贴"
                    disabled={!canPasteSelection}
                    onClick={() => void handlePaste(resolveDirectory(selectedNode))}
                  >
                    <ClipboardPaste size={14} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </Tooltip>

                {selectedNode.type !== 'drive' && (
                  <>
                    <span className={styles.contextDivider} aria-hidden="true" />
                    <Tooltip content="打包为 ZIP">
                      <Button
                        variant="ghost"
                        size="sm"
                        iconOnly
                        aria-label="打包为 ZIP"
                        disabled={busyOp !== null}
                        onClick={() => openZipDialog(selectedNode)}
                      >
                        <FileArchive size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    {isZipNode(selectedNode) && (
                      <Tooltip content="解压到当前目录">
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label="解压"
                          disabled={busyOp !== null}
                          onClick={() => void handleUnzip(selectedNode)}
                        >
                          <PackageOpen size={14} strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    )}
                  </>
                )}

                <Tooltip content="属性">
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label="属性"
                    onClick={() => openProperties(selectedNode)}
                  >
                    <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </Tooltip>

                {selectedNode.type !== 'drive' && (
                  <Tooltip content="删除 (Delete)">
                    <Button
                      variant="ghost"
                      size="sm"
                      iconOnly
                      aria-label="删除"
                      onClick={() => void handleDelete(selectedNode)}
                    >
                      <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </Tooltip>
                )}
              </div>
            )}

            {clipboard && (
              <div className={styles.clipboardBanner}>
                <div className={styles.clipboardText}>
                  <Badge tone={clipboard.mode === 'cut' ? 'warning' : 'info'} size="sm">
                    {clipboard.mode === 'cut' ? '剪切' : '复制'}
                  </Badge>
                  <span className={styles.clipboardName} title={clipboard.node.path}>
                    {clipboard.node.name}
                  </span>
                </div>
                <Tooltip content="清空剪贴板">
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label="清空剪贴板"
                    onClick={() => setClipboard(null)}
                  >
                    <X size={13} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </Tooltip>
              </div>
            )}

            <div
              className={styles.treeScroll}
              onDragOver={onPanelDragOver}
              onDrop={onPanelDrop}
            >
              {loadingDrives ? (
                <div className={styles.treeSkeletonWrap}>
                  <Skeleton label="正在加载磁盘" lines={6} />
                </div>
              ) : filteredTree.length === 0 ? (
                <div className={styles.treeStatus}>
                  {searchQuery.trim() ? '没有匹配的文件或目录' : '暂无可用盘符'}
                </div>
              ) : (
                <div className={styles.treeList} role="tree" aria-label="文件目录">
                  {renderTreeNodes(filteredTree, 0)}
                </div>
              )}
            </div>

            <div className={styles.dropHint}>
              拖入本地文件可直接上传到对应目录（右键查看更多操作）
            </div>

            <UploadQueue
              tasks={uploadTasks}
              onCancel={cancelTask}
              onRetry={retryTask}
              onClear={clearFinished}
            />
          </aside>
        )}

        {!sidebarCollapsed && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="调整目录栏宽度"
            aria-valuenow={sidebarWidth}
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            className={[styles.resizer, resizing ? styles.resizerActive : '']
              .filter(Boolean)
              .join(' ')}
            onPointerDown={onResizerPointerDown}
            onPointerMove={onResizerPointerMove}
            onPointerUp={onResizerPointerUp}
            onPointerCancel={onResizerPointerUp}
            onKeyDown={onResizerKeyDown}
            onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          />
        )}

        <main className={styles.viewer}>
          {sidebarCollapsed && (
            <div className={styles.collapsedBar}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSidebarCollapsed(false)}
              >
                <PanelLeftOpen size={15} strokeWidth={1.75} aria-hidden="true" />
                展开目录
              </Button>
            </div>
          )}

          {tabs.length === 0 || !activeTab ? (
            <div className={styles.emptyCenter}>
              <EmptyState
                icon={<FileText size={24} strokeWidth={1.75} />}
                title="未打开任何文件"
                description="从左侧目录树选择文件以查看或编辑，支持多标签并行打开与语法高亮。"
                action={
                  <div className={styles.emptyActions}>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!targetDirectory}
                      onClick={() => pickFilesFor(targetDirectory)}
                    >
                      <Upload size={15} strokeWidth={1.75} aria-hidden="true" />
                      上传文件
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!targetDirectory}
                      onClick={openCreateFile}
                    >
                      <FilePlus size={15} strokeWidth={1.75} aria-hidden="true" />
                      新建文件
                    </Button>
                  </div>
                }
              />
            </div>
          ) : (
            <>
              <div className={styles.tabBar} role="tablist" aria-label="已打开的文件">
                {tabs.map((tab) => {
                  const Icon = iconFromFileName(tab.title, tab.extension);
                  const isActive = tab.id === activeTab.id;
                  return (
                    <div
                      key={tab.id}
                      className={[
                        styles.tabItem,
                        isActive ? styles.tabItemActive : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={styles.tabButton}
                        title={tab.path}
                        onClick={() => setActiveTabId(tab.id)}
                      >
                        <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
                        <span className={styles.tabTitle}>{tab.title}</span>
                        {tab.isDirty && (
                          <span
                            className={styles.dirtyDot}
                            aria-label="未保存"
                            title="未保存"
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        className={styles.tabClose}
                        aria-label={`关闭 ${tab.title}`}
                        onClick={() => void closeTab(tab.id)}
                      >
                        <X size={13} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className={styles.fileHeader}>
                <div className={styles.fileMeta}>
                  <div className={styles.fileTitleRow}>
                    <span className={styles.fileName}>{activeTab.title}</span>
                    {activeTab.isDirty && (
                      <Badge tone="warning" size="sm" dot>
                        未保存
                      </Badge>
                    )}
                    <Badge tone="neutral" size="sm">
                      {activeTab.language}
                    </Badge>
                  </div>
                  <div className={styles.filePathRow}>
                    <span className={styles.filePath} title={activeTab.path}>
                      {activeTab.path}
                    </span>
                    <CopyButton
                      value={activeTab.path}
                      label="复制路径"
                      iconOnly
                      variant="plain"
                    />
                    {typeof activeTab.size === 'number' && (
                      <span className={styles.fileStats}>
                        {formatFileSize(activeTab.size)}
                      </span>
                    )}
                    {activeTab.lastWriteTime && (
                      <span className={styles.fileStats}>
                        {formatDateTime(activeTab.lastWriteTime)}
                      </span>
                    )}
                  </div>
                </div>

                <div className={styles.fileActions}>
                  <SegmentedControl
                    label="编辑模式"
                    options={EDITOR_MODES}
                    value={activeTab.mode}
                    onValueChange={(value) => {
                      if (value === 'view' || value === 'edit') {
                        setTabMode(activeTab.id, value);
                      }
                    }}
                  />

                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!activeTab.isDirty || activeTab.saving || activeTab.loadState !== 'loaded'}
                    loading={activeTab.saving}
                    onClick={() => void saveTab(activeTab.id)}
                  >
                    <Save size={14} strokeWidth={1.75} aria-hidden="true" />
                    保存
                  </Button>

                  {activeTab.isDirty && (
                    <Tooltip content="放弃修改">
                      <Button
                        variant="secondary"
                        size="sm"
                        iconOnly
                        aria-label="放弃修改"
                        disabled={activeTab.saving}
                        onClick={() => void discardTabChanges(activeTab.id)}
                      >
                        <Undo2 size={14} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  )}

                  <Tooltip content="下载文件">
                    <Button
                      variant="secondary"
                      size="sm"
                      iconOnly
                      aria-label="下载文件"
                      onClick={() =>
                        void handleDownload({
                          type: 'file',
                          name: activeTab.title,
                          path: activeTab.path,
                          drive: activeTab.drive,
                        })
                      }
                    >
                      <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </Tooltip>

                  <Tooltip content="文件属性">
                    <Button
                      variant="secondary"
                      size="sm"
                      iconOnly
                      aria-label="文件属性"
                      onClick={() =>
                        openProperties(
                          activeFileNode ?? {
                            type: 'file',
                            name: activeTab.title,
                            path: activeTab.path,
                            drive: activeTab.drive,
                            extension: activeTab.extension,
                            size: activeTab.size,
                            lastWriteTime: activeTab.lastWriteTime,
                          },
                        )
                      }
                    >
                      <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </div>
              </div>

              <div className={styles.viewerContent}>
                {activeTab.loadState === 'loading' && (
                  <div className={styles.viewerState}>
                    <Skeleton label="正在读取文件内容" lines={8} />
                  </div>
                )}

                {activeTab.loadState === 'error' && (
                  <div className={styles.viewerState}>
                    <Alert tone="danger" title="读取文件失败">
                      {activeTab.error ?? '未知错误'}
                    </Alert>
                  </div>
                )}

                {activeTab.loadState === 'loaded' &&
                  (activeTab.mode === 'edit' ? (
                    <div className={`${styles.editorField} ${styles.srLabelField}`}>
                      <Textarea
                        label={`${activeTab.title} 编辑器`}
                        value={activeTab.draft}
                        onChange={(e) => updateTabDraft(activeTab.id, e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                            e.preventDefault();
                            void saveTab(activeTab.id);
                          }
                        }}
                        className={styles.editorTextarea}
                      />
                    </div>
                  ) : (
                    <div className={styles.syntaxWrap}>
                      <SyntaxHighlighter
                        language={activeTab.language}
                        style={syntaxStyle}
                        showLineNumbers
                        customStyle={{
                          margin: 0,
                          padding: '16px',
                          background: 'transparent',
                          minHeight: '100%',
                          fontSize: 'inherit',
                          lineHeight: 'inherit',
                        }}
                        codeTagProps={{
                          style: {
                            background: 'transparent',
                            fontFamily: 'var(--font-mono)',
                          },
                        }}
                        wrapLongLines
                      >
                        {activeTab.draft}
                      </SyntaxHighlighter>
                    </div>
                  ))}
              </div>
            </>
          )}
        </main>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className={styles.hiddenInput}
        onChange={onFileInputChange}
      />

      <CreateFolderDialog
        open={createFolderOpen}
        targetPath={targetDirectory?.path}
        value={newFolderName}
        loading={creatingFolder}
        onValueChange={setNewFolderName}
        onOpenChange={setCreateFolderOpen}
        onSubmit={() => void handleCreateFolder()}
      />

      <CreateFileDialog
        open={createFileOpen}
        targetPath={targetDirectory?.path}
        fileName={newFileName}
        content={newFileContent}
        loading={creatingFile}
        onFileNameChange={setNewFileName}
        onContentChange={setNewFileContent}
        onOpenChange={setCreateFileOpen}
        onSubmit={() => void handleCreateFile()}
      />

      <RenameDialog
        open={renameOpen}
        target={renameTarget}
        value={renameValue}
        loading={renaming}
        onValueChange={setRenameValue}
        onOpenChange={(open) => {
          setRenameOpen(open);
          if (!open) {
            setRenameTarget(null);
            setRenameValue('');
          }
        }}
        onSubmit={() => void handleRename()}
      />

      <ZipDialog
        open={zipOpen}
        target={zipTarget}
        value={zipName}
        loading={busyOp === 'zip'}
        onValueChange={setZipName}
        onOpenChange={(open) => {
          setZipOpen(open);
          if (!open) {
            setZipTarget(null);
            setZipName('');
          }
        }}
        onSubmit={() => void handleCreateZip()}
      />

      <PropertyDrawer
        open={propertyOpen}
        node={propertyTarget}
        onOpenChange={setPropertyOpen}
      />

      <ConfirmDialog state={confirmState} onResolve={resolveConfirm} />

      {ctxMenu &&
        createPortal(
          <div
            ref={ctxMenuRef}
            role="menu"
            aria-label={`${ctxMenu.node.name} 操作菜单`}
            tabIndex={-1}
            className={contextMenuStyles.menu}
            style={{ left: ctxMenu.left, top: ctxMenu.top }}
            onKeyDown={onCtxMenuKeyDown}
          >
            {ctxMenuItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                disabled={item.disabled}
                className={[
                  contextMenuStyles.item,
                  styles.ctxMenuItem,
                  item.destructive ? contextMenuStyles.destructive : '',
                  item.destructive ? styles.ctxMenuItemDanger : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => {
                  item.onSelect?.();
                  closeContextMenu(true);
                }}
              >
                <span className={contextMenuStyles.icon} aria-hidden="true">
                  {item.icon}
                </span>
                <span className={contextMenuStyles.label}>{item.label}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
};

export default FileStoragePage;
