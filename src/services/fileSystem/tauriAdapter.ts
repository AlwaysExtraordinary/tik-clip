import { Video, VideoLink } from '@/types/video';
import { Clip } from '@/types/clip';
import { DirectoryRef, IFileSystemAdapter, ScanProgress, VideoMediaSource } from './types';
import { generateVideoId } from '@/utils/id';
import { generateVideoThumbnail, getVideoDuration } from '@/services/thumbnail';
import { deleteVideos, saveVideos } from '@/db/videos';
import { db } from '@/db/database';
import { convertFileSrc, isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { readDir, readFile, readTextFile, writeTextFile, stat } from '@tauri-apps/plugin-fs';
import {
  VIDEO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  markFolderSelfWritten,
  parseDataJsonText,
  syncClipsIfChanged,
  hasVideoChanged,
} from './scanUtils';

function joinPath(base: string, ...segments: string[]): string {
  let result = base.replace(/[\\/]+$/, '');
  const isWindows = base.includes('\\') || /^[a-zA-Z]:/.test(base);
  const sep = isWindows ? '\\' : '/';

  for (const seg of segments) {
    const cleanSeg = seg.replace(/^[\\/]+/, '').replace(/[\\/]+$/, '');
    if (cleanSeg) {
      result += sep + cleanSeg;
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

  /**
   * 静默查询目录权限状态（Tauri 下依赖本地文件路径有效性）
   */
  async queryPermission(target: DirectoryRef): Promise<boolean> {
    return Boolean(target.path);
  }

  /**
   * 请求目录权限（Tauri 原生桌面端无需浏览器弹窗）
   */
  async requestPermission(target: DirectoryRef): Promise<boolean> {
    return Boolean(target.path);
  }

  /**
   * 验证目录读写权限
   */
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
    const fullPath = joinPath(target.path, folderName, fileName);
    const streamUrl = convertFileSrc(fullPath, 'stream');
    return {
      type: 'url',
      src: streamUrl,
    };
  }

  async getImageBlob(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<Blob | null> {
    if (!target.path) return null;
    try {
      const fullPath = joinPath(target.path, folderName, fileName);
      const bytes = await readFile(fullPath);
      const ext = fileName.split('.').pop()?.toLowerCase() || 'jpeg';
      const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      return new Blob([bytes], { type: mime });
    } catch {
      return null;
    }
  }

  async getDataJson(
    target: DirectoryRef,
    folderName: string,
    fileName = 'data.json'
  ): Promise<Record<string, unknown> | null> {
    if (!target.path) return null;
    try {
      const fullPath = joinPath(target.path, folderName, fileName);
      const text = await readTextFile(fullPath);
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
    if (!target.path) {
      throw new Error('Directory path is missing in Tauri environment');
    }
    markFolderSelfWritten(folderName);
    const fullPath = joinPath(target.path, folderName, fileName);
    await writeTextFile(fullPath, JSON.stringify(data, null, 2) + '\n');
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
   * @param rootPath 根目录绝对路径
   * @param folderName 子文件夹名称
   * @param existingVideoMap 现有视频记录映射表
   */
  private async scanSingleFolder(
    rootPath: string,
    folderName: string,
    existingVideoMap: Map<string, Video>
  ): Promise<{ video: Video; changed: boolean } | null> {
    const folderFullPath = joinPath(rootPath, folderName);
    const folderEntries = await readDir(folderFullPath);

    let videoFileName = '';
    let coverFileName = '';
    let fallbackImageFileName = '';
    let dataJsonFileName = '';

    for (const fileEntry of folderEntries) {
      if (fileEntry.isFile) {
        const fileName = fileEntry.name;
        const lowerName = fileName.toLowerCase();

        if (!videoFileName && VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
          videoFileName = fileName;
        }

        if (
          !coverFileName &&
          lowerName.startsWith('cover.') &&
          IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
        ) {
          coverFileName = fileName;
        } else if (
          !fallbackImageFileName &&
          IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
        ) {
          fallbackImageFileName = fileName;
        }

        if (lowerName === 'data.json') {
          dataJsonFileName = fileName;
        }
      }
    }

    if (!videoFileName) {
      return null;
    }

    const activeCoverFileName = coverFileName || fallbackImageFileName;
    const videoId = generateVideoId(folderName, videoFileName);
    const existingVideo = existingVideoMap.get(videoId);

    // 校验 data.json 修改时间与大小，未变更时跳过磁盘全文读取与 JSON 解析
    let displayName = folderName;
    let category: string | undefined = undefined;
    let actor: string | undefined = undefined;
    let description: string | undefined = undefined;
    let links: VideoLink[] | undefined = undefined;
    let clipsCount: number;
    let dataJsonLastModified: number | undefined = undefined;
    let dataJsonSize: number | undefined = undefined;

    if (dataJsonFileName) {
      try {
        const dataJsonFullPath = joinPath(folderFullPath, dataJsonFileName);
        const dataJsonStat = await stat(dataJsonFullPath);
        dataJsonLastModified = dataJsonStat.mtime ? new Date(dataJsonStat.mtime).getTime() : 0;
        dataJsonSize = dataJsonStat.size;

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
          const text = await readTextFile(dataJsonFullPath);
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

    const videoFullPath = joinPath(folderFullPath, videoFileName);
    const videoStatInfo = await stat(videoFullPath);
    const videoLastModified = videoStatInfo.mtime ? new Date(videoStatInfo.mtime).getTime() : 0;
    const videoSize = videoStatInfo.size;
    const videoStreamUrl = convertFileSrc(videoFullPath, 'stream');

    let thumbnailBlob: Blob | undefined = undefined;
    let duration: number;
    let hasCover: boolean;
    let coverLastModified: number | undefined = undefined;
    let coverSize: number | undefined = undefined;

    if (activeCoverFileName) {
      hasCover = true;
      try {
        const coverFullPath = joinPath(folderFullPath, activeCoverFileName);
        const coverStatInfo = await stat(coverFullPath);
        coverLastModified = coverStatInfo.mtime ? new Date(coverStatInfo.mtime).getTime() : 0;
        coverSize = coverStatInfo.size;

        const isCoverUnchanged =
          existingVideo?.hasCover === true &&
          existingVideo.coverLastModified === coverLastModified &&
          existingVideo.coverSize === coverSize &&
          !!existingVideo.thumbnail;

        if (isCoverUnchanged) {
          thumbnailBlob = existingVideo.thumbnail;
        } else {
          const coverBytes = await readFile(coverFullPath);
          const ext = activeCoverFileName.split('.').pop()?.toLowerCase() || 'jpeg';
          const mime =
            ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
          thumbnailBlob = new Blob([coverBytes], { type: mime });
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
          duration = await getVideoDuration(videoStreamUrl);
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
          const thumbResult = await generateVideoThumbnail(videoStreamUrl);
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
    const rootPath = target.path;
    if (!rootPath) {
      throw new Error('Root path is required for Tauri scanning');
    }

    // 1. 获取一级目录
    const rootEntries = await readDir(rootPath);
    const subfolders = rootEntries.filter(
      (entry) => entry.isDirectory && !entry.name.startsWith('.')
    );

    // 2. 一次性读取现有视频记录并构建索引映射，消除扫描循环中的 N+1 数据库查询
    const allExistingVideos = await db.videos.toArray();
    const existingVideoMap = new Map<string, Video>();
    for (const v of allExistingVideos) {
      existingVideoMap.set(v.id, v);
    }

    const scannedVideos: Video[] = [];
    const videosToSave: Video[] = [];

    for (let i = 0; i < subfolders.length; i++) {
      const folderName = subfolders[i].name;

      if (onProgress) {
        onProgress({
          totalFolders: subfolders.length,
          currentFolderIndex: i + 1,
          currentFolderName: folderName,
        });
      }

      try {
        const result = await this.scanSingleFolder(rootPath, folderName, existingVideoMap);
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
   * 增量扫描指定的子文件夹列表，仅处理变动目录并按差异落库
   * @param target 根目录引用
   * @param folderNames 发生变动的一级子文件夹名称列表
   */
  async scanFolders(target: DirectoryRef, folderNames: string[]): Promise<boolean> {
    const rootPath = target.path;
    if (!rootPath || folderNames.length === 0) {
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
        const result = await this.scanSingleFolder(rootPath, folderName, existingVideoMap);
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
