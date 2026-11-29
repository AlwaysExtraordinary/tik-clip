/** 缩略图基准宽度（像素），高度根据视频宽高比动态计算 */
export const THUMB_BASE_WIDTH = 200;
/** 缩略图最大高度限制，防止竖屏视频缩略图过高 */
export const THUMB_MAX_HEIGHT = 250;

/** 单个视频的 LRU 缓存最大容量 */
export const MAX_CACHE_SIZE = 60;
/** 模块级最多保留缓存的视频数量 */
const MAX_CACHED_VIDEOS = 5;

/** 控制栏卸载后离屏解码器保活宽限时长（毫秒），避免控制栏自动隐藏 1.3s 后反复销毁重建 */
const OFFSCREEN_IDLE_RELEASE_MS = 15000;

/** 模块级跨挂载缩略图帧缓存：cacheKey -> (quantizedTime -> dataUrl) */
const globalFrameCache = new Map<string, Map<number, string>>();
/** 模块级视频缩略图尺寸缓存：cacheKey -> { width, height } */
export const globalThumbSizeCache = new Map<string, { width: number; height: number }>();

export interface OffscreenDecoderEntry {
  cacheKey: string;
  videoUrl: string;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  isReady: boolean;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

/** 模块级活跃离屏解码器单例，跨控制栏显隐周期复用，杜绝反复从磁盘重载视频头 */
let activeOffscreenDecoder: OffscreenDecoderEntry | null = null;

// 彻底释放当前活跃的离屏解码器并从 DOM 移除
function disposeOffscreenDecoder(): void {
  const entry = activeOffscreenDecoder;
  if (!entry) return;

  if (entry.cleanupTimer) {
    clearTimeout(entry.cleanupTimer);
    entry.cleanupTimer = null;
  }
  activeOffscreenDecoder = null;

  entry.video.pause();
  entry.video.removeAttribute('src');
  entry.video.load();
  if (entry.video.parentNode) {
    entry.video.parentNode.removeChild(entry.video);
  }
}

/**
 * 当外部即将撤销某个 Blob URL 时调用，确保离屏解码器不再持有已失效的 URL 引用
 * @param url 即将撤销的媒体 URL
 */
export function releaseThumbnailVideoByUrl(url: string | null | undefined): void {
  if (!url || !activeOffscreenDecoder) return;
  if (activeOffscreenDecoder.videoUrl === url) {
    disposeOffscreenDecoder();
  }
}

/**
 * 获取或复用指定视频的离屏解码器实例
 * @param cacheKey 稳定缓存键
 * @param videoUrl 视频源 URL
 */
export function acquireOffscreenDecoder(cacheKey: string, videoUrl: string): OffscreenDecoderEntry {
  if (
    activeOffscreenDecoder &&
    activeOffscreenDecoder.cacheKey === cacheKey &&
    activeOffscreenDecoder.videoUrl === videoUrl
  ) {
    if (activeOffscreenDecoder.cleanupTimer) {
      clearTimeout(activeOffscreenDecoder.cleanupTimer);
      activeOffscreenDecoder.cleanupTimer = null;
    }
    return activeOffscreenDecoder;
  }

  disposeOffscreenDecoder();

  const cachedSize = globalThumbSizeCache.get(cacheKey);

  const video = document.createElement('video');
  // 设置 crossOrigin 为 anonymous，防止 Tauri 自定义协议跨域污染 Canvas 导致 toDataURL 失败
  video.crossOrigin = 'anonymous';
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  // 隐藏在 DOM 外，不可见不可交互
  video.style.position = 'fixed';
  video.style.top = '-9999px';
  video.style.left = '-9999px';
  video.style.width = '1px';
  video.style.height = '1px';
  video.style.opacity = '0';
  video.style.pointerEvents = 'none';
  video.src = videoUrl;
  document.body.appendChild(video);

  const canvas = document.createElement('canvas');
  canvas.width = cachedSize?.width ?? THUMB_BASE_WIDTH;
  canvas.height = cachedSize?.height ?? 90;

  const entry: OffscreenDecoderEntry = {
    cacheKey,
    videoUrl,
    video,
    canvas,
    isReady: video.readyState >= 1,
    cleanupTimer: null,
  };

  activeOffscreenDecoder = entry;
  return entry;
}

/**
 * 组件卸载时延迟释放离屏解码器，在宽限期内再次悬停可直接复用免重载
 * @param entry 离屏解码器实例
 */
export function scheduleOffscreenDecoderRelease(entry: OffscreenDecoderEntry): void {
  if (activeOffscreenDecoder !== entry) return;
  if (entry.cleanupTimer) {
    clearTimeout(entry.cleanupTimer);
  }
  entry.cleanupTimer = setTimeout(() => {
    if (activeOffscreenDecoder === entry) {
      disposeOffscreenDecoder();
    }
  }, OFFSCREEN_IDLE_RELEASE_MS);
}

/**
 * 获取或创建指定缓存键对应的帧缓存 Map（按最近使用维护视频级 LRU）
 * @param cacheKey 稳定视频缓存键
 */
export function getVideoFrameCache(cacheKey: string): Map<number, string> {
  let cache = globalFrameCache.get(cacheKey);
  if (cache) {
    // 刷新 LRU 顺序
    globalFrameCache.delete(cacheKey);
    globalFrameCache.set(cacheKey, cache);
    return cache;
  }

  cache = new Map<number, string>();
  globalFrameCache.set(cacheKey, cache);
  if (globalFrameCache.size > MAX_CACHED_VIDEOS) {
    const oldestKey = globalFrameCache.keys().next().value;
    if (oldestKey !== undefined) {
      globalFrameCache.delete(oldestKey);
      globalThumbSizeCache.delete(oldestKey);
    }
  }
  return cache;
}
