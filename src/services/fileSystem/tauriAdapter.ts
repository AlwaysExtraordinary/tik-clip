import { Video } from '@/types/video';
import { Clip } from '@/types/clip';
import { createThumbnailBlob } from '@/db/videos';
import {
  DirectoryRef,
  IFileSystemAdapter,
  ScanProgress,
  VideoMediaSource,
  VideoMetadataPatch,
} from './types';
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir, readFile, stat } from '@tauri-apps/plugin-fs';
import {
  IScanDriver,
  persistVideoClipsToLibrary,
  persistVideoHiddenToLibrary,
  persistVideoMetadataToLibrary,
  runFullLibraryScan,
  runPartialDirectoriesScan,
} from './scanEngine';
import { isImageFileName, isVideoFileName, shouldIgnoreDirectoryName } from './scanUtils';

// 将根路径与多段 POSIX/系统相对路径安全拼接为当前平台绝对路径
export function joinNativePath(base: string, ...segments: string[]): string {
  let result = base.replace(/[\\/]+$/, '');
  const isWindows = base.includes('\\') || /^[a-zA-Z]:/.test(base);
  const sep = isWindows ? '\\' : '/';

  for (const seg of segments) {
    if (!seg) continue;
    const parts = seg.split(/[\\/]+/).filter(Boolean);
    for (const part of parts) {
      result += sep + part;
    }
  }
  return result;
}

function getDirectoryName(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || fullPath;
}

/**
 * 获取指定文件/目录路径的父级目录路径
 * @param fullPath 绝对路径
 */
function getParentDirectory(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, '');

  // 匹配 Windows 盘符根目录，例如 "C:" 或 "C:\"
  if (/^[a-zA-Z]:[\\/]?$/.test(normalized)) {
    return normalized.endsWith('\\') || normalized.endsWith('/') ? normalized : `${normalized}\\`;
  }

  const lastIndex = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastIndex === -1) {
    return normalized;
  }

  const parent = normalized.slice(0, lastIndex);
  if (!parent) {
    return '/';
  }
  if (/^[a-zA-Z]:$/.test(parent)) {
    return `${parent}\\`;
  }
  return parent;
}

function getImageMimeType(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || 'jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'avif') return 'image/avif';
  return 'image/jpeg';
}

// 构建桌面端扫描驱动（仅暴露轻量文件系统原语给公共扫描引擎）
function createTauriScanDriver(rootPath: string): IScanDriver {
  return {
    async listDirectory(relativeDir) {
      try {
        const dirPath = joinNativePath(rootPath, relativeDir);
        const entries = await readDir(dirPath);
        const videoFiles: string[] = [];
        const imageFiles: string[] = [];
        const subDirs: string[] = [];

        for (const entry of entries) {
          const name = entry.name;
          if (!name || name.startsWith('.')) continue;

          if (entry.isDirectory) {
            if (!shouldIgnoreDirectoryName(name)) {
              subDirs.push(name);
            }
          } else if (entry.isFile) {
            if (isVideoFileName(name)) {
              videoFiles.push(name);
            } else if (isImageFileName(name)) {
              imageFiles.push(name);
            }
          }
        }

        return { videoFiles, imageFiles, subDirs };
      } catch {
        return null;
      }
    },

    async statFile(relativeDir, fileName) {
      try {
        const fullPath = joinNativePath(rootPath, relativeDir, fileName);
        const info = await stat(fullPath);
        return {
          size: info.size,
          lastModified: info.mtime ? new Date(info.mtime).getTime() : 0,
        };
      } catch {
        return null;
      }
    },

    async readCoverBlob(relativeDir, fileName) {
      try {
        const fullPath = joinNativePath(rootPath, relativeDir, fileName);
        const bytes = await readFile(fullPath);
        if (!bytes || bytes.byteLength === 0) return null;
        return createThumbnailBlob(bytes, getImageMimeType(fileName)) ?? null;
      } catch (err) {
        console.warn(`Failed to read cover file ${relativeDir}/${fileName}:`, err);
        return null;
      }
    },

    async getThumbnailSource(relativeDir, fileName) {
      const fullPath = joinNativePath(rootPath, relativeDir, fileName);
      return convertFileSrc(fullPath, 'stream');
    },

    async computeFingerprint(relativeDir, fileName) {
      const fullPath = joinNativePath(rootPath, relativeDir, fileName);
      return await invoke<string>('compute_file_fingerprint', { path: fullPath });
    },
  };
}

export class TauriFileSystemAdapter implements IFileSystemAdapter {
  readonly isTauri = true;

  isSupported(): boolean {
    return isTauri();
  }

  /**
   * 弹出系统目录选择对话框（支持定位至上次选择目录的父级目录）
   * @param defaultRef 上次选择的目录引用
   */
  async selectDirectory(defaultRef?: DirectoryRef | null): Promise<DirectoryRef | null> {
    let defaultPath: string | undefined;

    if (defaultRef?.path) {
      defaultPath = getParentDirectory(defaultRef.path);
    }

    const selected = await open({
      directory: true,
      multiple: false,
      title: '选择视频存储根目录',
      defaultPath,
    });

    if (!selected || typeof selected !== 'string') {
      return null;
    }

    return {
      name: getDirectoryName(selected),
      path: selected,
    };
  }

  // 静默查询目录权限状态（Tauri 下依赖本地文件路径有效性）
  async queryPermission(target: DirectoryRef): Promise<boolean> {
    return Boolean(target.path);
  }

  // 请求目录权限（Tauri 原生桌面端无需浏览器弹窗）
  async requestPermission(target: DirectoryRef): Promise<boolean> {
    return Boolean(target.path);
  }

  // 验证目录读写权限
  async verifyPermission(target: DirectoryRef): Promise<boolean> {
    return Boolean(target.path);
  }

  async getVideoSource(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<VideoMediaSource> {
    if (!target.path) {
      throw new Error('Directory path is missing in Tauri environment');
    }
    const fullPath = joinNativePath(target.path, folderName, fileName);
    const streamUrl = convertFileSrc(fullPath, 'stream');
    return {
      type: 'url',
      src: streamUrl,
    };
  }

  async computeVideoFingerprint(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<string> {
    if (!target.path) {
      throw new Error('Directory path is missing in Tauri environment');
    }
    const fullPath = joinNativePath(target.path, folderName, fileName);
    return await invoke<string>('compute_file_fingerprint', { path: fullPath });
  }

  async syncVideoClips(target: DirectoryRef, video: Video, clips: Clip[]): Promise<void> {
    await persistVideoClipsToLibrary(target, video, clips, (folderName, fileName) =>
      this.computeVideoFingerprint(target, folderName, fileName)
    );
  }

  async updateVideoMetadata(
    target: DirectoryRef,
    video: Video,
    metadata: VideoMetadataPatch
  ): Promise<void> {
    await persistVideoMetadataToLibrary(target, video, metadata, (folderName, fileName) =>
      this.computeVideoFingerprint(target, folderName, fileName)
    );
  }

  async hideVideo(target: DirectoryRef, video: Video): Promise<void> {
    await persistVideoHiddenToLibrary(target, video, (folderName, fileName) =>
      this.computeVideoFingerprint(target, folderName, fileName)
    );
  }

  async scanVideos(
    target: DirectoryRef,
    onProgress?: (progress: ScanProgress) => void
  ): Promise<Video[]> {
    const rootPath = target.path;
    if (!rootPath) {
      throw new Error('Root path is required for Tauri scanning');
    }
    const driver = createTauriScanDriver(rootPath);
    return await runFullLibraryScan(target, driver, onProgress);
  }

  async scanFolders(target: DirectoryRef, relativeDirs: string[]): Promise<boolean> {
    const rootPath = target.path;
    if (!rootPath || relativeDirs.length === 0) {
      return false;
    }
    const driver = createTauriScanDriver(rootPath);
    return await runPartialDirectoriesScan(target, driver, relativeDirs);
  }
}
