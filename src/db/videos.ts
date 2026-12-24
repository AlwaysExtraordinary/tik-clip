import { db, StoredVideoRecord } from '@/db/database';
import { Video } from '@/types/video';

const DEFAULT_THUMBNAIL_MIME = 'image/jpeg';
// 分批写入 IndexedDB，控制单次事务体积，避免 macOS WKWebView 大批量 IPC 阻塞
const BULK_PUT_BATCH_SIZE = 40;

interface CachedThumbnailBytes {
  data: ArrayBuffer;
  type: string;
}

// 缓存内存 Blob 对应的原始 ArrayBuffer，避免同一封面重复调用 arrayBuffer() 拷贝
const thumbnailBytesCache = new WeakMap<Blob, CachedThumbnailBytes>();
// 标记来自旧版 IndexedDB 原始 Blob 字段的对象，供扫描流程识别并自动迁移修复
const legacyPersistedBlobs = new WeakSet<Blob>();

// 将 ArrayBuffer 或 TypedArray 规范化为独立的非空 ArrayBuffer
function normalizeToArrayBuffer(input: unknown): ArrayBuffer | null {
  if (input instanceof ArrayBuffer) {
    return input.byteLength > 0 ? input : null;
  }
  if (ArrayBuffer.isView(input)) {
    if (input.byteLength === 0) return null;
    if (
      input.buffer instanceof ArrayBuffer &&
      input.byteOffset === 0 &&
      input.byteLength === input.buffer.byteLength
    ) {
      return input.buffer;
    }
    const copy = new Uint8Array(input.byteLength);
    copy.set(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    return copy.buffer;
  }
  return null;
}

/**
 * 由原始二进制字节构造内存态封面 Blob 并缓存底层 ArrayBuffer
 * @param bytes 封面图片字节（ArrayBuffer 或 Uint8Array）
 * @param type 图片 MIME 类型
 */
export function createThumbnailBlob(
  bytes: ArrayBuffer | Uint8Array,
  type = DEFAULT_THUMBNAIL_MIME
): Blob | undefined {
  const buffer = normalizeToArrayBuffer(bytes);
  if (!buffer) return undefined;
  const resolvedType = type || DEFAULT_THUMBNAIL_MIME;
  const blob = new Blob([buffer], { type: resolvedType });
  thumbnailBytesCache.set(blob, { data: buffer, type: resolvedType });
  return blob;
}

// 判断封面 Blob 是否源自旧版 IndexedDB 直接存储的 Blob 字段
export function isLegacyPersistedThumbnail(blob: Blob | undefined): boolean {
  return Boolean(blob && legacyPersistedBlobs.has(blob));
}

// 将任意 Blob 安全提取为 ArrayBuffer 与 MIME（遇到 WKWebView 失效 Blob 时返回 null 而非抛错）
async function extractBlobBytes(blob: Blob | undefined): Promise<CachedThumbnailBytes | null> {
  if (!(blob instanceof Blob) || blob.size === 0) {
    return null;
  }

  const cached = thumbnailBytesCache.get(blob);
  if (cached && cached.data.byteLength > 0) {
    return cached;
  }

  try {
    const buffer = await blob.arrayBuffer();
    if (buffer.byteLength === 0) {
      return null;
    }
    const entry: CachedThumbnailBytes = {
      data: buffer,
      type: blob.type || DEFAULT_THUMBNAIL_MIME,
    };
    thumbnailBytesCache.set(blob, entry);
    return entry;
  } catch (err) {
    console.warn('Failed to read thumbnail blob bytes:', err);
    return null;
  }
}

/**
 * 将外部或旧版 IndexedDB Blob 实体化为全新内存态 Blob（无法读取时返回 undefined）
 * @param blob 待实体化的封面 Blob
 */
export async function materializeThumbnailBlob(blob: Blob | undefined): Promise<Blob | undefined> {
  const bytes = await extractBlobBytes(blob);
  if (!bytes) return undefined;
  return createThumbnailBlob(bytes.data, bytes.type);
}

// 将 IndexedDB 原始记录还原为业务层 Video（将 ArrayBuffer 还原为安全内存 Blob）
function hydrateVideoRecord(record: StoredVideoRecord): Video {
  const { thumbnailData, thumbnailType, thumbnail: legacyBlob, ...rest } = record;

  const buffer = normalizeToArrayBuffer(thumbnailData);
  if (buffer) {
    return {
      ...rest,
      thumbnail: createThumbnailBlob(buffer, thumbnailType || DEFAULT_THUMBNAIL_MIME),
    };
  }

  if (legacyBlob instanceof Blob && legacyBlob.size > 0) {
    legacyPersistedBlobs.add(legacyBlob);
    return {
      ...rest,
      thumbnail: legacyBlob,
    };
  }

  return {
    ...rest,
    thumbnail: undefined,
  };
}

// 将业务层 Video 序列化为 IndexedDB 存储记录（严禁写入 Blob/File，统一落盘 ArrayBuffer）
async function serializeVideoForDb(video: Video): Promise<StoredVideoRecord> {
  const { thumbnail, ...rest } = video;
  const record: StoredVideoRecord = { ...rest };

  const bytes = await extractBlobBytes(thumbnail);
  if (bytes) {
    record.thumbnailData = bytes.data;
    record.thumbnailType = bytes.type;
  }

  return record;
}

/**
 * 获取数据库中存储的所有视频列表
 * @returns 视频列表
 */
export async function getAllVideos(): Promise<Video[]> {
  const records = await db.videos.toArray();
  return records.map(hydrateVideoRecord);
}

/**
 * 获取所有视频的基础元数据（跳过封面 Blob 还原，适用于片段流等不展示封面的场景）
 * @returns 不含封面 Blob 的视频元数据列表
 */
export async function getAllVideosWithoutThumbnails(): Promise<Video[]> {
  const records = await db.videos.toArray();
  return records.map((record) => {
    const {
      thumbnailData: _thumbnailData,
      thumbnailType: _thumbnailType,
      thumbnail: _legacyBlob,
      ...rest
    } = record;
    void _thumbnailData;
    void _thumbnailType;
    void _legacyBlob;
    return rest;
  });
}

/**
 * 根据视频 ID 获取单个视频信息
 * @param id 视频 ID
 * @returns 视频对象或未找到时返回 undefined
 */
export async function getVideoById(id: string): Promise<Video | undefined> {
  const record = await db.videos.get(id);
  return record ? hydrateVideoRecord(record) : undefined;
}

/**
 * 保存或更新单个视频信息
 * @param video 要保存的视频对象
 */
export async function saveVideo(video: Video): Promise<void> {
  const record = await serializeVideoForDb(video);
  await db.videos.put(record);
}

/**
 * 批量保存或更新视频列表
 * @param videos 要保存的视频列表
 */
export async function saveVideos(videos: Video[]): Promise<void> {
  if (videos.length === 0) return;

  const records: StoredVideoRecord[] = [];
  for (const video of videos) {
    records.push(await serializeVideoForDb(video));
  }

  for (let i = 0; i < records.length; i += BULK_PUT_BATCH_SIZE) {
    await db.videos.bulkPut(records.slice(i, i + BULK_PUT_BATCH_SIZE));
  }
}

/**
 * 安全局部更新指定视频字段（自动剥离并迁移旧版 Blob 字段，避免 WKWebView 更新抛错）
 * @param id 视频 ID
 * @param changes 待更新的非封面字段补丁
 */
export async function updateVideo(
  id: string,
  changes: Partial<Omit<Video, 'id' | 'thumbnail'>>
): Promise<number> {
  const existing = await db.videos.get(id);
  if (!existing) return 0;

  // 在开启事务前异步读取旧版 Blob，避免非 IDB 异步操作导致事务提前提交
  let migratedBytes: CachedThumbnailBytes | null = null;
  if (!normalizeToArrayBuffer(existing.thumbnailData) && existing.thumbnail instanceof Blob) {
    migratedBytes = await extractBlobBytes(existing.thumbnail);
  }

  return await db.transaction('rw', db.videos, async () => {
    const latest = await db.videos.get(id);
    if (!latest) return 0;

    const { thumbnail: _legacyBlob, ...rest } = latest;
    void _legacyBlob;

    const next: StoredVideoRecord = {
      ...rest,
      ...changes,
    };

    if (!normalizeToArrayBuffer(next.thumbnailData) && migratedBytes) {
      next.thumbnailData = migratedBytes.data;
      next.thumbnailType = migratedBytes.type;
    }

    await db.videos.put(next);
    return 1;
  });
}

/**
 * 更新指定视频的关联片段数量和更新时间
 * @param videoId 视频 ID
 * @param count 最新的片段数量
 */
export async function updateVideoClipsCount(videoId: string, count: number): Promise<void> {
  await updateVideo(videoId, {
    clipsCount: count,
    updatedAt: Date.now(),
  });
}

/**
 * 删除指定视频及其关联的所有剪辑片段（数据库事务操作）
 * @param id 视频 ID
 */
export async function deleteVideo(id: string): Promise<void> {
  await db.transaction('rw', db.videos, db.clips, async () => {
    await db.videos.delete(id);
    await db.clips.where('videoId').equals(id).delete();
  });
}

/**
 * 批量删除指定视频及其关联的所有剪辑片段（数据库事务操作）
 * @param ids 要删除的视频 ID 列表
 */
export async function deleteVideos(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction('rw', db.videos, db.clips, async () => {
    await db.videos.bulkDelete(ids);
    await db.clips.where('videoId').anyOf(ids).delete();
  });
}
