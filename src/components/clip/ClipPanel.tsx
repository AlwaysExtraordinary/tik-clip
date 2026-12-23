import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { Clip } from '@/types/clip';
import { ClipForm } from '@/components/clip/ClipForm';
import { ClipList } from '@/components/clip/ClipList';
import { ConfirmModal } from '@/components/general/ConfirmModal';
import {
  usePlayerStore,
  DEFAULT_CLIP_PANEL_WIDTH,
  MIN_CLIP_PANEL_WIDTH,
  MAX_CLIP_PANEL_WIDTH,
} from '@/stores/playerStore';
import { formatTime } from '@/utils/time';
import { cn } from '@/utils/cn';
import { Button } from '@heroui/react';

interface ClipPanelProps {
  videoDuration: number;
  getCurrentVideoTime: () => number;
  clips: Clip[];
  onSaveClip: (
    startTime: number,
    endTime: number,
    clipId?: string,
    tags?: string[]
  ) => Promise<boolean>;
  onDeleteClip: (clipId: string) => void;
  panelWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  defaultWidth?: number;
  onPanelWidthChange?: (width: number) => void;
  onPanelWidthCommit?: (width: number) => void;
  onResizingChange?: (isResizing: boolean) => void;
}

interface ResizeDragState {
  pointerId: number;
  startX: number;
  startWidth: number;
  latestWidth: number;
}

export const ClipPanel: React.FC<ClipPanelProps> = ({
  videoDuration,
  getCurrentVideoTime,
  clips,
  onSaveClip,
  onDeleteClip,
  panelWidth = DEFAULT_CLIP_PANEL_WIDTH,
  minWidth = MIN_CLIP_PANEL_WIDTH,
  maxWidth = MAX_CLIP_PANEL_WIDTH,
  defaultWidth = DEFAULT_CLIP_PANEL_WIDTH,
  onPanelWidthChange,
  onPanelWidthCommit,
  onResizingChange,
}) => {
  const { t } = useTranslation();
  const { setIsClipPanelOpen, editingClip, setEditingClip } = usePlayerStore();
  const [clipToDelete, setClipToDelete] = useState<Clip | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<ResizeDragState | null>(null);

  const isResizable = Boolean(onPanelWidthChange);

  // 组件卸载时确保移除全局拖拽光标样式
  useEffect(() => {
    return () => {
      document.documentElement.classList.remove('clip-panel-resizing');
    };
  }, []);

  /**
   * 限制拖拽宽度在当前允许范围内
   * @param width 目标宽度（px）
   */
  const clampWidth = (width: number): number => {
    const safeMax = Math.max(minWidth, maxWidth);
    return Math.round(Math.max(minWidth, Math.min(safeMax, width)));
  };

  /**
   * 结束左侧边界拖拽并提交最终宽度
   * @param pointerId 当前结束的指针 ID
   * @param target 触发事件的手柄节点
   */
  const finishResize = (pointerId: number, target: HTMLDivElement) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== pointerId) return;

    dragStateRef.current = null;
    if (target.hasPointerCapture(pointerId)) {
      target.releasePointerCapture(pointerId);
    }
    document.documentElement.classList.remove('clip-panel-resizing');
    setIsDragging(false);
    onResizingChange?.(false);
    onPanelWidthCommit?.(state.latestWidth);
  };

  /**
   * 左侧调整手柄按下：捕获指针并开始拖拽调整宽度
   * @param e 指针按下事件
   */
  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizable || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    const initialWidth = clampWidth(panelWidth);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: initialWidth,
      latestWidth: initialWidth,
    };

    document.documentElement.classList.add('clip-panel-resizing');
    setIsDragging(true);
    onResizingChange?.(true);
  };

  /**
   * 左侧调整手柄移动：向左拖动增大宽度，向右拖动缩小宽度
   * @param e 指针移动事件
   */
  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;

    const deltaX = state.startX - e.clientX;
    const nextWidth = clampWidth(state.startWidth + deltaX);
    if (nextWidth === state.latestWidth) return;

    state.latestWidth = nextWidth;
    onPanelWidthChange?.(nextWidth);
  };

  // 双击手柄恢复默认宽度
  const handleResizeDoubleClick = () => {
    if (!isResizable) return;
    const resetWidth = clampWidth(defaultWidth);
    onPanelWidthChange?.(resetWidth);
    onPanelWidthCommit?.(resetWidth);
  };

  /**
   * 键盘微调面板宽度（左/右方向键步进，Home/End 最值，Enter/0 复位）
   * @param e 键盘事件
   */
  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isResizable) return;

    const step = e.shiftKey ? 32 : 16;
    let nextWidth: number | null = null;

    if (e.key === 'ArrowLeft') {
      nextWidth = clampWidth(panelWidth + step);
    } else if (e.key === 'ArrowRight') {
      nextWidth = clampWidth(panelWidth - step);
    } else if (e.key === 'Home') {
      nextWidth = clampWidth(minWidth);
    } else if (e.key === 'End') {
      nextWidth = clampWidth(maxWidth);
    } else if (e.key === 'Enter' || e.key === '0') {
      nextWidth = clampWidth(defaultWidth);
    }

    if (nextWidth !== null) {
      e.preventDefault();
      onPanelWidthChange?.(nextWidth);
      onPanelWidthCommit?.(nextWidth);
    }
  };

  return (
    <>
      <div className="@container/clip-panel relative h-full w-full">
        {/* 左侧鼠标拖拽调整宽度手柄 */}
        {isResizable && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t('clipPanel.resizePanel')}
            aria-valuenow={Math.round(panelWidth)}
            aria-valuemin={minWidth}
            aria-valuemax={maxWidth}
            title={t('clipPanel.resizePanelHint')}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={(e) => finishResize(e.pointerId, e.currentTarget)}
            onPointerCancel={(e) => finishResize(e.pointerId, e.currentTarget)}
            onLostPointerCapture={(e) => finishResize(e.pointerId, e.currentTarget)}
            onDoubleClick={handleResizeDoubleClick}
            onKeyDown={handleResizeKeyDown}
            className="group/resizer absolute inset-y-4 -left-2 z-20 flex w-4 cursor-col-resize items-center justify-center touch-none select-none outline-none"
          >
            <span
              aria-hidden="true"
              className={cn(
                'w-1 rounded-full transition-all duration-150',
                isDragging
                  ? 'h-16 bg-accent opacity-100 shadow-sm'
                  : 'h-10 bg-border-strong/80 opacity-0 group-hover/resizer:h-14 group-hover/resizer:opacity-100 group-focus-visible/resizer:h-14 group-focus-visible/resizer:bg-accent group-focus-visible/resizer:opacity-100'
              )}
            />
          </div>
        )}

        <aside
          className={cn(
            'flex h-full w-full shrink-0 flex-col overflow-hidden rounded-3xl border bg-surface p-3.5 shadow-card transition-colors @[328px]/clip-panel:p-5',
            isDragging ? 'border-accent/60' : 'border-border/50'
          )}
        >
          {/* 头部 */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-xl transition-colors',
                  editingClip ? 'bg-accent text-accent-foreground' : 'bg-accent/12 text-accent'
                )}
              >
                <Icon
                  icon={editingClip ? 'lucide:pencil' : 'lucide:scissors'}
                  className="size-3.5"
                />
              </span>
              <h2 className="truncate text-sm font-semibold tracking-tight text-foreground @[328px]/clip-panel:text-base">
                {editingClip ? t('clipPanel.editClip') : t('clipPanel.addClips')}
              </h2>
            </div>

            <Button
              onPress={() => {
                setIsClipPanelOpen(false);
                setEditingClip(null);
              }}
              aria-label={t('clipPanel.closePanel')}
              isIconOnly
              variant="ghost"
              size="sm"
              className="size-7 shrink-0 rounded-full text-foreground-muted hover:text-foreground"
            >
              <Icon icon="lucide:x" className="size-4" />
            </Button>
          </div>

          {/* 片段创建 / 编辑表单 */}
          <div className="shrink-0 pt-3 pb-3.5">
            <ClipForm
              videoDuration={videoDuration}
              getCurrentVideoTime={getCurrentVideoTime}
              editingClip={editingClip}
              onSaveClip={async (start, end, id, tags) => {
                const res = await onSaveClip(start, end, id, tags);
                if (res) {
                  setEditingClip(null);
                }
                return res;
              }}
              onCancelEdit={() => setEditingClip(null)}
            />
          </div>

          {/* 分割线 */}
          <div className="w-full shrink-0 border-t border-border/50" />

          {/* 片段列表 */}
          <div className="flex min-h-0 flex-1 flex-col pt-3">
            <div className="mb-2.5 flex shrink-0 items-center justify-between px-0.5">
              <span className="text-xs font-semibold tracking-wider text-foreground-muted uppercase">
                {t('clipPanel.existingClips', { count: clips.length })}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
              <ClipList
                clips={clips}
                editingClipId={editingClip?.id}
                onStartEdit={(clip) => setEditingClip(clip)}
                onDeleteClip={(clip) => setClipToDelete(clip)}
              />
            </div>
          </div>
        </aside>
      </div>

      {/* 删除确认通用弹窗 */}
      <ConfirmModal
        isOpen={Boolean(clipToDelete)}
        onClose={() => setClipToDelete(null)}
        onConfirm={() => {
          if (clipToDelete) {
            onDeleteClip(clipToDelete.id);
            setClipToDelete(null);
          }
        }}
        title={t('deleteModal.title')}
        content={
          clipToDelete
            ? `${formatTime(clipToDelete.startTime)} - ${formatTime(clipToDelete.endTime)}`
            : undefined
        }
      />
    </>
  );
};
