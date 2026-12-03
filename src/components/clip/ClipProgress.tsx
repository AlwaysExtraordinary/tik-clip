import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatSecondsCompact, formatSecondsShort } from '@/utils/time';
import { cn } from '@/utils/cn';
import { ClipTimerStyle } from '@/types/settings';

interface ClipProgressProps {
  currentTime: number;
  startTime: number;
  endTime: number;
  /** 计时器显示样式（胶囊型 / 圆环形） */
  timerStyle?: ClipTimerStyle;
  /** 是否可见（仅在底部控制栏完全隐藏后显示，避免与控制栏淡出动画重叠） */
  isVisible?: boolean;
}

/**
 * 根据时间区间（时 / 分 / 秒）获取胶囊计时器剩余时间文本的固定宽度类名
 * 采用充足的整数宽度，避免播放过程中因数字位数变化或跨区间切换导致进度条位置偏移
 * @param durationSeconds 用于确定宽度区间的参考时长（秒）
 */
function getTextWidthClass(durationSeconds: number): string {
  if (durationSeconds >= 3600) {
    // 小时区间 (如 "12h 59min 59s")
    return 'w-22';
  }
  if (durationSeconds >= 60) {
    // 分钟区间 (如 "59min 59s")
    return 'w-16';
  }
  // 秒区间 (如 "45s", "9.4s")
  return 'w-8';
}

/**
 * 根据剩余时间区间获取圆环中心文字字号类名，确保长时长下不与圆环描边拥挤
 * @param remainingSeconds 剩余秒数
 */
function getRingTextSizeClass(remainingSeconds: number): string {
  if (remainingSeconds >= 3600) {
    return 'text-[9px]';
  }
  if (remainingSeconds >= 60) {
    return 'text-[10.5px]';
  }
  return 'text-[11px]';
}

export const ClipProgress: React.FC<ClipProgressProps> = ({
  currentTime,
  startTime,
  endTime,
  timerStyle = 'capsule',
  isVisible = true,
}) => {
  const { t } = useTranslation();

  const clipDuration = Math.max(0.1, endTime - startTime);
  const elapsed = Math.max(0, Math.min(currentTime - startTime, clipDuration));
  const remaining = Math.max(0, endTime - currentTime);
  const percentage = Math.min(100, Math.max(0, (elapsed / clipDuration) * 100));
  const formattedRemaining = formatSecondsShort(remaining);

  // 圆环形进度条样式
  if (timerStyle === 'ring') {
    const ringText = formatSecondsCompact(remaining);
    const ringTextSize = getRingTextSizeClass(remaining);
    const ringProgressStyle = {
      '--clip-ring-value': percentage,
    } as React.CSSProperties;

    return (
      <div
        aria-hidden={!isVisible}
        className={cn(
          'pointer-events-none absolute right-6 bottom-6 z-20 inline-grid size-14 place-items-center rounded-full',
          isVisible
            ? 'visible transition-none'
            : 'invisible transition-[visibility] duration-150 motion-reduce:transition-none'
        )}
      >
        {/* 独立磨砂玻璃背景层：纯 opacity 过渡且不使用 transform/filter 关键帧，消除显隐结束时的亚像素微移 */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 rounded-full',
            'bg-surface/75 border-border/50 ring-foreground/[0.06] shadow-card border ring-1 ring-inset backdrop-blur-md',
            'transition-opacity ease-out motion-reduce:transition-none',
            isVisible ? 'opacity-100 duration-200' : 'opacity-0 duration-150'
          )}
        />

        {/* 前景圆环与中心倒计时文本层 */}
        <div
          className={cn(
            'relative z-10 grid size-full place-items-center will-change-[opacity]',
            'transition-opacity ease-out motion-reduce:transition-none',
            isVisible ? 'opacity-100 duration-200' : 'opacity-0 duration-150'
          )}
        >
          <progress
            className="clip-progress-ring"
            value={Math.round(percentage)}
            max={100}
            aria-label={t('player.clipProgressAria')}
            aria-valuetext={formattedRemaining}
            style={ringProgressStyle}
          />
          <span
            aria-hidden="true"
            className={cn(
              'text-foreground/85 pointer-events-none absolute leading-none font-medium whitespace-nowrap tabular-nums',
              ringTextSize
            )}
          >
            {ringText}
          </span>
        </div>
      </div>
    );
  }

  // 胶囊型进度条样式（默认）
  // 基于片段总时长固定文本宽度，防止倒计时跨分/秒阈值时容器收缩引起进度条横向位移
  const textWidth = getTextWidthClass(Math.max(clipDuration, remaining));

  return (
    <div
      aria-hidden={!isVisible}
      className={cn(
        'pointer-events-none absolute right-6 bottom-6 z-20 inline-flex h-7 items-center rounded-full',
        isVisible
          ? 'visible transition-none'
          : 'invisible transition-[visibility] duration-150 motion-reduce:transition-none'
      )}
    >
      {/* 独立磨砂玻璃背景层：纯 opacity 过渡且不使用 transform/filter 关键帧，消除显隐结束时的亚像素微移 */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 rounded-full',
          'bg-surface/75 border-border/50 ring-foreground/[0.06] shadow-card border ring-1 ring-inset backdrop-blur-md',
          'transition-opacity ease-out motion-reduce:transition-none',
          isVisible ? 'opacity-100 duration-200' : 'opacity-0 duration-150'
        )}
      />

      {/* 前景内容层：保持稳定合成层与整数像素尺寸，防止淡入淡出结束时发生像素回弹 */}
      <div
        className={cn(
          'relative z-10 flex h-full items-center gap-2 px-4 will-change-[opacity]',
          'transition-opacity ease-out motion-reduce:transition-none',
          isVisible ? 'opacity-100 duration-200' : 'opacity-0 duration-150'
        )}
      >
        {/* 迷你进度条轨道 */}
        <div className="bg-foreground/15 h-1 w-24 shrink-0 overflow-hidden rounded-full">
          <div className="bg-accent h-full rounded-full" style={{ width: `${percentage}%` }} />
        </div>

        {/* 剩余时间文本 */}
        <span
          className={cn(
            'text-foreground/85 shrink-0 text-right text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums',
            textWidth
          )}
        >
          {formattedRemaining}
        </span>
      </div>
    </div>
  );
};
