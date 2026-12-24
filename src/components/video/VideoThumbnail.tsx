import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/utils/cn';
import { getCoverRatioMetrics } from '@/utils/coverAspectRatio';
import { useSettingsStore } from '@/stores/settingsStore';

// 按 Blob 引用弱缓存已探测到的封面自然尺寸，从播放页返回视频库时首帧即可精准判定单页裁剪方向
const thumbnailNaturalSizeCache = new WeakMap<Blob, { width: number; height: number }>();

export interface CoverPreviewTriggerPayload {
  /** 原网格封面卡片容器节点 */
  sourceEl: HTMLElement;
  /** 触发放大的按钮节点 */
  triggerEl: HTMLElement | null;
  /** 已加载的封面 Object URL */
  initialImageUrl: string | null;
  /** 封面自然宽度 */
  naturalWidth: number;
  /** 封面自然高度 */
  naturalHeight: number;
  /** 当前缩略图是否处于单页正面裁剪状态 */
  isFrontCoverCropped: boolean;
  /** 点击瞬间测量的源卡片矩形 */
  initialRect: DOMRect;
  /** 点击瞬间测量的源卡片圆角（px） */
  initialBorderRadius: number;
}

interface VideoThumbnailProps {
  videoId?: string;
  thumbnailBlob?: Blob;
  alt: string;
  className?: string;
  hasCover?: boolean; // 是否拥有独立封面图片文件
  isPreviewing?: boolean; // 当前是否正处于 3D 翻转放大预览状态（原位置留白）
  /** 是否跳过懒加载观察器并同步创建图片 URL（用于反向过渡返回首帧即刻就绪） */
  eagerLoad?: boolean;
  onSelect?: (sourceEl: HTMLElement) => void;
  onOpenCoverPreview?: (payload: CoverPreviewTriggerPayload) => void;
}

export const VideoThumbnail: React.FC<VideoThumbnailProps> = ({
  videoId,
  thumbnailBlob,
  alt,
  className = '',
  hasCover = false,
  isPreviewing = false,
  eagerLoad = false,
  onSelect,
  onOpenCoverPreview,
}) => {
  const { t } = useTranslation();
  const { showSinglePageCover, coverAspectRatio, blurCovers } = useSettingsStore();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [isVisible, setIsVisible] = useState(eagerLoad);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(() =>
    thumbnailBlob ? (thumbnailNaturalSizeCache.get(thumbnailBlob) ?? null) : null
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const coverMetrics = useMemo(() => getCoverRatioMetrics(coverAspectRatio), [coverAspectRatio]);
  const effectiveVisible = isVisible || eagerLoad;

  // 懒加载观察器（eagerLoad 激活时跳过等待直接渲染）
  useEffect(() => {
    if (effectiveVisible) return;
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '150px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [effectiveVisible]);

  // 同步管理 Object URL 生命周期（使用 useLayoutEffect 确保返回过渡首帧在绘制前已就绪）
  useLayoutEffect(() => {
    if (!effectiveVisible || !thumbnailBlob || thumbnailBlob.size === 0) {
      setImageUrl(null);
      setHasLoadError(false);
      setNaturalSize(null);
      return;
    }

    const cachedSize = thumbnailNaturalSizeCache.get(thumbnailBlob);
    if (cachedSize) {
      setNaturalSize(cachedSize);
    }

    const url = URL.createObjectURL(thumbnailBlob);
    setHasLoadError(false);
    setImageUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [thumbnailBlob, effectiveVisible]);

  // 依据自定义封面比例阈值动态判定原图是否为双页展开封套
  const isSpread =
    naturalSize !== null &&
    naturalSize.height > 0 &&
    naturalSize.width / naturalSize.height > coverMetrics.spreadAspectThreshold;

  // 判断是否应用 Coverflow 正面单页封面裁剪（开启单页封面、有真实封面且为展开图）
  const isFrontCoverCropped = showSinglePageCover && hasCover && isSpread;
  const containerAspectRatio = showSinglePageCover
    ? `${coverMetrics.singleWidth} / ${coverMetrics.height}`
    : `${coverMetrics.width} / ${coverMetrics.height}`;

  /**
   * 点击右上角放大按钮：采集当前卡片几何位置与封面尺寸并触发 3D 翻转预览
   * @param e 按钮点击事件
   */
  const handleExpandClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    // 阻止事件冒泡，避免触发父级点击跳转至视频详情
    e.stopPropagation();
    const sourceEl = containerRef.current;
    if (!sourceEl || !onOpenCoverPreview) return;

    const initialRect = sourceEl.getBoundingClientRect();
    const parsedRadius = Number.parseFloat(getComputedStyle(sourceEl).borderRadius);
    const imgEl = imgRef.current;

    onOpenCoverPreview({
      sourceEl,
      triggerEl: e.currentTarget,
      initialImageUrl: imageUrl,
      naturalWidth: imgEl?.naturalWidth ?? 0,
      naturalHeight: imgEl?.naturalHeight ?? 0,
      isFrontCoverCropped,
      initialRect,
      initialBorderRadius: Number.isFinite(parsedRadius) ? parsedRadius : 8,
    });
  };

  return (
    <div
      ref={containerRef}
      data-video-card-id={videoId}
      aria-hidden={isPreviewing || undefined}
      onClick={() => {
        if (containerRef.current && onSelect) {
          onSelect(containerRef.current);
        }
      }}
      style={{ aspectRatio: containerAspectRatio }}
      className={cn(
        `bg-surface border-border shadow-subtle group/cover hover:shadow-card relative flex w-full
        cursor-pointer items-center justify-center overflow-hidden rounded-lg border
        transition-[translate,box-shadow] duration-300 ease-out`,
        !isPreviewing && 'hover:-translate-y-1',
        // 放大预览期间原位置留白占位，不引起网格回流且无残留重影
        isPreviewing && 'opacity-0 pointer-events-none',
        className
      )}
    >
      {imageUrl && !hasLoadError ? (
        <img
          ref={imgRef}
          src={imageUrl}
          alt={alt}
          data-vt-eager-img={eagerLoad ? 'true' : undefined}
          className={cn(
            'h-full w-full object-cover transition-[transform,scale,filter] duration-300',
            isFrontCoverCropped ? 'object-right' : 'object-center',
            blurCovers && 'blur-lg scale-120'
          )}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) {
              const size = { width: img.naturalWidth, height: img.naturalHeight };
              if (thumbnailBlob) {
                thumbnailNaturalSizeCache.set(thumbnailBlob, size);
              }
              setNaturalSize(size);
            }
          }}
          onError={() => {
            setHasLoadError(true);
          }}
        />
      ) : (
        <div className="text-foreground-muted flex flex-col items-center justify-center gap-1">
          <Icon icon="lucide:film" className="h-8 w-8 opacity-40" />
        </div>
      )}

      <button
        type="button"
        tabIndex={isPreviewing ? -1 : 0}
        aria-label={t('videos.viewCover')}
        title={t('videos.viewCover')}
        className="bg-surface/40 backdrop-blur-md absolute top-1.5 right-1.5 rounded-full p-1 opacity-0 transition-[opacity,background-color] duration-300 ease-out group-hover/cover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent hover:bg-surface/80 cursor-pointer"
        onClick={handleExpandClick}
      >
        <Icon icon="lucide:maximize-2" className="text-foreground h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
};
