import { Video, VideoLink } from '@/types/video';
import { Clip } from '@/types/clip';
import { DirectoryRef, IFileSystemAdapter, ScanProgress, VideoMediaSource } from './types';
import { generateVideoId } from '@/utils/id';
import { generateVideoThumbnail, getVideoDuration } from '@/services/thumbnail';
import { deleteVideos, saveVideos } from '@/db/videos';
import { db } from '@/db/database';
import {
  VIDEO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  markFolderSelfWritten,
  parseDataJsonText,
  syncClipsIfChanged,
  hasVideoChanged,
} from './scanUtils';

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

  /**
   * 静默查询目录权限状态（无需用户手势）
   */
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

  /**
   * 请求目录权限（需在用户点击等交互手势中调用，触发浏览器权限弹窗）
   */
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
    const folderHandle = await target.handle.getDirectoryHandle(folderName);
    const fileHandle = await folderHandle.getFileHandle(fileName);
    const file = await fileHandle.getFile();
    // 仅返回 File 句柄引用，由播放器或媒体缓存层统一创建并复用 Object URL，避免无意义的创建与立即撤销
    return {
      type: 'file',
      file,
    };
  }

  async getImageBlob(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<Blob | null> {
    if (!target.handle) return null;
    try {
      const folderHandle = await target.handle.getDirectoryHandle(folderName);
      const fileHandle = await folderHandle.getFileHandle(fileName);
      return await fileHandle.getFile();
    } catch {
      return null;
    }
  }

  async getDataJson(
    target: DirectoryRef,
    folderName: string,
    fileName = 'data.json'
  ): Promise<Record<string, unknown> | null> {
    if (!target.handle) return null;
    try {
      const folderHandle = await target.handle.getDirectoryHandle(folderName);
      const fileHandle = await folderHandle.getFileHandle(fileName);
      const file = await fileHandle.getFile();
      const text = await file.text();
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async saveDataJson(
    target: DirectoryRef,
    folderName: string,
    data: Record<string, unknown>,
    fileName = 'data.json'
  ): Promise<void> {
    if (!target.handle) {
      throw new Error('Directory handle is missing');
    }
    markFolderSelfWritten(folderName);
    const folderHandle = await target.handle.getDirectoryHandle(folderName);
    const fileHandle = await folderHandle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(data, null, 2) + '\n');
    await writable.close();
    markFolderSelfWritten(folderName);
  }

  async syncVideoClipsToDataJson(
    target: DirectoryRef,
    video: Pick<Video, 'folderName' | 'name' | 'category'>,
    clips: Clip[]
  ): Promise<void> {
    const existingData = (await this.getDataJson(target, video.folderName)) || {};
    const updatedData: Record<string, unknown> = {
      ...existingData,
      name: existingData.name || video.name || video.folderName,
      ...(video.category || existingData.category
        ? { category: video.category || existingData.category }
        : {}),
      clips: clips.map((clip) => ({
        id: clip.id,
        startTime: clip.startTime,
        endTime: clip.endTime,
        tags: clip.tags || [],
        createdAt: clip.createdAt,
        updatedAt: clip.updatedAt,
      })),
    };

    await this.saveDataJson(target, video.folderName, updatedData);
  }

  async updateVideoNameInDataJson(
    target: DirectoryRef,
    folderName: string,
    name: string
  ): Promise<void> {
    const existingData = (await this.getDataJson(target, folderName)) || {};
    const updatedData: Record<string, unknown> = {
      ...existingData,
      name,
    };
    await this.saveDataJson(target, folderName, updatedData);
  }

  async updateVideoMetadataInDataJson(
    target: DirectoryRef,
    folderName: string,
    metadata: {
      name: string;
      category?: string;
      actor?: string;
      description?: string;
      links?: VideoLink[];
    }
  ): Promise<void> {
    const existingData = (await this.getDataJson(target, folderName)) || {};
    const updatedData: Record<string, unknown> = {
      ...existingData,
      name: metadata.name,
      category: metadata.category ?? '',
      actor: metadata.actor ?? '',
      description: metadata.description ?? '',
      links: metadata.links ?? (existingData.links as unknown[]) ?? [],
    };
    await this.saveDataJson(target, folderName, updatedData);
  }

  async hideVideoInDataJson(target: DirectoryRef, folderName: string): Promise<void> {
    const existingData = (await this.getDataJson(target, folderName)) || {};
    const updatedData: Record<string, unknown> = {
      ...existingData,
      hidden: true,
    };
    await this.saveDataJson(target, folderName, updatedData);
  }

  /**
   * 扫描单个子文件夹，返回视频记录及是否相对数据库发生变更
   * @param folderName 子文件夹名称
   * @param folderHandle 子文件夹句柄
   * @param existingVideoMap 现有视频记录映射表
   */
  private async scanSingleFolder(
    folderName: string,
    folderHandle: FileSystemDirectoryHandle,
    existingVideoMap: Map<string, Video>
  ): Promise<{ video: Video; changed: boolean } | null> {
    let videoFileName = '';
    let videoFileHandle: FileSystemFileHandle | null = null;
    let coverFileHandle: FileSystemFileHandle | null = null;
    let fallbackImageHandle: FileSystemFileHandle | null = null;
    let dataJsonHandle: FileSystemFileHandle | null = null;

    // 扫描子文件夹中的文件
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const [fileName, fileHandle] of (folderHandle as any).entries()) {
      if (fileHandle.kind === 'file') {
        const lowerName = fileName.toLowerCase();

        // 检测视频文件
        if (!videoFileHandle && VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
          videoFileName = fileName;
          videoFileHandle = fileHandle as FileSystemFileHandle;
        }

        // 检测封面图片（优先选择名为 cover.* 的文件）
        if (
          !coverFileHandle &&
          lowerName.startsWith('cover.') &&
          IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
        ) {
          coverFileHandle = fileHandle as FileSystemFileHandle;
        } else if (
          !fallbackImageHandle &&
          IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
        ) {
          fallbackImageHandle = fileHandle as FileSystemFileHandle;
        }

        // 检测 data.json 元数据文件
        if (lowerName === 'data.json') {
          dataJsonHandle = fileHandle as FileSystemFileHandle;
        }
      }
    }

    if (!videoFileHandle || !videoFileName) {
      return null;
    }

    const activeCoverHandle = coverFileHandle || fallbackImageHandle;
    const videoId = generateVideoId(folderName, videoFileName);
    const existingVideo = existingVideoMap.get(videoId);

    // 读取 data.json 元数据文件信息，未变更时跳过全文读取与解析
    let displayName = folderName;
    let category: string | undefined = undefined;
    let actor: string | undefined = undefined;
    let description: string | undefined = undefined;
    let links: VideoLink[] | undefined = undefined;
    let clipsCount: number;
    let dataJsonLastModified: number | undefined = undefined;
    let dataJsonSize: number | undefined = undefined;

    if (dataJsonHandle) {
      try {
        const dataJsonFile = await dataJsonHandle.getFile();
        dataJsonLastModified = dataJsonFile.lastModified;
        dataJsonSize = dataJsonFile.size;

        const isDataJsonUnchanged =
          Boolean(existingVideo) &&
          existingVideo?.dataJsonLastModified === dataJsonLastModified &&
          existingVideo?.dataJsonSize === dataJsonSize;

        if (isDataJsonUnchanged && existingVideo) {
          displayName = existingVideo.name;
          category = existingVideo.category;
          actor = existingVideo.actor;
          description = existingVideo.description;
          links = existingVideo.links;
          clipsCount = existingVideo.clipsCount;
        } else {
          const text = await dataJsonFile.text();
          const parsed = parseDataJsonText(text, videoId);
          if (parsed.hidden) {
            return null;
          }
          if (parsed.displayName) {
            displayName = parsed.displayName;
          }
          category = parsed.category;
          actor = parsed.actor;
          description = parsed.description;
          links = parsed.links;
          clipsCount = await syncClipsIfChanged(videoId, parsed.clips);
        }
      } catch (e) {
        console.warn(`Failed to parse data.json in ${folderName}:`, e);
        clipsCount = existingVideo?.clipsCount ?? (await db.clips.where('videoId').equals(videoId).count());
      }
    } else {
      clipsCount =
        existingVideo && existingVideo.dataJsonLastModified === undefined
          ? existingVideo.clipsCount
          : await db.clips.where('videoId').equals(videoId).count();
    }

    const videoFile = await videoFileHandle.getFile();
    const videoLastModified = videoFile.lastModified;
    const videoSize = videoFile.size;

    let thumbnailBlob: Blob | undefined = undefined;
    let duration: number;
    let hasCover: boolean;
    let coverLastModified: number | undefined = undefined;
    let coverSize: number | undefined = undefined;

    if (activeCoverHandle) {
      hasCover = true;
      try {
        const coverFile = await activeCoverHandle.getFile();
        coverLastModified = coverFile.lastModified;
        coverSize = coverFile.size;

        const isCoverUnchanged =
          existingVideo?.hasCover === true &&
          existingVideo.coverLastModified === coverLastModified &&
          existingVideo.coverSize === coverSize &&
          !!existingVideo.thumbnail;

        if (isCoverUnchanged) {
          thumbnailBlob = existingVideo.thumbnail;
        } else {
          thumbnailBlob = coverFile;
        }
      } catch (err) {
        console.warn(`Failed to read cover for ${folderName}:`, err);
      }

      if (
        existingVideo?.duration &&
        existingVideo.videoLastModified === videoLastModified &&
        existingVideo.videoSize === videoSize
      ) {
        duration = existingVideo.duration;
      } else {
        try {
          duration = await getVideoDuration(videoFile);
        } catch (err) {
          console.warn(`Failed to get duration for ${folderName}:`, err);
          duration = existingVideo?.duration || 0;
        }
      }
    } else {
      hasCover = false;
      const wasCoverCleared = existingVideo?.hasCover === true;
      const isVideoUnchanged =
        existingVideo?.videoLastModified === videoLastModified &&
        existingVideo.videoSize === videoSize;

      const canReuseGeneratedThumbnail =
        !wasCoverCleared &&
        isVideoUnchanged &&
        !!existingVideo?.thumbnail &&
        (existingVideo?.duration || 0) > 0 &&
        existingVideo.hasCover === false;

      if (canReuseGeneratedThumbnail) {
        thumbnailBlob = existingVideo.thumbnail;
        duration = existingVideo.duration;
      } else {
        try {
          const thumbResult = await generateVideoThumbnail(videoFile);
          thumbnailBlob = thumbResult.blob;
          duration = thumbResult.duration;
        } catch (err) {
          console.warn(`Failed to generate thumbnail for ${folderName}/${videoFileName}:`, err);
          thumbnailBlob = existingVideo?.thumbnail;
          duration = existingVideo?.duration || 0;
        }
      }
    }

    const now = Date.now();
    const candidate: Video = {
      id: videoId,
      name: displayName,
      folderName,
      fileName: videoFileName,
      duration: duration || 0,
      thumbnail: thumbnailBlob,
      category: category ?? existingVideo?.category,
      actor: actor ?? existingVideo?.actor,
      description: description ?? existingVideo?.description,
      links: links ?? existingVideo?.links,
      clipsCount,
      createdAt: existingVideo?.createdAt || now,
      updatedAt: existingVideo?.updatedAt || now,
      hasCover,
      coverLastModified,
      coverSize,
      videoLastModified,
      videoSize,
      dataJsonLastModified,
      dataJsonSize,
    };

    const changed = hasVideoChanged(existingVideo, candidate);
    if (!changed && existingVideo) {
      return { video: existingVideo, changed: false };
    }

    return {
      video: {
        ...candidate,
        updatedAt: now,
      },
      changed: true,
    };
  }

  async scanVideos(
    target: DirectoryRef,
    onProgress?: (progress: ScanProgress) => void
  ): Promise<Video[]> {
    const rootDirHandle = target.handle;
    if (!rootDirHandle) {
      throw new Error('Root directory handle is required for Web scanning');
    }

    const folders: { name: string; handle: FileSystemDirectoryHandle }[] = [];

    // 1. 收集所有一级子目录
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const [name, handle] of (rootDirHandle as any).entries()) {
      if (handle.kind === 'directory' && !name.startsWith('.')) {
        folders.push({ name, handle: handle as FileSystemDirectoryHandle });
      }
    }

    // 2. 一次性读取现有视频记录并构建索引映射，消除扫描循环中的 N+1 数据库查询
    const allExistingVideos = await db.videos.toArray();
    const existingVideoMap = new Map<string, Video>();
    for (const v of allExistingVideos) {
      existingVideoMap.set(v.id, v);
    }

    const scannedVideos: Video[] = [];
    const videosToSave: Video[] = [];

    for (let i = 0; i < folders.length; i++) {
      const { name: folderName, handle: folderHandle } = folders[i];

      if (onProgress) {
        onProgress({
          totalFolders: folders.length,
          currentFolderIndex: i + 1,
          currentFolderName: folderName,
        });
      }

      try {
        const result = await this.scanSingleFolder(folderName, folderHandle, existingVideoMap);
        if (result) {
          scannedVideos.push(result.video);
          if (result.changed) {
            videosToSave.push(result.video);
          }
        }
      } catch (folderErr) {
        console.error(`Error scanning folder ${folderName}:`, folderErr);
      }
    }

    // 仅将发生实质变更的视频写入 IndexedDB，避免全表覆盖重写封面 Blob
    if (videosToSave.length > 0) {
      await saveVideos(videosToSave);
    }

    const scannedVideoIds = new Set(scannedVideos.map((v) => v.id));
    const staleVideoIds = allExistingVideos
      .filter((v) => !scannedVideoIds.has(v.id))
      .map((v) => v.id);

    if (staleVideoIds.length > 0) {
      await deleteVideos(staleVideoIds);
    }

    return scannedVideos;
  }

  /**
   * 增量扫描指定的子文件夹列表
   * @param target 根目录引用
   * @param folderNames 发生变动的一级子文件夹名称列表
   */
  async scanFolders(target: DirectoryRef, folderNames: string[]): Promise<boolean> {
    const rootDirHandle = target.handle;
    if (!rootDirHandle || folderNames.length === 0) {
      return false;
    }

    const uniqueFolders = Array.from(new Set(folderNames.filter((f) => f && !f.startsWith('.'))));
    if (uniqueFolders.length === 0) return false;

    const existingInFolders = await db.videos.where('folderName').anyOf(uniqueFolders).toArray();
    const existingVideoMap = new Map<string, Video>();
    for (const v of existingInFolders) {
      existingVideoMap.set(v.id, v);
    }

    const activeIds = new Set<string>();
    const videosToSave: Video[] = [];

    for (const folderName of uniqueFolders) {
      try {
        const folderHandle = await rootDirHandle.getDirectoryHandle(folderName);
        const result = await this.scanSingleFolder(folderName, folderHandle, existingVideoMap);
        if (result) {
          activeIds.add(result.video.id);
          if (result.changed) {
            videosToSave.push(result.video);
          }
        }
      } catch {
        // 子文件夹已删除或无法访问时，保留其旧记录在 staleVideoIds 中被清理
      }
    }

    if (videosToSave.length > 0) {
      await saveVideos(videosToSave);
    }

    const staleVideoIds = existingInFolders
      .filter((v) => !activeIds.has(v.id))
      .map((v) => v.id);

    if (staleVideoIds.length > 0) {
      await deleteVideos(staleVideoIds);
    }

    return videosToSave.length > 0 || staleVideoIds.length > 0;
  }
}
