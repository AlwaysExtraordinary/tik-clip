import React, { useState, useEffect, useId } from 'react';
import { Icon } from '@iconify/react';
import { Input, Button, TagGroup, Tag } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { Clip } from '@/types/clip';
import { formatDuration, formatTime, parseTime } from '@/utils/time';
import { usePlayerStore } from '@/stores/playerStore';
import { cn } from '@/utils/cn';

interface ClipFormProps {
  videoDuration: number;
  getCurrentVideoTime: () => number;
  editingClip: Clip | null;
  onSaveClip: (
    startTime: number,
    endTime: number,
    clipId?: string,
    tags?: string[]
  ) => Promise<boolean>;
  onCancelEdit: () => void;
}

export const ClipForm: React.FC<ClipFormProps> = ({
  videoDuration,
  getCurrentVideoTime,
  editingClip,
  onSaveClip,
  onCancelEdit,
}) => {
  const { t } = useTranslation();
  const { setEditingPoint } = usePlayerStore();
  const startInputId = useId();
  const endInputId = useId();

  const [startStr, setStartStr] = useState('00:00:00');
  const [endStr, setEndStr] = useState('00:00:00');
  const [tags, setTags] = useState<string[]>([]);
  const [isAddingTag, setIsAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 当编辑的片段改变时同步状态
  useEffect(() => {
    if (editingClip) {
      setStartStr(formatTime(editingClip.startTime));
      setEndStr(formatTime(editingClip.endTime));
      setTags(editingClip.tags || []);
    } else {
      // 默认起点和终点均设置为 0
      setStartStr(formatTime(0));
      setEndStr(formatTime(0));
      setTags([]);
    }
    setIsAddingTag(false);
    setTagInput('');
  }, [editingClip]);

  /**
   * 将当前视频播放时间填入指定时间点
   * @param point 目标时间点（开始或结束）
   */
  const handleSetCurrentTimeToActivePoint = (point: 'start' | 'end') => {
    const formatted = formatTime(getCurrentVideoTime());
    if (point === 'start') {
      setStartStr(formatted);
      setEditingPoint('start');
    } else {
      setEndStr(formatted);
      setEditingPoint('end');
    }
  };

  // 提交添加标签
  const commitAddTag = () => {
    const trimmed = tagInput.trim();
    if (trimmed && !tags.includes(trimmed)) {
      setTags((prev) => [...prev, trimmed]);
    }
    setTagInput('');
    setIsAddingTag(false);
  };

  // 取消添加标签
  const cancelAddTag = () => {
    setTagInput('');
    setIsAddingTag(false);
  };

  /**
   * 时间输入框失焦处理：格式不合法时重置为 0，合法时格式化为标准时间格式
   * @param point 目标时间点（开始或结束）
   */
  const handleTimeBlur = (point: 'start' | 'end') => {
    if (point === 'start') {
      const parsed = parseTime(startStr);
      setStartStr(isNaN(parsed) || parsed < 0 ? formatTime(0) : formatTime(parsed));
    } else {
      const parsed = parseTime(endStr);
      setEndStr(isNaN(parsed) || parsed < 0 ? formatTime(0) : formatTime(parsed));
    }
  };

  const start = parseTime(startStr);
  const end = parseTime(endStr);
  const clipDuration = !isNaN(start) && !isNaN(end) && end > start ? end - start : 0;

  // 校验当前时间范围是否满足添加/保存条件
  const isValid =
    !isNaN(start) &&
    !isNaN(end) &&
    start >= 0 &&
    end > 0 &&
    start < end &&
    end - start >= 0.1 &&
    (videoDuration <= 0 || end <= videoDuration + 0.5);

  /**
   * 提交片段表单
   * @param e 表单提交事件
   */
  const handleSubmit = async (e: React.SubmitEvent) => {
    e.preventDefault();
    if (!isValid || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const success = await onSaveClip(start, end, editingClip?.id, tags);
      if (success && !editingClip) {
        // 重置表单以便继续添加下一个片段
        setStartStr(formatTime(0));
        setEndStr(formatTime(0));
        setTags([]);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {/* 时间范围卡片：窄面板时上下布局，宽面板时左右并排 */}
      <div
        className={cn(
          'rounded-2xl border bg-background/85 p-2.5 transition-colors @[328px]/clip-panel:p-3',
          editingClip ? 'border-accent/45' : 'border-border/60'
        )}
      >
        <div className="flex flex-col gap-2 @[328px]/clip-panel:grid @[328px]/clip-panel:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @[328px]/clip-panel:items-start @[328px]/clip-panel:gap-2">
          {/* 开始时间字段 */}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 @[328px]/clip-panel:flex @[328px]/clip-panel:flex-col @[328px]/clip-panel:items-stretch @[328px]/clip-panel:gap-1.5">
            <label
              htmlFor={startInputId}
              className="flex items-center gap-1.5 text-xs font-medium text-foreground-muted @[328px]/clip-panel:justify-center"
            >
              <span className="size-1.5 shrink-0 rounded-full bg-accent/80" aria-hidden="true" />
              <span>{t('clipForm.start')}</span>
            </label>

            <Button
              type="button"
              size="sm"
              variant="secondary"
              onPress={() => handleSetCurrentTimeToActivePoint('start')}
              className="h-6.5 justify-self-end gap-1 rounded-full px-2 text-[11px] font-medium @[328px]/clip-panel:order-3 @[328px]/clip-panel:h-8 @[328px]/clip-panel:w-full @[328px]/clip-panel:justify-self-auto @[328px]/clip-panel:rounded-xl @[328px]/clip-panel:px-2.5 @[328px]/clip-panel:text-xs"
            >
              <Icon
                icon="lucide:arrow-down-to-dot"
                className="size-3 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t('clipForm.synchronize')}</span>
            </Button>

            <Input
              id={startInputId}
              value={startStr}
              onChange={(e) => setStartStr(e.target.value)}
              onFocus={() => setEditingPoint('start')}
              onBlur={() => handleTimeBlur('start')}
              autoComplete="off"
              spellCheck={false}
              inputMode="numeric"
              className="col-span-2 h-9 w-full rounded-xl text-center text-sm font-semibold tabular-nums @[328px]/clip-panel:order-2"
              placeholder="00:00:00"
            />
          </div>

          {/* 连接分隔：窄面板为水平分割线（含时长），宽面板为居中箭头 */}
          <div
            className="flex items-center gap-2 @[328px]/clip-panel:mt-[22px] @[328px]/clip-panel:h-9 @[328px]/clip-panel:gap-0"
            aria-hidden={!isValid}
          >
            <span className="h-px flex-1 bg-border/50 @[328px]/clip-panel:hidden" />
            {isValid && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent tabular-nums @[328px]/clip-panel:hidden">
                <Icon icon="lucide:clock" className="size-3 shrink-0" aria-hidden="true" />
                <span>{formatDuration(clipDuration)}</span>
              </span>
            )}
            <span className="h-px flex-1 bg-border/50 @[328px]/clip-panel:hidden" />
            <Icon
              icon="lucide:chevron-right"
              className="hidden size-4 text-foreground-muted/60 @[328px]/clip-panel:block"
              aria-hidden="true"
            />
          </div>

          {/* 结束时间字段 */}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 @[328px]/clip-panel:flex @[328px]/clip-panel:flex-col @[328px]/clip-panel:items-stretch @[328px]/clip-panel:gap-1.5">
            <label
              htmlFor={endInputId}
              className="flex items-center gap-1.5 text-xs font-medium text-foreground-muted @[328px]/clip-panel:justify-center"
            >
              <span
                className="size-1.5 shrink-0 rounded-full bg-foreground-muted/60"
                aria-hidden="true"
              />
              <span>{t('clipForm.end')}</span>
            </label>

            <Button
              type="button"
              size="sm"
              variant="secondary"
              onPress={() => handleSetCurrentTimeToActivePoint('end')}
              className="h-6.5 justify-self-end gap-1 rounded-full px-2 text-[11px] font-medium @[328px]/clip-panel:order-3 @[328px]/clip-panel:h-8 @[328px]/clip-panel:w-full @[328px]/clip-panel:justify-self-auto @[328px]/clip-panel:rounded-xl @[328px]/clip-panel:px-2.5 @[328px]/clip-panel:text-xs"
            >
              <Icon
                icon="lucide:arrow-down-to-dot"
                className="size-3 shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{t('clipForm.synchronize')}</span>
            </Button>

            <Input
              id={endInputId}
              value={endStr}
              onChange={(e) => setEndStr(e.target.value)}
              onFocus={() => setEditingPoint('end')}
              onBlur={() => handleTimeBlur('end')}
              autoComplete="off"
              spellCheck={false}
              inputMode="numeric"
              className="col-span-2 h-9 w-full rounded-xl text-center text-sm font-semibold tabular-nums @[328px]/clip-panel:order-2"
              placeholder="00:00:00"
            />
          </div>
        </div>

        {/* 宽面板有效时长预览 */}
        {isValid && (
          <div className="mt-2.5 hidden items-center justify-between border-t border-border/40 pt-2 text-xs text-foreground-muted @[328px]/clip-panel:flex">
            <span className="inline-flex items-center gap-1.5">
              <Icon icon="lucide:clock" className="size-3.5 text-accent/80" aria-hidden="true" />
              <span>{t('clipForm.duration')}</span>
            </span>
            <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent tabular-nums">
              {formatDuration(clipDuration)}
            </span>
          </div>
        )}
      </div>

      {/* 标签管理卡片 */}
      <div className="rounded-2xl border border-border/50 bg-background/60 p-2.5 @[328px]/clip-panel:px-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground-muted">
            <Icon icon="lucide:tag" className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('clipForm.tags')}</span>
          </span>

          {!isAddingTag && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onPress={() => setIsAddingTag(true)}
              className="h-6.5 gap-1 rounded-full px-2 text-xs font-medium text-foreground-muted hover:text-foreground"
            >
              <Icon icon="lucide:plus" className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('clipForm.addTag')}</span>
            </Button>
          )}
        </div>

        {(tags.length > 0 || isAddingTag) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {tags.length > 0 && (
              <TagGroup
                aria-label={t('clipForm.tags')}
                size="sm"
                onRemove={(keys) => {
                  const keySet = new Set(Array.from(keys));
                  setTags((prev) => prev.filter((tag) => !keySet.has(tag)));
                }}
                className="contents"
              >
                <TagGroup.List className="contents">
                  {tags.map((tag) => (
                    <Tag
                      key={tag}
                      id={tag}
                      className="inline-flex h-7 items-center rounded-full px-2.5 py-0 text-xs"
                    >
                      {tag}
                    </Tag>
                  ))}
                </TagGroup.List>
              </TagGroup>
            )}

            {isAddingTag && (
              <Input
                autoFocus
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onBlur={commitAddTag}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    // 避免在中文/日文输入法组词阶段误触发提交
                    if (e.nativeEvent.isComposing || e.keyCode === 229) {
                      return;
                    }
                    commitAddTag();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelAddTag();
                  }
                }}
                className="h-7 w-28 shrink-0 rounded-full px-2.5 py-0 text-xs font-medium"
                placeholder={t('clipForm.tagPlaceholder')}
                aria-label={t('clipForm.addTag')}
              />
            )}
          </div>
        )}
      </div>

      {/* 提交按钮组 */}
      <div className="flex w-full gap-2">
        {editingClip && (
          <Button
            type="button"
            variant="secondary"
            className="flex-1 text-xs font-semibold"
            onPress={onCancelEdit}
          >
            {t('common.cancel')}
          </Button>
        )}
        <Button
          type="submit"
          variant={isValid ? 'primary' : 'tertiary'}
          isDisabled={!isValid || isSubmitting}
          className="flex-1 gap-1.5 text-xs font-semibold"
        >
          <Icon icon={editingClip ? 'lucide:check' : 'lucide:plus'} className="size-4" />
          <span>{editingClip ? t('clipForm.saveClip') : t('clipForm.addClip')}</span>
        </Button>
      </div>
    </form>
  );
};
