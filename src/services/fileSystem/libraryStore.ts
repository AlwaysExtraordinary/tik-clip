import { VideoLink } from '@/types/video';
import { Clip } from '@/types/clip';
import { DirectoryRef } from './types';
import { generateClipId } from '@/utils/id';

export const LIBRARY_DIR_NAME = '.tikclip';
export const LIBRARY_FILE_NAME = 'library.json';
export const LIBRARY_BACKUP_FILE_NAME = 'library.backup.json';

const SELF_WRITE_SUPPRESS_MS = 2500;

let lastLibrarySelfWriteExpiry = 0;

// 按根目录串行化 library.json 的读-改-写操作，防止并发修改相互覆盖
const mutationQueues = new Map<string, Promise<void>>();

export interface LibraryClipRecord {
  id: string;
  startTime: number;
  endTime: number;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export interface LibraryVideoRecord {
  path: string;
  size: number;
  fingerprint: string;
  name?: string;
  category?: string;
  actor?: string;
  description?: string;
  links?: VideoLink[];
  hidden?: boolean;
  clips?: LibraryClipRecord[];
  createdAt?: number;
  updatedAt?: number;
}

export interface LibraryManifest {
  schemaVersion: 1;
  updatedAt: number;
  videos: Record<string, LibraryVideoRecord>;
}

// 标记应用自身刚刚写入 .tikclip/library.json，短暂抑制 Watcher 回环
export function markLibrarySelfWritten(ttlMs = SELF_WRITE_SUPPRESS_MS): void {
  lastLibrarySelfWriteExpiry = Date.now() + ttlMs;
}

// 判断当前是否处于应用自身写入 library.json 的静默窗口内
export function isLibraryRecentlySelfWritten(): boolean {
  return Date.now() <= lastLibrarySelfWriteExpiry;
}

// 创建空库清单对象
export function createEmptyManifest(): LibraryManifest {
  return {
    schemaVersion: 1,
    updatedAt: Date.now(),
    videos: {},
  };
}

// 规范化单条视频记录中的链接列表
function normalizeLinks(raw: unknown): VideoLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result = raw
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { title?: unknown }).title === 'string' &&
        (item as { title: string }).title.trim() !== '' &&
        typeof (item as { url?: unknown }).url === 'string' &&
        (item as { url: string }).url.trim() !== ''
    )
    .map((item) => ({
      title: String(item.title).trim(),
      url: String(item.url).trim(),
    }));
  return result.length > 0 ? result : undefined;
}

// 规范化单条视频记录中的片段列表
function normalizeClips(raw: unknown): LibraryClipRecord[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { startTime?: unknown }).startTime === 'number' &&
        typeof (item as { endTime?: unknown }).endTime === 'number' &&
        !Number.isNaN((item as { startTime: number }).startTime) &&
        !Number.isNaN((item as { endTime: number }).endTime)
    )
    .map((item) => ({
      id: typeof item.id === 'string' && item.id ? item.id : generateClipId(),
      startTime: Number(item.startTime),
      endTime: Number(item.endTime),
      tags: Array.isArray(item.tags)
        ? item.tags
            .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
            .map((t) => t.trim())
        : [],
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
    }));
}

/**
 * 解析 .tikclip/library.json 原始文本
 * @param text JSON 字符串
 */
export function parseLibraryManifest(text: string): LibraryManifest | null {
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.videos !== 'object') {
      return null;
    }

    const videos: Record<string, LibraryVideoRecord> = {};
    for (const [id, raw] of Object.entries(parsed.videos as Record<string, unknown>)) {
      if (!id || !raw || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      if (typeof entry.path !== 'string' || !entry.path.trim()) continue;

      const normalizedPath = entry.path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const record: LibraryVideoRecord = {
        path: normalizedPath,
        size: typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : 0,
        fingerprint: typeof entry.fingerprint === 'string' ? entry.fingerprint : '',
      };

      if (typeof entry.name === 'string' && entry.name.trim()) {
        record.name = entry.name.trim();
      }
      if (typeof entry.category === 'string' && entry.category.trim()) {
        record.category = entry.category.trim();
      }
      if (typeof entry.actor === 'string' && entry.actor.trim()) {
        record.actor = entry.actor.trim();
      }
      if (typeof entry.description === 'string' && entry.description.trim()) {
        record.description = entry.description.trim();
      }
      const links = normalizeLinks(entry.links);
      if (links) {
        record.links = links;
      }
      if (entry.hidden === true) {
        record.hidden = true;
      }
      const clips = normalizeClips(entry.clips);
      if (clips) {
        record.clips = clips;
      }
      if (typeof entry.createdAt === 'number') {
        record.createdAt = entry.createdAt;
      }
      if (typeof entry.updatedAt === 'number') {
        record.updatedAt = entry.updatedAt;
      }

      videos[id] = record;
    }

    return {
      schemaVersion: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      videos,
    };
  } catch {
    return null;
  }
}

/**
 * 将 LibraryClipRecord 列表转换为业务层 Clip 列表
 * @param videoId 视频 ID
 * @param records 清单片段记录
 */
export function toClipsFromLibraryRecords(
  videoId: string,
  records: LibraryClipRecord[] | undefined
): Clip[] | null {
  if (!records) return null;
  return records.map((c) => ({
    id: c.id,
    videoId,
    startTime: c.startTime,
    endTime: c.endTime,
    tags: c.tags.length > 0 ? c.tags : undefined,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }));
}

/**
 * 序列化库清单为格式化的 JSON 文本
 * @param manifest 库清单对象
 */
export function serializeLibraryManifest(manifest: LibraryManifest): string {
  return (
    JSON.stringify(
      {
        schemaVersion: 1,
        updatedAt: manifest.updatedAt,
        videos: manifest.videos,
      },
      null,
      2
    ) + '\n'
  );
}

// 获取目录队列键
function getQueueKey(target: DirectoryRef): string {
  return target.path || `web:${target.name}`;
}

// Web 端读取 .tikclip/library.json（损坏或缺失时自动回退 library.backup.json）
async function readWebLibraryText(rootHandle: FileSystemDirectoryHandle): Promise<string | null> {
  let libDir: FileSystemDirectoryHandle;
  try {
    libDir = await rootHandle.getDirectoryHandle(LIBRARY_DIR_NAME);
  } catch {
    return null;
  }

  for (const fileName of [LIBRARY_FILE_NAME, LIBRARY_BACKUP_FILE_NAME]) {
    try {
      const fileHandle = await libDir.getFileHandle(fileName);
      const file = await fileHandle.getFile();
      const text = await file.text();
      if (text.trim() && parseLibraryManifest(text)) {
        return text;
      }
    } catch {
      // 忽略单文件缺失或损坏，尝试下一候选
    }
  }

  return null;
}

// Web 端写入 .tikclip/library.json（写入前自动轮转备份至 library.backup.json）
async function writeWebLibraryText(
  rootHandle: FileSystemDirectoryHandle,
  content: string
): Promise<void> {
  const libDir = await rootHandle.getDirectoryHandle(LIBRARY_DIR_NAME, { create: true });

  // 备份现有有效主文件
  try {
    const prevHandle = await libDir.getFileHandle(LIBRARY_FILE_NAME);
    const prevText = await (await prevHandle.getFile()).text();
    if (prevText.trim()) {
      const backupHandle = await libDir.getFileHandle(LIBRARY_BACKUP_FILE_NAME, { create: true });
      const backupWritable = await backupHandle.createWritable();
      await backupWritable.write(prevText);
      await backupWritable.close();
    }
  } catch {
    // 首次创建或无旧文件时忽略备份错误
  }

  // 浏览器 createWritable 内部采用 swap 临时文件并在 close 时原子替换
  const mainHandle = await libDir.getFileHandle(LIBRARY_FILE_NAME, { create: true });
  const writable = await mainHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

/**
 * 读取根目录下的 .tikclip/library.json 清单（双端统一入口）
 * @param target 根目录引用
 */
export async function readLibraryManifest(target: DirectoryRef): Promise<LibraryManifest> {
  let rawText: string | null = null;

  if (target.path) {
    const { invoke } = await import('@tauri-apps/api/core');
    rawText = await invoke<string | null>('read_library_file', { rootPath: target.path });
  } else if (target.handle) {
    rawText = await readWebLibraryText(target.handle);
  }

  if (!rawText) {
    return createEmptyManifest();
  }

  return parseLibraryManifest(rawText) ?? createEmptyManifest();
}

/**
 * 将库清单原子持久化至 .tikclip/library.json（双端统一入口）
 * @param target 根目录引用
 * @param manifest 最新库清单
 */
export async function writeLibraryManifest(
  target: DirectoryRef,
  manifest: LibraryManifest
): Promise<void> {
  const nextManifest: LibraryManifest = {
    schemaVersion: 1,
    updatedAt: Date.now(),
    videos: manifest.videos,
  };
  const content = serializeLibraryManifest(nextManifest);

  markLibrarySelfWritten();
  try {
    if (target.path) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('write_library_file', { rootPath: target.path, content });
    } else if (target.handle) {
      await writeWebLibraryText(target.handle, content);
    } else {
      throw new Error('Directory reference is missing path and handle');
    }
  } finally {
    markLibrarySelfWritten();
  }
}

/**
 * 串行执行 library.json 的读-改-写事务，避免并发写入相互覆盖
 * @param target 根目录引用
 * @param mutator 变更回调，返回 true 时写回磁盘
 */
export async function mutateLibraryManifest(
  target: DirectoryRef,
  mutator: (manifest: LibraryManifest) => Promise<boolean> | boolean
): Promise<LibraryManifest> {
  const key = getQueueKey(target);
  const previous = mutationQueues.get(key) ?? Promise.resolve();

  let resultManifest: LibraryManifest = createEmptyManifest();
  const current = previous
    .catch(() => {})
    .then(async () => {
      const manifest = await readLibraryManifest(target);
      const dirty = await mutator(manifest);
      if (dirty) {
        await writeLibraryManifest(target, manifest);
      }
      resultManifest = manifest;
    });

  mutationQueues.set(key, current);
  try {
    await current;
  } finally {
    if (mutationQueues.get(key) === current) {
      mutationQueues.delete(key);
    }
  }

  return resultManifest;
}
