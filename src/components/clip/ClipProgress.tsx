import React from 'react';
import { formatSecondsShort } from '@/utils/time';
import { cn } from '@/utils/cn';

interface ClipProgressProps {
  currentTime: number;
  startTime: number;
  endTime: number;
}

/**
 * 根据剩余时间（时 / 分 / 秒区间）获取轨道与文本的固定宽度类名
 * 避免播放过程中因数字位数与字符宽度变化导致进度条容器伸缩抖动
 */
function getTimeIntervalConfig(remaining: number) {
  if (remaining >= 3600) {
    // 小时区间 (如 "1h 12min 30s")
    return {
      trackWidth: 'w-24',
      textWidth: 'w-18',
    };
  }
  if (remaining >= 60) {
    // 分钟区间 (如 "12min 30s")
    return {
      trackWidth: 'w-24',
      textWidth: 'w-14',
    };
  }
  // 秒区间 (如 "45s", "9.4s")
  return {
    trackWidth: 'w-24',
    textWidth: 'w-7',
  };
}

export const ClipProgress: React.FC<ClipProgressProps> = ({ currentTime, startTime, endTime }) => {
  const clipDuration = Math.max(0.1, endTime - startTime);
  const elapsed = Math.max(0, Math.min(currentTime - startTime, clipDuration));
  const remaining = Math.max(0, endTime - currentTime);
  const percentage = Math.min(100, Math.max(0, (elapsed / clipDuration) * 100));

  const { trackWidth, textWidth } = getTimeIntervalConfig(remaining);

  return (
    <div
      className={cn(
        'pointer-events-none absolute right-6 bottom-6 z-20 flex items-center gap-2.5 rounded-full px-3.5 py-1.5',
        'bg-surface/75 border-border/50 ring-foreground/[0.06] shadow-card border ring-1 ring-inset backdrop-blur-md',
        'animate-in fade-in duration-250'
      )}
    >
      {/* 迷你进度条轨道 */}
      <div
        className={cn(
          'bg-foreground/15 h-1 overflow-hidden rounded-full transition-[width] duration-200',
          trackWidth
        )}
      >
        <div className="bg-foreground/90 h-full rounded-full" style={{ width: `${percentage}%` }} />
      </div>

      {/* 剩余时间文本 */}
      <span
        className={cn(
          'text-foreground/85 text-right text-[11px] font-medium whitespace-nowrap tabular-nums',
          textWidth
        )}
      >
        {formatSecondsShort(remaining)}
      </span>
    </div>
  );
};
