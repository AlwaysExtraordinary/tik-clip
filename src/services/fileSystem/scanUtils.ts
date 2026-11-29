import { Video, VideoLink } from '@/types/video';
import { Clip } from '@/types/clip';
import { db } from '@/db/database';
import { generateClipId } from '@/utils/id';

export const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.m4v', '.mkv'];
export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif'];

/** 应用自身写入 data.json 的静默抑制窗口（毫秒），防止触发无意义的 Watcher 扫描 */
const SELF_WRITE_SUPPRESS_MS = 3000;

/** 记录近期由应用自身写入过的子文件夹名称及其静默截止时间戳 */
const selfWriteExpiryMap = new Map<string, number>();

/**
 * 标记指定子目录刚由应用自身执行了写入操作，短暂抑制文件监听器回环触发
 * @param folderName 子文件夹名称
 * @param ttlMs 抑制有效时长（毫秒）
 */
export function markFolderSelfWritten(folderName: string, ttlMs = SELF_WRITE_SUPPRESS_MS): void {
  const now = Date.now();
  selfWriteExpiryMap.set(folderName, now + ttlMs);

  // 顺手清理已过期条目，防止 Map 无限增长
  if (selfWriteExpiryMap.size > 32) {
    for (const [key, expiry] of selfWriteExpiryMap.entries()) {
      if (expiry <= now) {
        selfWriteExpiryMap.delete(key);
      }
    }
  }
}

/**
 * 判断指定子目录是否处于应用自身写入的静默抑制窗口内
 * @param folderName 子文件夹名称
 */
export function isFolderRecentlySelfWritten(folderName: string): boolean {
  const expiry = selfWriteExpiryMap.get(folderName);
  if (expiry === undefined) return false;
  if (Date.now() <= expiry) {
    return true;
  }
  selfWriteExpiryMap.delete(folderName);
  return false;
}

export interface ParsedDataJsonResult {
  hidden: boolean;
  displayName?: string;
  category?: string;
  actor?: string;
  description?: string;
  links?: VideoLink[];
  clips: Clip[] | null;
}

/**
 * 解析视频子目录下的 data.json 文本，提取元数据与片段列表
 * @param text data.json 原始字符串
 * @param videoId 对应视频 ID
 */
export function parseDataJsonText(text: string, videoId: string): ParsedDataJsonResult {
  const parsed = JSON.parse(text);
  if (parsed.hidden === true) {
    return { hidden: true, clips: null };
  }

  let displayName: string | undefined;
  let category: string | undefined;
  let actor: string | undefined;
  let description: string | undefined;
  let links: VideoLink[] | undefined;
  let clips: Clip[] | null = null;

  if (parsed.name && typeof parsed.name === 'string' && parsed.name.trim()) {
    displayName = parsed.name.trim();
  }

  if (parsed.category && typeof parsed.category === 'string') {
    category = parsed.category.trim();
  } else if (Array.isArray(parsed.category)) {
    category = parsed.category
      .filter((c: unknown): c is string => typeof c === 'string' && c.trim() !== '')
      .join(', ');
  } else if (Array.isArray(parsed.categories)) {
    category = parsed.categories
      .filter((c: unknown): c is string => typeof c === 'string' && c.trim() !== '')
      .join(', ');
  } else if (typeof parsed.categories === 'string' && parsed.categories.trim()) {
    category = parsed.categories.trim();
  } else if (Array.isArray(parsed.genre)) {
    category = parsed.genre
      .filter((c: unknown): c is string => typeof c === 'string' && c.trim() !== '')
      .join(', ');
  } else if (typeof parsed.genre === 'string' && parsed.genre.trim()) {
    category = parsed.genre.trim();
  } else if (Array.isArray(parsed.genres)) {
    category = parsed.genres
      .filter((c: unknown): c is string => typeof c === 'string' && c.trim() !== '')
      .join(', ');
  } else if (typeof parsed.genres === 'string' && parsed.genres.trim()) {
    category = parsed.genres.trim();
  }

  if (parsed.actor && typeof parsed.actor === 'string') {
    actor = parsed.actor.trim();
  } else if (Array.isArray(parsed.actors)) {
    actor = parsed.actors
      .filter((a: unknown): a is string => typeof a === 'string' && a.trim() !== '')
      .join(', ');
  } else if (typeof parsed.actors === 'string' && parsed.actors.trim()) {
    actor = parsed.actors.trim();
  }

  if (parsed.description && typeof parsed.description === 'string') {
    description = parsed.description.trim();
  }

  if (Array.isArray(parsed.links)) {
    links = parsed.links
      .filter(
        (l: unknown) =>
          typeof l === 'object' &&
          l !== null &&
          ((typeof (l as { title?: unknown }).title === 'string' &&
            (l as { title: string }).title.trim()) ||
            (typeof (l as { name?: unknown }).name === 'string' &&
              (l as { name: string }).name.trim())) &&
          typeof (l as { url?: unknown }).url === 'string' &&
          (l as { url: string }).url.trim()
      )
      .map((l: Record<string, unknown>) => ({
        title: String(l.title || l.name || '').trim(),
        url: String(l.url || '').trim(),
      }));
  }

  if (Array.isArray(parsed.clips)) {
    clips = parsed.clips
      .filter(
        (c: unknown) =>
          typeof c === 'object' &&
          c !== null &&
          'startTime' in c &&
          'endTime' in c &&
          typeof (c as { startTime: unknown }).startTime === 'number' &&
          typeof (c as { endTime: unknown }).endTime === 'number' &&
          !isNaN((c as { startTime: number }).startTime) &&
          !isNaN((c as { endTime: number }).endTime)
      )
      .map((c: Record<string, unknown>) => ({
        id: typeof c.id === 'string' && c.id ? c.id : generateClipId(),
        videoId,
        startTime: Number(c.startTime),
        endTime: Number(c.endTime),
        tags: Array.isArray(c.tags)
          ? c.tags
              .filter((t: unknown): t is string => typeof t === 'string' && t.trim() !== '')
              .map((t: string) => t.trim())
          : undefined,
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : Date.now(),
        updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : Date.now(),
      }));
  }

  return {
    hidden: false,
    displayName,
    category,
    actor,
    description,
    links,
    clips,
  };
}

/**
 * 对比两份视频链接数组内容是否一致
 * @param a 链接数组 A
 * @param b 链接数组 B
 */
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
 * @param incoming 来自 data.json 的片段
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
 * 仅当 data.json 中的片段集合与数据库不一致时执行事务更新，大幅减少 IndexedDB 写入放大
 * @param videoId 视频 ID
 * @param clipsFromDataJson 解析自 data.json 的片段列表（无 clips 字段时为 null）
 */
export async function syncClipsIfChanged(
  videoId: string,
  clipsFromDataJson: Clip[] | null
): Promise<number> {
  if (clipsFromDataJson === null) {
    return await db.clips.where('videoId').equals(videoId).count();
  }

  const existingClips = await db.clips.where('videoId').equals(videoId).toArray();
  if (areClipsEqual(existingClips, clipsFromDataJson)) {
    return clipsFromDataJson.length;
  }

  await db.transaction('rw', db.clips, async () => {
    await db.clips.where('videoId').equals(videoId).delete();
    if (clipsFromDataJson.length > 0) {
      await db.clips.bulkPut(clipsFromDataJson);
    }
  });

  return clipsFromDataJson.length;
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
    existing.dataJsonLastModified !== candidate.dataJsonLastModified ||
    existing.dataJsonSize !== candidate.dataJsonSize ||
    existing.thumbnail !== candidate.thumbnail ||
    !areLinksEqual(existing.links, candidate.links)
  );
}
