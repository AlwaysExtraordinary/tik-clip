import React, { useState, useRef, useEffect } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { VideoProgressBar } from '@/components/video/VideoProgressBar';
import { VolumeControl } from '@/components/video/VolumeControl';
import { formatTime } from '@/utils/time';
import { cn } from '@/utils/cn';
import { VideoFitMode } from '@/stores/playerStore';

interface VideoControlsProps {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onSeek: (time: number) => void;
  onToggleFullscreen: () => void;
  isFullscreen: boolean;
  // 片段模式下的专属偏移量
  startTimeOffset?: number;
  clipDuration?: number;
  hasPrevious?: boolean;
  hasNext?: boolean;
  // 画面比例切换
  fitMode?: VideoFitMode;
  onToggleFitMode?: () => void;
  // 倒计时显示开关（仅片段模式支持）
  showCountdownToggle?: boolean;
  showCountdown?: boolean;
  onToggleCountdown?: () => void;
  // 音量与静音控制
  volume?: number;
  isMuted?: boolean;
  onVolumeChange?: (volume: number) => void;
  onToggleMute?: () => void;
  /** 视频源 URL，传入后在进度条悬停时显示缩略图预览 */
  videoUrl?: string | null;
  /** 稳定的视频缓存标识（优先传 videoId） */
  videoCacheKey?: string;
  /** 控制栏当前是否可见（直接驱动磨砂背景层与前景层显隐，避免外层 opacity 破坏 backdrop-blur 过渡） */
  isVisible?: boolean;
}

export const VideoControls: React.FC<VideoControlsProps> = ({
  isPlaying,
  currentTime,
  duration,
  onTogglePlay,
  onPrevious,
  onNext,
  onSeek,
  onToggleFullscreen,
  isFullscreen,
  startTimeOffset = 0,
  clipDuration,
  hasPrevious = true,
  hasNext = true,
  fitMode = 'contain',
  onToggleFitMode,
  showCountdownToggle = false,
  showCountdown = true,
  onToggleCountdown,
  volume = 1,
  isMuted = false,
  onVolumeChange,
  onToggleMute,
  videoUrl,
  videoCacheKey,
  isVisible = true,
}) => {
  const { t } = useTranslation();
  // 更多操作菜单状态
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  // 控制栏隐藏时自动收起更多菜单，防止下次唤出时残留展开状态
  useEffect(() => {
    if (!isVisible) {
      setIsMoreOpen(false);
    }
  }, [isVisible]);

  // 点击菜单外部自动关闭移动端悬浮菜单
  useEffect(() => {
    if (!isMoreOpen) return;
    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setIsMoreOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
    };
  }, [isMoreOpen]);

  const displayCurrentTime =
    clipDuration !== undefined
      ? Math.max(0, Math.min(currentTime - startTimeOffset, clipDuration))
      : currentTime;

  const displayTotalDuration = clipDuration !== undefined ? clipDuration : duration;

  return (
    <div
      className={cn(
        'relative flex w-full items-center select-none',
        'transition-transform duration-250 ease-out motion-reduce:transition-none',
        isVisible ? 'pointer-events-auto translate-y-0' : 'pointer-events-none translate-y-2.5'
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {/* 独立磨砂玻璃背景层：不作为子浮层祖先，彻底消除嵌套 Backdrop Root 导致的磨砂闪变与菜单展开时图标微移 */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 rounded-full',
          'bg-surface/82 border-border/55 ring-foreground/[0.06] shadow-floating border ring-1 ring-inset backdrop-blur-md',
          'transition-opacity duration-250 ease-out',
          isVisible ? 'opacity-100' : 'opacity-0'
        )}
      />

      {/* 前景交互内容层 */}
      <div
        className={cn(
          'relative z-10 flex w-full items-center gap-1 px-2.5 py-1.5 @xl:gap-1.5 @xl:px-3.5 @xl:py-2 @3xl:gap-2.5 @3xl:px-4.5 @3xl:py-2',
          'transition-opacity duration-250 ease-out',
          isVisible ? 'opacity-100' : 'opacity-0'
        )}
      >
        {/* 上一个按钮 */}
        <VideoControlButton
          onClick={onPrevious}
          disabled={!onPrevious || !hasPrevious}
          aria-label={t('player.previous')}
          title={t('player.previous')}
          icon="lucide:skip-back"
        />

        {/* 播放/暂停主按钮 */}
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? t('player.pause') : t('player.play')}
          title={isPlaying ? t('player.pause') : t('player.play')}
          className={cn(
            'bg-accent text-accent-foreground hover:bg-accent-hover shadow-subtle',
            'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full @xl:size-9 @3xl:size-10',
            'transition-[background-color,color,scale] duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-colors'
          )}
        >
          <Icon
            icon={isPlaying ? 'lucide:pause' : 'lucide:play'}
            className={cn('size-4 @xl:size-4.5 @3xl:size-5', !isPlaying && 'translate-x-[1px]')}
          />
        </button>

        {/* 下一个按钮 */}
        <VideoControlButton
          onClick={onNext}
          disabled={!onNext || !hasNext}
          aria-label={t('player.next')}
          title={t('player.next')}
          icon="lucide:skip-forward"
        />

        {/* 进度条调节器 */}
        <div className="mx-1 flex min-w-0 flex-1 items-center @xl:mx-1.5 @3xl:mx-2.5">
          <VideoProgressBar
            currentTime={currentTime}
            duration={duration}
            onSeek={onSeek}
            startTimeOffset={startTimeOffset}
            clipDuration={clipDuration}
            videoUrl={videoUrl}
            videoCacheKey={videoCacheKey}
          />
        </div>

        {/* 时间显示：当前时间高亮，分隔符与总时长降权以建立清晰视觉层级 */}
        <div className="flex shrink-0 items-center gap-1 px-1 text-xs whitespace-nowrap tabular-nums @max-md:hidden">
          <span className="text-foreground/90 font-semibold">
            {formatTime(displayCurrentTime)}
          </span>
          <span className="text-foreground/30 text-[11px]">/</span>
          <span className="text-foreground/55 font-medium">{formatTime(displayTotalDuration)}</span>
        </div>

        {/* 画面比例模式切换 (Contain / Cover) - 容器宽 >= xl 时直接显示 */}
        {onToggleFitMode && (
          <VideoControlButton
            className="hidden @xl:inline-flex"
            onClick={onToggleFitMode}
            aria-label={fitMode === 'cover' ? t('player.switchToContain') : t('player.switchToCover')}
            title={fitMode === 'cover' ? t('player.containMode') : t('player.coverMode')}
            icon={fitMode === 'cover' ? 'lucide:crop' : 'lucide:rectangle-horizontal'}
          />
        )}

        {/* 倒计时显示开关（仅片段模式展示） - 容器宽 >= xl 时直接显示 */}
        {showCountdownToggle && onToggleCountdown && (
          <VideoControlButton
            className="hidden @xl:inline-flex"
            onClick={onToggleCountdown}
            aria-label={showCountdown ? t('player.hideTimerAria') : t('player.showTimerAria')}
            title={showCountdown ? t('player.hideTimer') : t('player.showTimer')}
            icon={showCountdown ? 'lucide:timer' : 'lucide:timer-off'}
            isActive={showCountdown}
            isHighlighted={showCountdown}
          />
        )}

        {/* 音量控制按钮（所有尺寸常驻显示） */}
        {onVolumeChange && onToggleMute && (
          <VolumeControl
            volume={volume}
            isMuted={isMuted}
            onVolumeChange={onVolumeChange}
            onToggleMute={onToggleMute}
          />
        )}

        {/* 全屏按钮 - 容器宽 >= xl 时直接显示 */}
        <VideoControlButton
          className="hidden @xl:inline-flex"
          onClick={onToggleFullscreen}
          aria-label={isFullscreen ? t('player.exitFullscreen') : t('player.fullscreen')}
          title={isFullscreen ? t('player.exitFullscreen') : t('player.fullscreen')}
          icon={isFullscreen ? 'lucide:minimize' : 'lucide:maximize'}
        />

        {/* 视频容器宽度 < xl 时更多操作悬浮菜单 */}
        <div ref={moreMenuRef} className="relative flex items-center justify-center @xl:hidden">
          {/* 垂直悬浮菜单面板：采用整数宽度与纯位移+透明度过渡，彻底消除展开时的亚像素图标微移 */}
          <div
            className={cn(
              'absolute bottom-full left-1/2 z-30 mb-3 -translate-x-1/2',
              'flex w-10 flex-col items-center gap-1 rounded-full p-1.5',
              'bg-surface/90 border-border/55 ring-foreground/[0.06] shadow-floating border ring-1 ring-inset backdrop-blur-md select-none',
              'transition-[opacity,translate] duration-180 ease-out motion-reduce:transition-none',
              isMoreOpen
                ? 'pointer-events-auto translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-1.5 opacity-0'
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {/* 画面比例模式切换 */}
            {onToggleFitMode && (
              <VideoControlButton
                onClick={() => {
                  onToggleFitMode();
                  setIsMoreOpen(false);
                }}
                aria-label={
                  fitMode === 'cover' ? t('player.switchToContain') : t('player.switchToCover')
                }
                title={fitMode === 'cover' ? t('player.containMode') : t('player.coverMode')}
                icon={fitMode === 'cover' ? 'lucide:crop' : 'lucide:rectangle-horizontal'}
              />
            )}

            {/* 倒计时显示开关 */}
            {showCountdownToggle && onToggleCountdown && (
              <VideoControlButton
                onClick={() => {
                  onToggleCountdown();
                  setIsMoreOpen(false);
                }}
                aria-label={showCountdown ? t('player.hideTimerAria') : t('player.showTimerAria')}
                title={showCountdown ? t('player.hideTimer') : t('player.showTimer')}
                icon={showCountdown ? 'lucide:timer' : 'lucide:timer-off'}
                isActive={showCountdown}
                isHighlighted={showCountdown}
              />
            )}

            {/* 全屏按钮 */}
            <VideoControlButton
              onClick={() => {
                onToggleFullscreen();
                setIsMoreOpen(false);
              }}
              aria-label={isFullscreen ? t('player.exitFullscreen') : t('player.fullscreen')}
              title={isFullscreen ? t('player.exitFullscreen') : t('player.fullscreen')}
              icon={isFullscreen ? 'lucide:minimize' : 'lucide:maximize'}
            />
          </div>

          {/* 更多按钮 */}
          <VideoControlButton
            onClick={() => setIsMoreOpen((prev) => !prev)}
            aria-label={t('common.more')}
            title={t('common.more')}
            icon="lucide:ellipsis"
            aria-expanded={isMoreOpen}
            aria-haspopup="menu"
            isHighlighted={isMoreOpen}
            className={isMoreOpen ? 'bg-accent/15' : undefined}
          />
        </div>
      </div>
    </div>
  );
};

interface VideoControlButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: string;
  iconClassName?: string;
  isActive?: boolean;
  /** 是否以当前主题强调色高亮图标 */
  isHighlighted?: boolean;
}

/**
 * 视频控制按钮基础组件
 * 固定正圆居中尺寸并配合容器查询自适应，避免行内基线偏差或菜单切换时的像素抖动
 */
export const VideoControlButton: React.FC<VideoControlButtonProps> = ({
  icon,
  iconClassName = 'size-4 @xl:size-4.5 @3xl:size-5',
  isActive = true,
  isHighlighted = false,
  className,
  children,
  ...props
}) => {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full @xl:size-8 @3xl:size-9',
        'transition-[color,background-color,scale] duration-150 active:scale-92 motion-reduce:transition-colors',
        'disabled:pointer-events-none disabled:opacity-30',
        isHighlighted
          ? 'text-accent hover:bg-accent/15 hover:text-accent'
          : isActive
            ? 'text-foreground/78 hover:bg-foreground/10 hover:text-foreground'
            : 'text-foreground/38 hover:bg-foreground/10 hover:text-foreground/70',
        className
      )}
      {...props}
    >
      {icon ? <Icon icon={icon} className={iconClassName} /> : children}
    </button>
  );
};
