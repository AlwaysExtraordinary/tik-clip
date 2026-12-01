import { create } from 'zustand';
import { getVersion } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { isTauri } from '@/services/fileSystem';

export const GITHUB_REPO = 'AlwaysExtraordinary/tik-clip';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'error';

interface GitHubLatestRelease {
  tag_name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
}

// 模块级持有 Tauri 原生 Update 资源句柄，避免存入 Zustand 响应式状态引发资源泄漏
let pendingUpdate: Update | null = null;

/**
 * 释放并清空当前缓存的原生更新句柄
 */
async function releasePendingUpdate(): Promise<void> {
  if (!pendingUpdate) return;
  const target = pendingUpdate;
  pendingUpdate = null;
  try {
    await target.close();
  } catch {
    // 忽略重复释放错误
  }
}

/**
 * 比较两个语义化版本号的大小 (忽略前导 v 与预发布后缀)
 * @param a 目标版本号
 * @param b 基准版本号
 * @returns 1 表示 a > b，-1 表示 a < b，0 表示相等
 */
export function compareSemver(a: string, b: string): number {
  const parse = (ver: string) =>
    ver
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);

  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/**
 * 将字节数格式化为易读的文件大小字符串
 * @param bytes 字节数
 * @returns 格式化后的大小文本
 */
export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

/**
 * 计算下载百分比 (0-100)
 * @param downloaded 已下载字节数
 * @param total 总字节数
 * @returns 整数百分比
 */
export function getDownloadPercent(downloaded: number, total: number | null): number {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((downloaded / total) * 100)));
}

/**
 * 使用外部默认浏览器打开指定链接（兼容桌面端与 Web 端）
 * @param url 目标 URL
 */
export async function openExternalLink(url: string): Promise<void> {
  if (isTauri()) {
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * 提取错误对象中的可读信息
 * @param err 捕获到的异常
 * @returns 错误描述字符串
 */
function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

interface UpdaterState {
  currentVersion: string;
  status: UpdateStatus;
  availableVersion: string | null;
  releaseNotes: string | null;
  releaseDate: string | null;
  releaseUrl: string;
  downloadedBytes: number;
  totalBytes: number | null;
  errorMessage: string | null;
  isUpdateModalOpen: boolean;

  initVersion: () => Promise<void>;
  openUpdateModal: () => void;
  closeUpdateModal: () => void;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<void>;
  downloadAndInstallUpdate: () => Promise<void>;
  relaunchApp: () => Promise<void>;
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  currentVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0',
  status: 'idle',
  availableVersion: null,
  releaseNotes: null,
  releaseDate: null,
  releaseUrl: GITHUB_RELEASES_URL,
  downloadedBytes: 0,
  totalBytes: null,
  errorMessage: null,
  isUpdateModalOpen: false,

  // 初始化当前应用版本号（Tauri 环境下读取原生打包版本）
  initVersion: async () => {
    if (!isTauri()) return;
    try {
      const ver = await getVersion();
      if (ver) {
        set({ currentVersion: ver });
      }
    } catch {
      // 回退到编译期注入的 package.json 版本
    }
  },

  // 打开更新详情弹窗
  openUpdateModal: () => set({ isUpdateModalOpen: true }),

  // 关闭更新详情弹窗
  closeUpdateModal: () => set({ isUpdateModalOpen: false }),

  /**
   * 检查 GitHub Release 是否有可用更新
   * @param options.silent 静默检查模式下不展示检查中状态与网络错误
   */
  checkForUpdates: async (options) => {
    const silent = options?.silent ?? false;
    const { status, currentVersion } = get();

    // 正在检查、下载或安装中不重复触发
    if (status === 'checking' || status === 'downloading' || status === 'installing') {
      return;
    }

    // 静默检查时若已发现更新或等待重启，保留当前提示状态
    if (silent && (status === 'available' || status === 'ready')) {
      return;
    }

    if (!isTauri()) {
      // Web 端不执行启动静默检查，仅响应用户主动检查
      if (silent) return;

      set({ status: 'checking', errorMessage: null });
      try {
        const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as GitHubLatestRelease;
        const rawTag = data.tag_name ?? '';
        const cleanVersion = rawTag.replace(/^v/i, '');
        if (cleanVersion && compareSemver(cleanVersion, currentVersion) > 0) {
          set({
            status: 'available',
            availableVersion: cleanVersion,
            releaseNotes: data.body?.trim() || null,
            releaseDate: data.published_at ?? null,
            releaseUrl: data.html_url || GITHUB_RELEASES_URL,
            errorMessage: null,
          });
        } else {
          set({
            status: 'up-to-date',
            availableVersion: null,
            releaseNotes: null,
            releaseDate: null,
            errorMessage: null,
          });
        }
      } catch (err) {
        set({
          status: 'error',
          errorMessage: extractErrorMessage(err),
        });
      }
      return;
    }

    const previousStatus = status;
    if (!silent) {
      set({ status: 'checking', errorMessage: null });
    }

    try {
      const update = await check();
      if (update) {
        await releasePendingUpdate();
        pendingUpdate = update;
        set({
          status: 'available',
          availableVersion: update.version,
          releaseNotes: update.body?.trim() || null,
          releaseDate: update.date ?? null,
          releaseUrl: GITHUB_RELEASES_URL,
          errorMessage: null,
        });
      } else {
        await releasePendingUpdate();
        set({
          status: silent ? 'idle' : 'up-to-date',
          availableVersion: null,
          releaseNotes: null,
          releaseDate: null,
          errorMessage: null,
        });
      }
    } catch (err) {
      if (silent) {
        set({ status: previousStatus });
      } else {
        set({
          status: 'error',
          errorMessage: extractErrorMessage(err),
        });
      }
    }
  },

  // 下载并安装当前检测到的更新包，完成后尝试自动重启
  downloadAndInstallUpdate: async () => {
    const { status } = get();
    if (!isTauri() || status === 'downloading' || status === 'installing') {
      return;
    }

    // 若句柄意外缺失则先尝试重新检查一次
    if (!pendingUpdate) {
      await get().checkForUpdates({ silent: false });
      if (!pendingUpdate) return;
    }

    const updateTarget = pendingUpdate;
    set({
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes: null,
      errorMessage: null,
    });

    let accumulatedBytes = 0;

    try {
      await updateTarget.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          accumulatedBytes = 0;
          set({
            status: 'downloading',
            downloadedBytes: 0,
            totalBytes: event.data.contentLength ?? null,
          });
        } else if (event.event === 'Progress') {
          accumulatedBytes += event.data.chunkLength;
          set({ downloadedBytes: accumulatedBytes });
        } else if (event.event === 'Finished') {
          set({ status: 'installing' });
        }
      });

      await releasePendingUpdate();
      set({ status: 'ready' });

      try {
        await relaunch();
      } catch {
        // 若平台未自动退出或重启被延迟，保持 ready 状态由用户手动触发重启
      }
    } catch (err) {
      set({
        status: 'error',
        errorMessage: extractErrorMessage(err),
      });
    }
  },

  // 手动重启应用以完成更新切换
  relaunchApp: async () => {
    if (!isTauri()) return;
    try {
      await relaunch();
    } catch (err) {
      set({
        status: 'error',
        errorMessage: extractErrorMessage(err),
      });
    }
  },
}));
