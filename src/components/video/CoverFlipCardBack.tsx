import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Video } from '@/types/video';
import { CoverCardBackPalette } from '@/components/coverflow/three/coverThemePalette';
import { isTauri } from '@/services/fileSystem/index';
import { openUrlInPreferredBrowser, searchVideoInBrowser } from '@/utils/browserNavigation';
import { useSettingsStore } from '@/stores/settingsStore';
import { getCoverRatioMetrics } from '@/utils/coverAspectRatio';
import { parseTagList } from '@/utils/common';
import { formatTime } from '@/utils/time';
import { cn } from '@/utils/cn';

interface CoverFlipCardBackProps {
  /** 当前展示的视频数据 */
  video: Video;
  /** 已解码的封面图像地址（用于背面精致小图呼应） */
  coverUrl: string | null;
  /** 是否处于单页正面封面展示模式 */
  isSinglePageDisplay: boolean;
  /** 当前卡片目标展示尺寸，用于判定完整封面左右排版或紧凑上下排版 */
  cardSize: { width: number; height: number };
  /** 从封面提取并适配深浅主题的背面配色板 */
  palette: CoverCardBackPalette;
  /** 翻转回封面正面的回调 */
  onFlipBack: () => void;
  /** 关闭预览层的回调 */
  onClose: () => void;
  /** 播放当前视频的回调 */
  onPlay?: (video: Video) => void;
  /** 编辑视频详细信息的回调 */
  onEdit?: (video: Video) => void;
  /** 在系统文件管理器中打开所在文件夹的回调（仅桌面端） */
  onReveal?: (video: Video) => void;
  /** 关闭按钮引用（用于展开定态时焦点管理） */
  closeBtnRef?: React.RefObject<HTMLButtonElement | null>;
  /** 顶部按钮是否可见（动画过渡期间同步控制） */
  controlsVisible?: boolean;
}

/**
 * 视频封面翻转放大卡片背面组件
 * 基于封面提取的主题色动态配色（深色模式下更深邃），
 * 完整封面在宽卡片下自动采用左右双栏排版，单页封面或窄屏下采用上下纵排排版。
 */
export const CoverFlipCardBack: React.FC<CoverFlipCardBackProps> = ({
  video,
  coverUrl,
  isSinglePageDisplay,
  cardSize,
  palette,
  onFlipBack,
  onClose,
  onPlay,
  onEdit,
  onReveal,
  closeBtnRef,
  controlsVisible = true,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const coverAspectRatio = useSettingsStore((state) => state.coverAspectRatio);
  const blurCovers = useSettingsStore((state) => state.blurCovers);
  const hiddenSidebarTabs = useSettingsStore((state) => state.hiddenSidebarTabs);
  const canSearchInBrowser = isTauri() && !hiddenSidebarTabs.includes('/browser');
  const ratioMetrics = useMemo(() => getCoverRatioMetrics(coverAspectRatio), [coverAspectRatio]);

  // 解析类别、演员与有效外链列表
  const categoriesList = useMemo(() => parseTagList(video.category), [video.category]);
  const actorsList = useMemo(() => parseTagList(video.actor), [video.actor]);
  const linksList = useMemo(() => {
    if (!Array.isArray(video.links)) return [];
    return video.links.filter((link) => Boolean(link && link.url && link.url.trim()));
  }, [video.links]);

  const description = (video.description || '').trim();
  const hasMetadata = categoriesList.length > 0 || actorsList.length > 0 || linksList.length > 0;
  const hasRichDetails = hasMetadata || description.length > 0;
  const durationLabel = video.duration > 0 ? formatTime(video.duration) : null;

  // 完整封面且卡片宽高比及宽度充裕时采用左右分栏排版，否则采用上下纵排
  const useLandscapeSplit =
    !isSinglePageDisplay &&
    cardSize.width >= 540 &&
    cardSize.height >= 300 &&
    cardSize.width >= cardSize.height * 1.12;

  const isCompactCard = cardSize.width < 420 || cardSize.height < 380;
  const showMiniCover = Boolean(coverUrl) && cardSize.height >= (useLandscapeSplit ? 340 : 380);
  // 与原封面保持完全一致的宽高比（cardSize 已按单页正面或完整封面原图尺寸精确计算）
  const coverAspectRatioValue =
    cardSize.width > 0 && cardSize.height > 0
      ? cardSize.width / cardSize.height
      : isSinglePageDisplay
        ? ratioMetrics.singleAspectRatio
        : ratioMetrics.fullAspectRatio;

  // 将提取的封面主题色映射为局部 CSS 变量，兼顾伪类 hover 与高可读性
  const themeStyle = useMemo(
    () =>
      ({
        '--cb-bg-base': palette.bgBase,
        '--cb-bg-deep': palette.bgDeep,
        '--cb-bg-glow': palette.bgGlow,
        '--cb-surface': palette.surface,
        '--cb-surface-hover': palette.surfaceHover,
        '--cb-border': palette.border,
        '--cb-border-faint': palette.borderFaint,
        '--cb-text-primary': palette.textPrimary,
        '--cb-text-secondary': palette.textSecondary,
        '--cb-text-body': palette.textBody,
        '--cb-text-muted': palette.textMuted,
        '--cb-accent': palette.accent,
        '--cb-accent-soft': palette.accentSoft,
        '--cb-accent-border': palette.accentBorder,
        '--cb-cta-bg': palette.ctaBg,
        '--cb-cta-bg-hover': palette.ctaBgHover,
        '--cb-cta-text': palette.ctaText,
        '--cb-icon-bg': palette.iconBtnBg,
        '--cb-icon-bg-hover': palette.iconBtnBgHover,
        colorScheme: palette.isDarkSurface ? 'dark' : 'light',
        backgroundImage: `radial-gradient(circle at 12% 8%, var(--cb-bg-glow) 0%, transparent 56%), linear-gradient(158deg, var(--cb-bg-base) 0%, var(--cb-bg-deep) 100%)`,
      }) as React.CSSProperties,
    [palette]
  );

  /**
   * 渲染时长与片段数量统计徽章
   * @param compact 是否使用紧凑尺寸
   * @param centered 是否居中排列徽章
   */
  const renderStatsBadges = (compact = false, centered = false) => {
    const badgeClass = cn(
      'inline-flex items-center gap-1 rounded-full border border-(--cb-border-faint) bg-(--cb-surface) text-(--cb-text-secondary) font-medium tabular-nums',
      compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs'
    );

    return (
      <div className={cn('flex flex-wrap items-center gap-1.5', centered && 'justify-center')}>
        {durationLabel && (
          <span title={t('videos.duration')} className={badgeClass}>
            <Icon icon="lucide:clock" className="size-3 shrink-0 opacity-85" aria-hidden="true" />
            <span>{durationLabel}</span>
          </span>
        )}
        <span className={badgeClass}>
          <Icon icon="lucide:scissors" className="size-3 shrink-0 opacity-85" aria-hidden="true" />
          <span>{t('videos.clipCount', { count: video.clipsCount })}</span>
        </span>
      </div>
    );
  };

  // 渲染底部操作栏（播放、编辑详情、打开文件夹）
  const renderActionBar = () => {
    const iconActionBtnClass =
      'size-9 rounded-full border border-(--cb-border-faint) bg-(--cb-surface) hover:bg-(--cb-surface-hover) text-(--cb-text-primary) inline-flex items-center justify-center shrink-0 transition-[background-color,transform] duration-150 active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)';

    const secondaryActions = [
      onEdit && {
        key: 'edit',
        label: t('videos.details'),
        icon: 'lucide:pencil-line',
        onClick: () => onEdit(video),
      },
      onReveal && {
        key: 'reveal',
        label: t('videos.revealInExplorer'),
        icon: 'lucide:folder-symlink',
        onClick: () => onReveal(video),
      },
      canSearchInBrowser
        ? {
            key: 'browser-search',
            label: t('videos.searchInBrowser'),
            icon: 'lucide:compass',
            onClick: () => {
              onClose();
              searchVideoInBrowser(video.name, navigate);
            },
          }
        : undefined,
    ].filter((item): item is NonNullable<typeof item> => Boolean(item));

    return (
      <div data-no-flip="true" className="flex items-center gap-2 shrink-0">
        {onPlay && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPlay(video);
            }}
            className="flex-1 h-9 px-4 rounded-full bg-(--cb-cta-bg) hover:bg-(--cb-cta-bg-hover) text-(--cb-cta-text) text-xs sm:text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-subtle transition-[background-color,transform] duration-150 active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)"
          >
            <Icon icon="lucide:play" className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('coverflow.playVideo')}</span>
          </button>
        )}

        {secondaryActions.map((action) => (
          <button
            key={action.key}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              action.onClick();
            }}
            aria-label={action.label}
            title={action.label}
            className={iconActionBtnClass}
          >
            <Icon icon={action.icon} className="size-4" aria-hidden="true" />
          </button>
        ))}
      </div>
    );
  };

  // 渲染元数据标签组与简介正文内容
  const renderDetailsContent = () => {
    if (!hasRichDetails) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center text-center py-6 px-3 gap-2">
          <div className="size-10 rounded-full border border-(--cb-border-faint) bg-(--cb-surface) flex items-center justify-center text-(--cb-text-muted)">
            <Icon icon="lucide:info" className="size-4.5" aria-hidden="true" />
          </div>
          <p className="text-xs font-medium text-(--cb-text-muted)">{t('videos.noMetadata')}</p>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-4">
        {/* 类别、演员与外链标签网格 */}
        {hasMetadata && (
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2.5">
            {categoriesList.length > 0 && (
              <>
                <span className="text-xs font-medium text-(--cb-text-secondary) flex items-center gap-1.5 h-6 whitespace-nowrap">
                  <Icon
                    icon="lucide:chart-column-stacked"
                    className="size-3.5 text-(--cb-accent)"
                    aria-hidden="true"
                  />
                  <span>{t('coverflow.category')}</span>
                </span>
                <div className="flex flex-wrap gap-1.5 min-w-0">
                  {categoriesList.map((category, idx) => (
                    <span
                      key={`${category}-${idx}`}
                      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border border-(--cb-accent-border) bg-(--cb-accent-soft) text-(--cb-accent) select-text"
                    >
                      {category}
                    </span>
                  ))}
                </div>
              </>
            )}

            {actorsList.length > 0 && (
              <>
                <span className="text-xs font-medium text-(--cb-text-secondary) flex items-center gap-1.5 h-6 whitespace-nowrap">
                  <Icon
                    icon="lucide:user"
                    className="size-3.5 text-(--cb-accent)"
                    aria-hidden="true"
                  />
                  <span>{t('coverflow.actors')}</span>
                </span>
                <div className="flex flex-wrap gap-1.5 min-w-0">
                  {actorsList.map((actor, idx) => (
                    <span
                      key={`${actor}-${idx}`}
                      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border border-(--cb-border-faint) bg-(--cb-surface) text-(--cb-text-primary) select-text"
                    >
                      {actor}
                    </span>
                  ))}
                </div>
              </>
            )}

            {linksList.length > 0 && (
              <>
                <span className="text-xs font-medium text-(--cb-text-secondary) flex items-center gap-1.5 h-6 whitespace-nowrap">
                  <Icon
                    icon="lucide:link"
                    className="size-3.5 text-(--cb-accent)"
                    aria-hidden="true"
                  />
                  <span>{t('videos.links')}</span>
                </span>
                <div className="flex flex-wrap gap-1.5 min-w-0">
                  {linksList.map((link, idx) => (
                    <button
                      key={`${link.url}-${idx}`}
                      type="button"
                      data-no-flip="true"
                      title={link.url}
                      onClick={(e) => {
                        e.stopPropagation();
                        openUrlInPreferredBrowser(link.url, navigate).then((openedInApp) => {
                          if (openedInApp) onClose();
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium border border-(--cb-accent-border) bg-(--cb-accent-soft) hover:bg-(--cb-surface-hover) text-(--cb-accent) transition-colors cursor-pointer max-w-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)"
                    >
                      <span className="truncate">{link.title || link.url}</span>
                      <Icon
                        icon="lucide:external-link"
                        className="size-3 shrink-0"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* 影片简介正文 */}
        {description && (
          <div
            className={cn(
              'flex flex-col gap-1.5',
              hasMetadata && 'pt-3.5 border-t border-(--cb-border-faint)'
            )}
          >
            <span className="text-xs font-medium text-(--cb-text-secondary) flex items-center gap-1.5 h-6 whitespace-nowrap">
              <Icon
                icon="lucide:file-text"
                className="size-3.5 text-(--cb-accent)"
                aria-hidden="true"
              />
              <span>{t('coverflow.synopsis')}</span>
            </span>
            <p className="text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap wrap-break-word text-(--cb-text-body) select-text">
              {description}
            </p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      style={themeStyle}
      className="relative h-full w-full overflow-hidden rounded-[inherit]  text-(--cb-text-primary) flex flex-col cursor-pointer"
    >
      {/* 右上角浮动翻转与关闭按钮 */}
      <div
        data-no-flip="true"
        className={cn(
          'absolute z-20 flex items-center transition-opacity duration-200',
          isCompactCard ? 'top-2.5 right-2.5 gap-1' : 'top-3 right-3 gap-1.5',
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        )}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onFlipBack();
          }}
          aria-label={t('videos.flipToCover')}
          title={t('videos.flipToCover')}
          className={cn(
            'rounded-full border border-(--cb-border-faint) bg-(--cb-icon-bg) hover:bg-(--cb-icon-bg-hover) text-(--cb-text-primary) backdrop-blur-md flex items-center justify-center transition-[background-color,transform] duration-150 active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)',
            isCompactCard ? 'size-6.5' : 'size-8'
          )}
        >
          <Icon
            icon="lucide:rotate-cw"
            className={isCompactCard ? 'size-3' : 'size-3.5'}
            aria-hidden="true"
          />
        </button>

        <button
          ref={closeBtnRef}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label={t('common.close')}
          title={t('common.close')}
          className={cn(
            'rounded-full border border-(--cb-border-faint) bg-(--cb-icon-bg) hover:bg-(--cb-icon-bg-hover) text-(--cb-text-primary) backdrop-blur-md flex items-center justify-center transition-[background-color,transform] duration-150 active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)',
            isCompactCard ? 'size-6.5' : 'size-8'
          )}
        >
          <Icon
            icon="lucide:x"
            className={isCompactCard ? 'size-3.5' : 'size-4'}
            aria-hidden="true"
          />
        </button>
      </div>

      {useLandscapeSplit ? (
        /* 完整封面：左右双栏排版（左栏视觉锚点+标题+操作，右栏独立滚动元数据与简介） */
        <div className="flex flex-1 min-h-0 h-full w-full">
          {/* 左栏：封面缩略图、标题、基础统计与主操作 */}
          <div className="w-[43%] max-w-92 shrink-0 flex flex-col justify-between gap-4 p-5 lg:p-6 border-r border-(--cb-border-faint)">
            <div className="flex flex-col gap-3.5 min-h-0">
              {showMiniCover && coverUrl && (
                <button
                  type="button"
                  data-no-flip="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFlipBack();
                  }}
                  title={t('videos.flipToCover')}
                  aria-label={t('videos.flipToCover')}
                  style={{
                    aspectRatio: `${coverAspectRatioValue}`,
                    width: `min(100%, ${(176 * coverAspectRatioValue).toFixed(2)}px)`,
                  }}
                  className="relative self-center overflow-hidden rounded-xl border border-(--cb-border) shadow-card shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)"
                >
                  <img
                    src={coverUrl}
                    alt=""
                    draggable={false}
                    className={cn(
                      'h-full w-full object-cover object-center transition-[scale,filter] duration-300',
                      blurCovers && 'blur-md scale-115'
                    )}
                  />
                </button>
              )}

              <div className="flex flex-col items-center text-center gap-2 min-w-0">
                <h2
                  title={video.name}
                  className="w-full text-base lg:text-lg font-bold leading-snug wrap-break-word line-clamp-3 text-(--cb-text-primary) select-text"
                >
                  {video.name}
                </h2>
                {renderStatsBadges(false, true)}
              </div>
            </div>

            {renderActionBar()}
          </div>

          {/* 右栏：详细信息与简介滚动区 */}
          <div className="flex-1 min-w-0 flex flex-col p-5 lg:p-6">
            <div
              data-card-scrollable="true"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar pr-1 flex flex-col"
            >
              {renderDetailsContent()}
            </div>
          </div>
        </div>
      ) : (
        /* 单页封面 / 窄屏：上下纵排排版（顶部标题与精巧封面锚点，中部滚动信息，底部固定操作栏） */
        <div
          className={cn(
            'flex flex-1 min-h-0 flex-col h-full w-full',
            isCompactCard ? 'p-4 gap-3' : 'p-5 gap-3.5'
          )}
        >
          {/* 顶部信息头（右侧留白避开浮动按钮） */}
          <div
            className={cn(
              'shrink-0 flex items-start gap-3 pb-3.5 border-b border-(--cb-border-faint)',
              isCompactCard ? 'pr-15' : 'pr-18'
            )}
          >
            {showMiniCover && coverUrl && (
              <button
                type="button"
                data-no-flip="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onFlipBack();
                }}
                title={t('videos.flipToCover')}
                aria-label={t('videos.flipToCover')}
                style={{
                  aspectRatio: `${coverAspectRatioValue}`,
                  width: isSinglePageDisplay
                    ? `min(${(82 * coverAspectRatioValue).toFixed(2)}px, 64px)`
                    : `min(${(72 * coverAspectRatioValue).toFixed(2)}px, 96px)`,
                }}
                className="relative shrink-0 overflow-hidden rounded-lg border border-(--cb-border) shadow-subtle cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cb-accent)"
              >
                <img
                  src={coverUrl}
                  alt=""
                  draggable={false}
                  className={cn(
                    'h-full w-full object-cover transition-[scale,filter] duration-300',
                    isSinglePageDisplay ? 'object-right' : 'object-center',
                    blurCovers && 'blur-sm scale-115'
                  )}
                />
              </button>
            )}

            <div className="flex-1 min-w-0 flex flex-col gap-1.5">
              <h2
                title={video.name}
                className={cn(
                  'font-bold leading-snug wrap-break-word line-clamp-3 text-(--cb-text-primary) select-text',
                  isCompactCard ? 'text-sm' : 'text-base sm:text-lg'
                )}
              >
                {video.name}
              </h2>
              {renderStatsBadges(true)}
            </div>
          </div>

          {/* 中部可滚动详情区 */}
          <div
            data-card-scrollable="true"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar pr-0.5 flex flex-col"
          >
            {renderDetailsContent()}
          </div>

          {/* 底部固定操作栏 */}
          <div className="shrink-0 pt-3 border-t border-(--cb-border-faint)">
            {renderActionBar()}
          </div>
        </div>
      )}
    </div>
  );
};
