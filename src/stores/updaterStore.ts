import { create } from 'zustand';
import { getVersion } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { isTauri } from '@/services/fileSystem';

export const GITHUB_REPO = 'AlwaysExtraordinary/tik-clip';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
const GITHUB_API_RELEASES_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases`;
const GITHUB_RELEASE_FETCH_TIMEOUT_MS = 6000;

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'error';

export type ReleaseNotesSource = 'github' | 'manifest' | null;

interface GithubReleaseApiResponse {
  tag_name?: string;
  body?: string | null;
  published_at?: string | null;
}

interface GithubReleaseInfo {
  body: string | null;
  publishedAt: string | null;
}

/**
 * 规范化版本号字符串，去除前导 v/V 与首尾空白
 * @param version 原始版本号或 Tag 名
 * @returns 去除前导 v 后的版本号
 */
function normalizeVersionTag(version: string): string {
  return version.trim().replace(/^v/i, '');
}

/**
 * 从 GitHub Releases API 拉取指定版本的最新 Release 说明
 * 解决 Draft 编辑或发布后修改说明但 latest.json 未同步更新的问题
 * @param version 目标版本号（如 1.1.0 或 v1.1.0）
 * @returns 成功时返回 Release 正文与发布时间，失败时返回 null
 */
async function fetchGithubReleaseInfo(version: string): Promise<GithubReleaseInfo | null> {
  const normalizedVersion = normalizeVersionTag(version);
  if (!normalizedVersion) return null;

  const candidateUrls = [
    `${GITHUB_API_RELEASES_URL}/tags/v${encodeURIComponent(normalizedVersion)}`,
    `${GITHUB_API_RELEASES_URL}/tags/${encodeURIComponent(normalizedVersion)}`,
    `${GITHUB_API_RELEASES_URL}/latest`,
  ];

  for (const url of candidateUrls) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), GITHUB_RELEASE_FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });

      if (response.status === 404) {
        continue;
      }

      if (!response.ok) {
        return null;
      }

      const data = (await response.json()) as GithubReleaseApiResponse;

      // /latest 兜底时校验 tag 是否与当前目标版本匹配，避免误用其他版本说明
      if (url.endsWith('/latest') && data.tag_name) {
        const latestTag = normalizeVersionTag(data.tag_name);
        if (latestTag !== normalizedVersion && !latestTag.startsWith(`${normalizedVersion}-`)) {
          return null;
        }
      }

      return {
        body: typeof data.body === 'string' ? data.body.trim() || null : null,
        publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
      };
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  return null;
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
  releaseNotesSource: ReleaseNotesSource;
  isFetchingReleaseNotes: boolean;
  releaseDate: string | null;
  downloadedBytes: number;
  totalBytes: number | null;
  errorMessage: string | null;
  isUpdateModalOpen: boolean;
  isUpdateButtonDismissed: boolean;

  initVersion: () => Promise<void>;
  openUpdateModal: () => void;
  closeUpdateModal: () => void;
  dismissUpdateReminder: () => void;
  fetchReleaseNotes: (targetVersion?: string) => Promise<void>;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<void>;
  downloadAndInstallUpdate: () => Promise<void>;
  relaunchApp: () => Promise<void>;
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  currentVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0',
  status: 'idle',
  availableVersion: null,
  releaseNotes: null,
  releaseNotesSource: null,
  isFetchingReleaseNotes: false,
  releaseDate: null,
  downloadedBytes: 0,
  totalBytes: null,
  errorMessage: null,
  isUpdateModalOpen: false,
  isUpdateButtonDismissed: false,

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

  // 打开更新详情弹窗，若尚未从 GitHub 拉取到最新 Release 说明则自动补拉
  openUpdateModal: () => {
    set({ isUpdateModalOpen: true });
    const { availableVersion, releaseNotesSource, isFetchingReleaseNotes } = get();
    if (availableVersion && releaseNotesSource !== 'github' && !isFetchingReleaseNotes) {
      void get().fetchReleaseNotes(availableVersion);
    }
  },

  // 关闭更新详情弹窗
  closeUpdateModal: () => set({ isUpdateModalOpen: false }),

  // 稍后提醒：关闭更新弹窗并在本次启动期间隐藏标题栏更新按钮
  dismissUpdateReminder: () => set({ isUpdateModalOpen: false, isUpdateButtonDismissed: true }),

  /**
   * 从 GitHub Releases 拉取指定版本的最新更新说明并更新状态
   * @param targetVersion 目标版本号（省略时使用当前检测到的 availableVersion）
   */
  fetchReleaseNotes: async (targetVersion) => {
    const version = targetVersion ?? get().availableVersion;
    if (!version || get().isFetchingReleaseNotes) return;

    set({ isFetchingReleaseNotes: true });
    try {
      const githubRelease = await fetchGithubReleaseInfo(version);
      // 防止异步返回期间检测版本已变化导致旧数据覆盖
      if (get().availableVersion !== version) return;

      if (githubRelease?.body) {
        set({
          releaseNotes: githubRelease.body,
          releaseNotesSource: 'github',
          releaseDate: githubRelease.publishedAt ?? get().releaseDate,
        });
      }
    } finally {
      set({ isFetchingReleaseNotes: false });
    }
  },

  /**
   * 检查 GitHub Release 是否有可用更新
   * @param options.silent 静默检查模式下不展示检查中状态与网络错误
   */
  checkForUpdates: async (options) => {
    if (!isTauri()) return;

    const silent = options?.silent ?? false;
    const { status } = get();

    // 正在检查、下载或安装中不重复触发
    if (status === 'checking' || status === 'downloading' || status === 'installing') {
      return;
    }

    // 静默检查时若已发现更新或等待重启，保留当前提示状态
    if (silent && (status === 'available' || status === 'ready')) {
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

        const manifestNotes = update.body?.trim() || null;
        const githubRelease = await fetchGithubReleaseInfo(update.version);
        const resolvedNotes = githubRelease?.body || manifestNotes;

        set({
          status: 'available',
          availableVersion: update.version,
          releaseNotes: resolvedNotes,
          releaseNotesSource: githubRelease?.body ? 'github' : manifestNotes ? 'manifest' : null,
          isFetchingReleaseNotes: false,
          releaseDate: githubRelease?.publishedAt ?? update.date ?? null,
          errorMessage: null,
        });
      } else {
        await releasePendingUpdate();
        set({
          status: silent ? 'idle' : 'up-to-date',
          availableVersion: null,
          releaseNotes: null,
          releaseNotesSource: null,
          isFetchingReleaseNotes: false,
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
