import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileVideo,
  type LucideIcon,
} from 'lucide-react';
import type { DirectoryListing } from '@/services/FileStorageService';

export const MAX_OPEN_BYTES = 5 * 1024 * 1024;

export type NodeType = 'drive' | 'directory' | 'file';
export type LoadState = 'idle' | 'loading' | 'loaded' | 'error';

export type FsNode = {
  type: NodeType;
  name: string;
  path: string;
  drive: string;
  extension?: string;
  size?: number;
  creationTime?: string;
  lastAccessTime?: string;
  lastWriteTime?: string;
  isHidden?: boolean;
  isSystem?: boolean;
  isReadOnly?: boolean;
  loadState?: LoadState;
  error?: string;
  children?: FsNode[];
};

export type ClipboardEntry = {
  mode: 'copy' | 'cut';
  node: FsNode;
};

export type BusyOp = 'zip' | 'unzip' | null;

export type OpenTab = {
  id: string;
  title: string;
  path: string;
  drive: string;
  extension?: string;
  size?: number;
  lastWriteTime?: string;
  language: string;
  content: string;
  draft: string;
  loadState: LoadState;
  error?: string;
  mode: 'view' | 'edit';
  isDirty: boolean;
  saving: boolean;
};

export function errMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function normalizeExtension(extension?: string): string {
  if (!extension) return '';
  const ext = extension.trim().toLowerCase();
  if (!ext) return '';
  return ext.startsWith('.') ? ext : `.${ext}`;
}

export function languageFromExtension(extension?: string): string {
  const ext = normalizeExtension(extension);
  switch (ext) {
    case '.c':
    case '.h':
      return 'c';
    case '.cc':
    case '.cpp':
    case '.cxx':
    case '.hpp':
    case '.hxx':
      return 'cpp';
    case '.go':
      return 'go';
    case '.java':
      return 'java';
    case '.kt':
    case '.kts':
      return 'kotlin';
    case '.php':
      return 'php';
    case '.py':
      return 'python';
    case '.rb':
      return 'ruby';
    case '.rs':
      return 'rust';
    case '.ts':
      return 'typescript';
    case '.tsx':
      return 'tsx';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.jsx':
      return 'jsx';
    case '.json':
      return 'json';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.md':
    case '.markdown':
      return 'markdown';
    case '.css':
      return 'css';
    case '.scss':
      return 'scss';
    case '.html':
    case '.htm':
      return 'html';
    case '.xml':
      return 'xml';
    case '.sql':
      return 'sql';
    case '.cs':
      return 'csharp';
    case '.dockerfile':
      return 'docker';
    case '.toml':
      return 'toml';
    case '.sh':
      return 'bash';
    case '.ps1':
      return 'powershell';
    case '.ini':
    case '.env':
      return 'ini';
    default:
      return 'text';
  }
}

export function iconFromFileName(fileName: string, extension?: string): LucideIcon {
  const name = fileName.trim().toLowerCase();
  const ext =
    normalizeExtension(extension) ||
    normalizeExtension(name.includes('.') ? `.${name.split('.').pop()}` : '');

  if (name === 'dockerfile' || name.endsWith('.dockerfile')) return FileCode;
  if (name === 'makefile') return FileCode;
  if (name === 'license' || name.startsWith('license.')) return FileText;
  if (name === 'readme' || name.startsWith('readme.')) return FileText;
  if (name.startsWith('.')) return FileCode;

  if (!ext) return File;
  if (ext === '.json') return FileJson;

  if (['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.ico'].includes(ext)) {
    return FileImage;
  }
  if (['.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg'].includes(ext)) {
    return FileAudio;
  }
  if (['.mp4', '.mov', '.mkv', '.webm', '.avi'].includes(ext)) {
    return FileVideo;
  }
  if (['.zip', '.7z', '.rar', '.tar', '.gz', '.bz2'].includes(ext)) {
    return FileArchive;
  }
  if (['.csv', '.xls', '.xlsx'].includes(ext)) {
    return FileSpreadsheet;
  }
  if (['.pdf', '.doc', '.docx', '.rtf', '.odt', '.ppt', '.pptx', '.key'].includes(ext)) {
    return FileText;
  }
  if (
    [
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.vue',
      '.svelte',
      '.astro',
      '.go',
      '.py',
      '.java',
      '.kt',
      '.kts',
      '.rs',
      '.rb',
      '.php',
      '.c',
      '.h',
      '.cc',
      '.cpp',
      '.cxx',
      '.hpp',
      '.hxx',
      '.yml',
      '.yaml',
      '.toml',
      '.ini',
      '.env',
      '.config',
      '.conf',
      '.cfg',
      '.properties',
      '.gradle',
      '.csproj',
      '.sln',
      '.vbproj',
      '.fsproj',
      '.css',
      '.scss',
      '.less',
      '.html',
      '.htm',
      '.xml',
      '.cshtml',
      '.razor',
      '.csx',
      '.cs',
      '.sql',
      '.resx',
      '.props',
      '.targets',
      '.sh',
      '.ps1',
      '.bat',
      '.cmd',
      '.dockerfile',
    ].includes(ext)
  ) {
    return FileCode;
  }
  if (['.md', '.markdown', '.txt', '.log'].includes(ext)) {
    return FileText;
  }

  return File;
}

export function isZipNode(node?: FsNode | null): boolean {
  return node?.type === 'file' && /\.zip$/i.test(node.name);
}

export function dirname(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (idx === -1) return path;
  if (idx === 0) return '/';
  const dir = trimmed.slice(0, idx);
  if (/^[a-zA-Z]:$/.test(dir)) return `${dir}\\`;
  return dir || path;
}

export function joinPath(directory: string, name: string): string {
  if (!directory) return name;
  const separator = directory.includes('\\') ? '\\' : '/';
  if (directory.endsWith('\\') || directory.endsWith('/')) return `${directory}${name}`;
  return `${directory}${separator}${name}`;
}

export function isPathEqualOrUnder(path: string, prefix: string): boolean {
  if (!prefix) return false;
  if (path === prefix) return true;
  if (prefix.endsWith('/') || prefix.endsWith('\\')) {
    return path.startsWith(prefix);
  }
  return path.startsWith(`${prefix}\\`) || path.startsWith(`${prefix}/`);
}

export function replacePathPrefix(path: string, oldPrefix: string, newPrefix: string): string {
  if (!oldPrefix) return path;
  if (path === oldPrefix) return newPrefix;
  if (path.startsWith(`${oldPrefix}\\`) || path.startsWith(`${oldPrefix}/`)) {
    return `${newPrefix}${path.slice(oldPrefix.length)}`;
  }
  return path;
}

export function buildPathSegments(
  fullPath: string,
  drive: string,
): Array<{ label: string; path: string }> {
  if (!fullPath) return [];
  const normDrive = drive || fullPath;
  const segments: Array<{ label: string; path: string }> = [
    { label: normDrive, path: normDrive },
  ];

  if (fullPath === normDrive) return segments;

  const isWin = normDrive.includes('\\') || /^[a-zA-Z]:/.test(normDrive);
  const sep = isWin ? '\\' : '/';
  const rest = fullPath.startsWith(normDrive)
    ? fullPath.slice(normDrive.length).replace(/^[\\/]+/, '')
    : fullPath.replace(/^[\\/]+/, '');

  if (!rest) return segments;

  const parts = rest.split(/[\\/]+/).filter(Boolean);
  let cursor = normDrive.endsWith('\\') || normDrive.endsWith('/') ? normDrive : `${normDrive}${sep}`;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const nextPath =
      cursor.endsWith('\\') || cursor.endsWith('/') ? `${cursor}${part}` : `${cursor}${sep}${part}`;
    segments.push({ label: part, path: nextPath });
    cursor = nextPath;
  }

  return segments;
}

export function updateNodeByPath(
  nodes: FsNode[],
  path: string,
  updater: (node: FsNode) => FsNode,
): FsNode[] {
  return nodes.map((node) => {
    if (node.path === path) return updater(node);
    if (!node.children?.length) return node;
    return { ...node, children: updateNodeByPath(node.children, path, updater) };
  });
}

export function findNodeByPath(nodes: FsNode[], path: string): FsNode | undefined {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (!node.children?.length) continue;
    const found = findNodeByPath(node.children, path);
    if (found) return found;
  }
  return undefined;
}

export function toChildren(listing: DirectoryListing): FsNode[] {
  const folders: FsNode[] = listing.directories.map((dir) => ({
    type: 'directory',
    name: dir.name,
    path: dir.fullName,
    drive: dir.drive,
    creationTime: dir.creationTime,
    lastAccessTime: dir.lastAccessTime,
    lastWriteTime: dir.lastWriteTime,
    isHidden: dir.isHidden,
    isSystem: dir.isSystem,
    loadState: 'idle',
  }));

  const files: FsNode[] = listing.files.map((file) => ({
    type: 'file',
    name: file.name,
    path: file.fullName,
    drive: file.drive,
    extension: file.extension,
    size: file.length,
    creationTime: file.creationTime,
    lastAccessTime: file.lastAccessTime,
    lastWriteTime: file.lastWriteTime,
    isHidden: file.isHidden,
    isSystem: file.isSystem,
    isReadOnly: file.isReadOnly,
  }));

  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return [...folders, ...files];
}

export function filterTreeNodes(nodes: FsNode[], query: string): FsNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const result: FsNode[] = [];
  for (const node of nodes) {
    const selfMatch = node.name.toLowerCase().includes(q);
    const filteredChildren = node.children ? filterTreeNodes(node.children, q) : undefined;
    const hasChildMatch = Boolean(filteredChildren && filteredChildren.length > 0);

    if (selfMatch || hasChildMatch) {
      result.push({
        ...node,
        children: hasChildMatch ? filteredChildren : node.children,
      });
    }
  }
  return result;
}

export function formatDateTime(raw?: string): string {
  if (!raw) return '-';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
