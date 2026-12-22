import { downloadFile } from '@/services/FileStorageService';

/**
 * 把服务端文件存到本地。
 * 接口要求 Authorization header，浏览器原生导航带不上 JWT，
 * 只能 fetch 成 Blob 再造 objectURL 触发保存。
 */
export async function downloadToDisk(
  path: string,
  drives: string,
  fileName: string,
): Promise<void> {
  const res = await downloadFile(path, drives);

  // 后端校验失败时 ResultFilter 会返回 200 + JSON，此时拿到的是对象不是 Blob
  if (!(res instanceof Blob)) {
    throw new Error(res?.message || '下载失败');
  }

  const url = URL.createObjectURL(res);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    // 立即 revoke 在 Firefox 上会中断保存，延迟 60s 释放
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
