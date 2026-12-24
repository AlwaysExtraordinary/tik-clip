import { isTauri as checkTauri } from '@tauri-apps/api/core';
import {
  IFileSystemAdapter,
  DirectoryRef,
  VideoMediaSource,
  ScanProgress,
  VideoMetadataPatch,
} from './types';
import { WebFileSystemAdapter } from './webAdapter';
import { TauriFileSystemAdapter, joinNativePath } from './tauriAdapter';
import { Video } from '@/types/video';
import { Clip } from '@/types/clip';

export * from './types';
export { WebFileSystemAdapter } from './webAdapter';
export { TauriFileSystemAdapter } from './tauriAdapter';
export { isLibraryRecentlySelfWritten } from './libraryStore';
export { getVideoDisplayTitle } from './scanUtils';

export function isTauri(): boolean {
  try {
    if (checkTauri()) return true;
  } catch {
    // 忽略异常
  }
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window ||
      '__TAURI__' in window ||
      Boolean((window as unknown as { isTauri?: boolean }).isTauri))
  );
}

const webAdapter = new WebFileSystemAdapter();
const tauriAdapter = new TauriFileSystemAdapter();

// 根据当前运行环境返回对应的文件系统适配器单例
export function getFileSystemAdapter(): IFileSystemAdapter {
  return isTauri() ? tauriAdapter : webAdapter;
}

export const fileSystemAdapter: IFileSystemAdapter = new Proxy({} as IFileSystemAdapter, {
  get(_target, prop: keyof IFileSystemAdapter) {
    const adapter = getFileSystemAdapter();
    const val = adapter[prop];
    if (typeof val === 'function') {
      return val.bind(adapter);
    }
    return val;
  },
});

function toDirectoryRef(target: DirectoryRef | FileSystemDirectoryHandle): DirectoryRef {
  return typeof (target as FileSystemDirectoryHandle).getFileHandle === 'function'
    ? {
        name: (target as FileSystemDirectoryHandle).name,
        handle: target as FileSystemDirectoryHandle,
      }
    : (target as DirectoryRef);
}

/**
 * 在系统文件资源管理器/访达中定位并高亮选中目标视频文件（仅桌面端支持）
 * @param target 根目录引用
 * @param video 目标视频（支持根目录平铺与任意深层子目录）
 */
export async function revealVideoInFileManager(
  target: DirectoryRef | null | undefined,
  video: Pick<Video, 'folderName' | 'fileName'>
): Promise<boolean> {
  if (!isTauri() || !target?.path || !video.fileName) return false;

  const fullFilePath = joinNativePath(target.path, video.folderName, video.fileName);

  // 1. 优先使用 @tauri-apps/plugin-opener 的 revealItemInDir 高亮选中文件
  try {
    const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
    await revealItemInDir(fullFilePath);
    return true;
  } catch (err) {
    console.warn('plugin-opener revealItemInDir failed, trying native reveal_in_explorer:', err);
  }

  // 2. 备选调用原生 Rust reveal_in_explorer 命令
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('reveal_in_explorer', { path: fullFilePath });
    return true;
  } catch (err) {
    console.error('Failed to reveal video in file manager:', err);
    return false;
  }
}

/**
 * 在操作系统默认浏览器中打开外部网页链接
 * @param url 外部网页链接地址
 */
export async function openExternalUrl(url: string): Promise<boolean> {
  if (!url) return false;
  let targetUrl = url.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }
  if (isTauri()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(targetUrl);
      return true;
    } catch (err) {
      console.warn('Failed to openUrl with plugin-opener, fallback to window.open:', err);
    }
  }
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
  return true;
}

export function isFileSystemAccessSupported(): boolean {
  return fileSystemAdapter.isSupported();
}

/**
 * 弹出目录选择对话框
 * @param defaultRef 上次选择的目录引用（可选）
 */
export async function promptDirectoryPicker(
  defaultRef?: DirectoryRef | null
): Promise<DirectoryRef | null> {
  return fileSystemAdapter.selectDirectory(defaultRef);
}

// 静默查询目录权限状态（无需用户手势，适合初始化检查）
export async function queryDirectoryPermission(
  target: DirectoryRef | FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'read'
): Promise<boolean> {
  return fileSystemAdapter.queryPermission(toDirectoryRef(target), mode);
}

// 请求目录读写权限（需由用户点击手势触发，调出浏览器授权弹窗）
export async function requestDirectoryPermission(
  target: DirectoryRef | FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<boolean> {
  return fileSystemAdapter.requestPermission(toDirectoryRef(target), mode);
}

// 验证目录权限（兼容方法）
export async function verifyDirectoryPermission(
  target: DirectoryRef | FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'read',
  interactive = false
): Promise<boolean> {
  return fileSystemAdapter.verifyPermission(toDirectoryRef(target), mode, interactive);
}

export async function getVideoMediaSource(
  target: DirectoryRef | FileSystemDirectoryHandle,
  folderName: string,
  fileName: string
): Promise<VideoMediaSource> {
  return fileSystemAdapter.getVideoSource(toDirectoryRef(target), folderName, fileName);
}

/**
 * 同步视频片段列表至根目录 .tikclip/library.json
 * @param target 根目录引用或句柄
 * @param video 目标视频
 * @param clips 最新片段列表
 */
export async function syncVideoClips(
  target: DirectoryRef | FileSystemDirectoryHandle,
  video: Video,
  clips: Clip[]
): Promise<void> {
  return fileSystemAdapter.syncVideoClips(toDirectoryRef(target), video, clips);
}

/**
 * 更新视频元数据（名称、类别、演员、描述、链接）至根目录 .tikclip/library.json
 * @param target 根目录引用或句柄
 * @param video 目标视频
 * @param metadata 视频元数据
 */
export async function updateVideoMetadata(
  target: DirectoryRef | FileSystemDirectoryHandle,
  video: Video,
  metadata: VideoMetadataPatch
): Promise<void> {
  return fileSystemAdapter.updateVideoMetadata(toDirectoryRef(target), video, metadata);
}

/**
 * 在根目录 .tikclip/library.json 中将指定视频标记为隐藏
 * @param target 根目录引用或句柄
 * @param video 目标视频
 */
export async function hideVideo(
  target: DirectoryRef | FileSystemDirectoryHandle,
  video: Video
): Promise<void> {
  return fileSystemAdapter.hideVideo(toDirectoryRef(target), video);
}

export async function scanVideoDirectory(
  target: DirectoryRef | FileSystemDirectoryHandle,
  onProgress?: (progress: ScanProgress) => void
): Promise<Video[]> {
  return fileSystemAdapter.scanVideos(toDirectoryRef(target), onProgress);
}

/**
 * 增量扫描指定的相对目录列表（支持根目录 "" 与多级子目录）
 * @param target 根目录引用或句柄
 * @param relativeDirs 发生变动的相对目录路径列表
 */
export async function scanVideoFolders(
  target: DirectoryRef | FileSystemDirectoryHandle,
  relativeDirs: string[]
): Promise<boolean> {
  return fileSystemAdapter.scanFolders(toDirectoryRef(target), relativeDirs);
}
