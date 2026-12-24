import { Video } from '@/types/video';
import { Clip } from '@/types/clip';
import {
  DirectoryRef,
  IFileSystemAdapter,
  ScanProgress,
  VideoMediaSource,
  VideoMetadataPatch,
} from './types';
import { computeBlobFingerprint } from './fingerprint';
import {
  IScanDriver,
  persistVideoClipsToLibrary,
  persistVideoHiddenToLibrary,
  persistVideoMetadataToLibrary,
  runFullLibraryScan,
  runPartialDirectoriesScan,
} from './scanEngine';
import {
  buildRelativeVideoPath,
  isImageFileName,
  isVideoFileName,
  normalizeRelativeDir,
  shouldIgnoreDirectoryName,
} from './scanUtils';

// 按 POSIX 相对路径逐级解析 Web 目录句柄（根目录 "" 直接返回 rootHandle）
async function resolveWebDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  relativeDir: string
): Promise<FileSystemDirectoryHandle> {
  const normalized = normalizeRelativeDir(relativeDir);
  if (!normalized) return rootHandle;

  let current = rootHandle;
  for (const segment of normalized.split('/')) {
    current = await current.getDirectoryHandle(segment);
  }
  return current;
}

// 构建 Web 端扫描驱动（单次扫描周期内缓存目录句柄与 File 对象，避免重复句柄遍历）
function createWebScanDriver(rootHandle: FileSystemDirectoryHandle): IScanDriver {
  const dirHandleCache = new Map<string, FileSystemDirectoryHandle>([['', rootHandle]]);
  const fileHandleCache = new Map<string, FileSystemFileHandle>();
  const fileObjectCache = new Map<string, File>();

  async function getDirHandle(relativeDir: string): Promise<FileSystemDirectoryHandle | null> {
    const key = normalizeRelativeDir(relativeDir);
    const cached = dirHandleCache.get(key);
    if (cached) return cached;

    try {
      const resolved = await resolveWebDirectoryHandle(rootHandle, key);
      dirHandleCache.set(key, resolved);
      return resolved;
    } catch {
      return null;
    }
  }

  async function getFileObject(relativeDir: string, fileName: string): Promise<File | null> {
    const fileKey = buildRelativeVideoPath(relativeDir, fileName);
    const cachedFile = fileObjectCache.get(fileKey);
    if (cachedFile) return cachedFile;

    let fileHandle = fileHandleCache.get(fileKey);
    if (!fileHandle) {
      const dirHandle = await getDirHandle(relativeDir);
      if (!dirHandle) return null;
      try {
        fileHandle = await dirHandle.getFileHandle(fileName);
        fileHandleCache.set(fileKey, fileHandle);
      } catch {
        return null;
      }
    }

    try {
      const file = await fileHandle.getFile();
      fileObjectCache.set(fileKey, file);
      return file;
    } catch {
      return null;
    }
  }

  return {
    async listDirectory(relativeDir) {
      const normalized = normalizeRelativeDir(relativeDir);
      const dirHandle = await getDirHandle(normalized);
      if (!dirHandle) return null;

      const videoFiles: string[] = [];
      const imageFiles: string[] = [];
      const subDirs: string[] = [];

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for await (const [name, handle] of (dirHandle as any).entries()) {
        if (!name || name.startsWith('.')) continue;

        if (handle.kind === 'directory') {
          if (!shouldIgnoreDirectoryName(name)) {
            subDirs.push(name);
            const childKey = normalized ? `${normalized}/${name}` : name;
            dirHandleCache.set(childKey, handle as FileSystemDirectoryHandle);
          }
        } else if (handle.kind === 'file') {
          if (isVideoFileName(name)) {
            videoFiles.push(name);
            fileHandleCache.set(
              buildRelativeVideoPath(normalized, name),
              handle as FileSystemFileHandle
            );
          } else if (isImageFileName(name)) {
            imageFiles.push(name);
            fileHandleCache.set(
              buildRelativeVideoPath(normalized, name),
              handle as FileSystemFileHandle
            );
          }
        }
      }

      return { videoFiles, imageFiles, subDirs };
    },

    async statFile(relativeDir, fileName) {
      const file = await getFileObject(relativeDir, fileName);
      if (!file) return null;
      return {
        size: file.size,
        lastModified: file.lastModified,
      };
    },

    async readCoverBlob(relativeDir, fileName) {
      return await getFileObject(relativeDir, fileName);
    },

    async getThumbnailSource(relativeDir, fileName) {
      const file = await getFileObject(relativeDir, fileName);
      if (!file) {
        throw new Error(`Video file not found: ${buildRelativeVideoPath(relativeDir, fileName)}`);
      }
      return file;
    },

    async computeFingerprint(relativeDir, fileName) {
      const file = await getFileObject(relativeDir, fileName);
      if (!file) {
        throw new Error(`Video file not found: ${buildRelativeVideoPath(relativeDir, fileName)}`);
      }
      return await computeBlobFingerprint(file);
    },
  };
}

export class WebFileSystemAdapter implements IFileSystemAdapter {
  readonly isTauri = false;

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
  }

  /**
   * 弹出目录选择对话框（支持通过 startIn 定位至已选择目录）
   * @param defaultRef 上次选择的目录引用（可选）
   */
  async selectDirectory(defaultRef?: DirectoryRef | null): Promise<DirectoryRef | null> {
    if (!this.isSupported()) {
      throw new Error(
        'Your browser does not support local folder access. Please use Chrome or Edge.'
      );
    }

    try {
      const options: Parameters<typeof window.showDirectoryPicker>[0] = {
        mode: 'readwrite',
      };
      if (defaultRef?.handle) {
        options.startIn = defaultRef.handle;
      }

      const handle = await window.showDirectoryPicker(options);
      return {
        name: handle.name,
        handle,
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return null;
      }
      throw err;
    }
  }

  // 静默查询目录权限状态（无需用户手势）
  async queryPermission(
    target: DirectoryRef,
    mode: 'read' | 'readwrite' = 'read'
  ): Promise<boolean> {
    if (!target.handle) return false;
    const options: FileSystemHandlePermissionDescriptor = { mode };

    try {
      return (await target.handle.queryPermission(options)) === 'granted';
    } catch {
      return false;
    }
  }

  // 请求目录权限（需在用户点击等交互手势中调用，触发浏览器权限弹窗）
  async requestPermission(
    target: DirectoryRef,
    mode: 'read' | 'readwrite' = 'readwrite'
  ): Promise<boolean> {
    if (!target.handle) return false;
    const options: FileSystemHandlePermissionDescriptor = { mode };

    try {
      if ((await target.handle.queryPermission(options)) === 'granted') {
        return true;
      }
      return (await target.handle.requestPermission(options)) === 'granted';
    } catch (err) {
      console.warn('Failed to request directory permission:', err);
      return false;
    }
  }

  /**
   * 验证目录权限（兼容方法）
   * @param interactive 若为 true 则在未授权时尝试发起请求，需在用户手势下调用
   */
  async verifyPermission(
    target: DirectoryRef,
    mode: 'read' | 'readwrite' = 'read',
    interactive = false
  ): Promise<boolean> {
    if (interactive) {
      return this.requestPermission(target, mode);
    }
    return this.queryPermission(target, mode);
  }

  async getVideoSource(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<VideoMediaSource> {
    if (!target.handle) {
      throw new Error('Directory handle is missing');
    }
    const folderHandle = await resolveWebDirectoryHandle(target.handle, folderName);
    const fileHandle = await folderHandle.getFileHandle(fileName);
    const file = await fileHandle.getFile();
    // 仅返回 File 句柄引用，由播放器或媒体缓存层统一创建并复用 Object URL
    return {
      type: 'file',
      file,
    };
  }

  async computeVideoFingerprint(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<string> {
    if (!target.handle) {
      throw new Error('Directory handle is missing');
    }
    const folderHandle = await resolveWebDirectoryHandle(target.handle, folderName);
    const fileHandle = await folderHandle.getFileHandle(fileName);
    const file = await fileHandle.getFile();
    return await computeBlobFingerprint(file);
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
    const rootDirHandle = target.handle;
    if (!rootDirHandle) {
      throw new Error('Root directory handle is required for Web scanning');
    }
    const driver = createWebScanDriver(rootDirHandle);
    return await runFullLibraryScan(target, driver, onProgress);
  }

  async scanFolders(target: DirectoryRef, relativeDirs: string[]): Promise<boolean> {
    const rootDirHandle = target.handle;
    if (!rootDirHandle || relativeDirs.length === 0) {
      return false;
    }
    const driver = createWebScanDriver(rootDirHandle);
    return await runPartialDirectoriesScan(target, driver, relativeDirs);
  }
}
