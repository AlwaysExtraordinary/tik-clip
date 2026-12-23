import React from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Clip } from '@/types/clip';
import { formatDuration, formatTime } from '@/utils/time';
import { usePlayerStore } from '@/stores/playerStore';
import { cn } from '@/utils/cn';

interface ClipItemProps {
  clip: Clip;
  isEditing: boolean;
  onStartEdit: (clip: Clip) => void;
  onDelete: (clip: Clip) => void;
}

export const ClipItem: React.FC<ClipItemProps> = ({ clip, isEditing, onStartEdit, onDelete }) => {
  const { t } = useTranslation();
  const { requestSeek } = usePlayerStore();
  const durationLabel = formatDuration(Math.max(0, clip.endTime - clip.startTime));

  return (
    <div
      className={cn(
        'group flex flex-col gap-2 rounded-2xl border px-3 py-2.5 transition-all duration-150 @[328px]/clip-panel:flex-row @[328px]/clip-panel:items-center @[328px]/clip-panel:justify-between @[328px]/clip-panel:px-3.5',
        isEditing
          ? 'border-accent bg-accent text-accent-foreground shadow-sm'
          : 'border-border/60 bg-background text-foreground hover:border-border-strong hover:bg-surface-hover'
      )}
    >
      {/* 时间范围与标签 */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon
            icon="lucide:play-circle"
            className={cn(
              'size-3.5 shrink-0',
              isEditing ? 'text-accent-foreground/80' : 'text-accent/80'
            )}
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs font-semibold tracking-tight tabular-nums">
            <button
              type="button"
              title={t('clipItem.jumpToStart')}
              onClick={() => requestSeek(clip.startTime)}
              className={cn(
                'cursor-pointer rounded px-0.5 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2',
                isEditing
                  ? 'text-accent-foreground focus-visible:ring-accent-foreground/60'
                  : 'text-foreground focus-visible:ring-accent'
              )}
            >
              {formatTime(clip.startTime)}
            </button>
            <span
              className={isEditing ? 'text-accent-foreground/70' : 'text-foreground-muted'}
              aria-hidden="true"
            >
              –
            </span>
            <button
              type="button"
              title={t('clipItem.jumpToEnd')}
              onClick={() => requestSeek(clip.endTime)}
              className={cn(
                'cursor-pointer rounded px-0.5 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2',
                isEditing
                  ? 'text-accent-foreground focus-visible:ring-accent-foreground/60'
                  : 'text-foreground focus-visible:ring-accent'
              )}
            >
              {formatTime(clip.endTime)}
            </button>
          </div>

          {/* 宽面板行内时长标记 */}
          <span
            className={cn(
              'hidden shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums @[328px]/clip-panel:inline-flex',
              isEditing
                ? 'bg-accent-foreground/20 text-accent-foreground'
                : 'bg-surface text-foreground-muted'
            )}
          >
            {durationLabel}
          </span>
        </div>

        {clip.tags && clip.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pl-5">
            {clip.tags.map((tag) => (
              <span
                key={tag}
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-medium leading-none',
                  isEditing
                    ? 'bg-accent-foreground/20 text-accent-foreground'
                    : 'bg-surface text-foreground-muted'
                )}
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 底部/右侧操作区：窄面板在下方显示时长与按钮，宽面板靠右仅显示按钮 */}
      <div
        className={cn(
          'flex shrink-0 items-center justify-between gap-2 border-t pt-1.5 @[328px]/clip-panel:justify-end @[328px]/clip-panel:border-t-0 @[328px]/clip-panel:pt-0',
          isEditing ? 'border-accent-foreground/20' : 'border-border/40'
        )}
      >
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums @[328px]/clip-panel:hidden',
            isEditing
              ? 'bg-accent-foreground/20 text-accent-foreground'
              : 'bg-surface text-foreground-muted'
          )}
        >
          <Icon icon="lucide:clock" className="size-2.5 shrink-0" aria-hidden="true" />
          <span>{durationLabel}</span>
        </span>

        <div className="flex items-center gap-1">
          {/* 编辑按钮 */}
          <button
            type="button"
            onClick={() => onStartEdit(clip)}
            aria-label={t('clipItem.editClip')}
            title={t('clipItem.editClip')}
            className={cn(
              'cursor-pointer rounded-lg p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2',
              isEditing
                ? 'text-accent-foreground/85 hover:bg-accent-foreground/20 hover:text-accent-foreground focus-visible:ring-accent-foreground/60'
                : 'text-foreground-muted hover:bg-surface-active hover:text-foreground focus-visible:ring-accent'
            )}
          >
            <Icon icon="lucide:pencil" className="size-3.5" />
          </button>

          {/* 删除按钮 */}
          <button
            type="button"
            onClick={() => onDelete(clip)}
            aria-label={t('clipItem.deleteClip')}
            title={t('clipItem.deleteClip')}
            className={cn(
              'cursor-pointer rounded-lg p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2',
              isEditing
                ? 'text-accent-foreground/85 hover:bg-accent-foreground/20 hover:text-danger focus-visible:ring-accent-foreground/60'
                : 'text-foreground-muted hover:bg-danger/10 hover:text-danger focus-visible:ring-danger'
            )}
          >
            <Icon icon="lucide:trash-2" className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
