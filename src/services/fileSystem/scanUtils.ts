import { Video, VideoLink } from '@/types/video';
import { Clip } from '@/types/clip';
import { db } from '@/db/database';

export const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.m4v', '.mkv'];
export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif'];

// 递归扫描时自动跳过的系统/无关目录名（小写）
export const IGNORED_DIR_NAMES = new Set([
  'node_modules',
  '@eadir',
  '$recycle.bin',
  'system volume information',
  '__macosx',
]);

// 规范化相对目录路径为 POSIX 风格（根目录返回 ""）
export function normalizeRelativeDir(dir: string): string {
  return dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/**
 * 拼接视频相对根目录的 POSIX 路径
 * @param folderName 相对目录路径（根目录为 ""）
 * @param fileName 视频文件名
 */
export function buildRelativeVideoPath(folderName: string, fileName: string): string {
  const cleanDir = normalizeRelativeDir(folderName);
  const cleanFile = fileName.replace(/^[\\/]+/, '');
  return cleanDir ? `${cleanDir}/${cleanFile}` : cleanFile;
}

// 去除文件扩展名
export function stripFileExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0) return fileName;
  return fileName.slice(0, lastDot);
}

// 获取相对目录路径的末级目录名
export function getLastPathSegment(relativeDir: string): string {
  const normalized = normalizeRelativeDir(relativeDir);
  if (!normalized) return '';
  const parts = normalized.split('/');
  return parts[parts.length - 1] || '';
}

// 判断目录名是否应在扫描时忽略
export function shouldIgnoreDirectoryName(name: string): boolean {
  if (!name || name.startsWith('.')) return true;
  return IGNORED_DIR_NAMES.has(name.toLowerCase());
}

// 判断文件名是否为受支持的视频文件
export function isVideoFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

// 判断文件名是否为受支持的图片文件
export function isImageFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

// 统一获取视频展示标题（兼容根目录平铺视频 folderName 为空的情况）
export function getVideoDisplayTitle(
  video: Pick<Video, 'name' | 'folderName' | 'fileName'>
): string {
  return (
    video.name ||
    getLastPathSegment(video.folderName) ||
    stripFileExtension(video.fileName) ||
    video.fileName
  );
}

/**
 * 为指定视频匹配同目录封面图片：
 * 1. 全场景优先同名封面（<stem>.* / <stem>-poster.* / <stem>-thumb.* / <stem>-cover.*）
 * 2. 仅当非根目录且目录内独占单个视频时，兜底匹配 cover.* 或目录内首张图片
 * @param videoFileName 视频文件名
 * @param imageNames 同目录下全部图片文件名列表
 * @param isExclusiveSubdir 是否为非根目录的单视频独占子目录
 */
export function findMatchingCover(
  videoFileName: string,
  imageNames: string[],
  isExclusiveSubdir: boolean
): string | null {
  if (imageNames.length === 0) return null;

  const lowerToOriginal = new Map<string, string>();
  const sortedImages = [...imageNames].sort((a, b) => a.localeCompare(b));
  for (const img of sortedImages) {
    lowerToOriginal.set(img.toLowerCase(), img);
  }

  const lowerStem = stripFileExtension(videoFileName).toLowerCase();
  const stemCandidates = [
    lowerStem,
    `${lowerStem}-poster`,
    `${lowerStem}-thumb`,
    `${lowerStem}-cover`,
  ];

  // 1. 优先同名封面匹配
  for (const prefix of stemCandidates) {
    for (const ext of IMAGE_EXTENSIONS) {
      const hit = lowerToOriginal.get(`${prefix}${ext}`);
      if (hit) return hit;
    }
  }

  // 2. 仅非根目录的单视频独占子目录才允许使用 cover.* 或目录内首图兜底
  if (isExclusiveSubdir) {
    for (const ext of IMAGE_EXTENSIONS) {
      const hit = lowerToOriginal.get(`cover${ext}`);
      if (hit) return hit;
    }
    return sortedImages[0] ?? null;
  }

  return null;
}

// 对比两份视频链接数组内容是否一致
function areLinksEqual(a?: VideoLink[], b?: VideoLink[]): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    if (listA[i].title !== listB[i].title || listA[i].url !== listB[i].url) {
      return false;
    }
  }
  return true;
}

/**
 * 对比两份片段列表的核心内容是否一致（避免无变更时重复删写 db.clips）
 * @param existing 数据库中已有片段
 * @param incoming 来自 library.json 的片段
 */
export function areClipsEqual(existing: Clip[], incoming: Clip[]): boolean {
  if (existing.length !== incoming.length) return false;

  const existingMap = new Map<string, Clip>();
  for (const clip of existing) {
    existingMap.set(clip.id, clip);
  }

  for (const next of incoming) {
    const prev = existingMap.get(next.id);
    if (!prev) return false;
    if (prev.startTime !== next.startTime || prev.endTime !== next.endTime) {
      return false;
    }
    const prevTags = prev.tags ?? [];
    const nextTags = next.tags ?? [];
    if (prevTags.length !== nextTags.length) return false;
    for (let i = 0; i < prevTags.length; i++) {
      if (prevTags[i] !== nextTags[i]) return false;
    }
  }

  return true;
}

/**
 * 仅当 library.json 中的片段集合与数据库不一致时执行事务更新，减少 IndexedDB 写入放大
 * @param videoId 视频 ID
 * @param clipsFromManifest 解析自 library.json 的片段列表（无 clips 字段时为 null）
 */
export async function syncClipsIfChanged(
  videoId: string,
  clipsFromManifest: Clip[] | null
): Promise<number> {
  if (clipsFromManifest === null) {
    return await db.clips.where('videoId').equals(videoId).count();
  }

  const existingClips = await db.clips.where('videoId').equals(videoId).toArray();
  if (areClipsEqual(existingClips, clipsFromManifest)) {
    return clipsFromManifest.length;
  }

  await db.transaction('rw', db.clips, async () => {
    await db.clips.where('videoId').equals(videoId).delete();
    if (clipsFromManifest.length > 0) {
      await db.clips.bulkPut(clipsFromManifest);
    }
  });

  return clipsFromManifest.length;
}

/**
 * 判断新扫描出的视频记录相较于数据库已有记录是否存在实质变更
 * @param existing 数据库中已有视频记录
 * @param candidate 新构建的视频记录
 */
export function hasVideoChanged(existing: Video | undefined, candidate: Video): boolean {
  if (!existing) return true;

  return (
    existing.name !== candidate.name ||
    existing.folderName !== candidate.folderName ||
    existing.fileName !== candidate.fileName ||
    existing.duration !== candidate.duration ||
    existing.category !== candidate.category ||
    existing.actor !== candidate.actor ||
    existing.description !== candidate.description ||
    existing.clipsCount !== candidate.clipsCount ||
    existing.hasCover !== candidate.hasCover ||
    existing.coverLastModified !== candidate.coverLastModified ||
    existing.coverSize !== candidate.coverSize ||
    existing.videoLastModified !== candidate.videoLastModified ||
    existing.videoSize !== candidate.videoSize ||
    existing.fingerprint !== candidate.fingerprint ||
    existing.thumbnail !== candidate.thumbnail ||
    !areLinksEqual(existing.links, candidate.links)
  );
}
