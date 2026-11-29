import React, { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

const DRAG_THRESHOLD_PX = 5;
const DRAG_OVERSHOOT_PX = 8;
const FLIP_DURATION_MS = 200;
const ANNOUNCE_DELAY_MS = 500;

interface UseVerticalDragSortOptions<T extends string> {
  items: readonly T[];
  disabled?: boolean;
  onReorder: (nextItems: T[]) => void;
  getItemLabel: (id: T) => string;
  formatReorderedMessage: (label: string, position: number, total: number) => string;
  formatCancelledMessage: (label: string) => string;
}

interface DragSession<T extends string> {
  pointerId: number;
  tabId: T;
  sourceIndex: number;
  itemsSnapshot: T[];
  itemEl: HTMLElement;
  captureEl: HTMLElement;
  containerEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  startScrollTop: number;
  minDy: number;
  maxDy: number;
  isActive: boolean;
  dropIndex: number | null;
  captureActive: boolean;
  cleanupListeners: () => void;
}

interface CommitFlipOptions<T extends string> {
  movedId: T;
  isPointerRelease: boolean;
  restoreFocus: boolean;
}

// 清除容器上的放置指示线属性与自定义 CSS 变量
function clearDropMarker(container: HTMLElement): void {
  container.removeAttribute('data-drop');
  container.style.removeProperty('--drop-x');
  container.style.removeProperty('--drop-y');
  container.style.removeProperty('--drop-w');
}

/**
 * 基于指针事件与容器相对坐标计算垂直列表的目标插入索引
 * @param container 列表容器元素（需具备 position: relative）
 * @param itemEls 当前有序列表项 DOM 元素集合
 * @param clientY 当前指针在视口中的 Y 坐标
 * @returns 目标插入槽位索引（0..itemEls.length）
 */
function findDropIndex(container: HTMLElement, itemEls: HTMLElement[], clientY: number): number {
  const containerRect = container.getBoundingClientRect();
  const clampedClientY = Math.min(Math.max(clientY, containerRect.top), containerRect.bottom);
  const pointerY = clampedClientY - containerRect.top + container.scrollTop - container.clientTop;

  for (let i = 0; i < itemEls.length; i++) {
    const el = itemEls[i];
    const midpoint = el.offsetTop + el.offsetHeight / 2;
    if (pointerY < midpoint) {
      return i;
    }
  }

  return itemEls.length;
}

/**
 * 根据目标槽位更新容器上的放置指示线位置；若落点为当前元素原地则隐藏指示线
 * @param container 列表容器元素
 * @param itemEls 当前有序列表项 DOM 元素集合
 * @param sourceIndex 被拖拽元素的原始索引
 * @param dropIndex 目标插入槽位索引
 * @returns 是否显示了有效的放置指示线
 */
function updateDropMarker(
  container: HTMLElement,
  itemEls: HTMLElement[],
  sourceIndex: number,
  dropIndex: number
): boolean {
  if (dropIndex === sourceIndex || dropIndex === sourceIndex + 1 || itemEls.length === 0) {
    clearDropMarker(container);
    return false;
  }

  const containerRect = container.getBoundingClientRect();
  const gap = Number.parseFloat(getComputedStyle(container).rowGap) || 12;

  let markerTop: number;
  let anchorRect: DOMRect;

  if (dropIndex === 0) {
    const firstRect = itemEls[0].getBoundingClientRect();
    markerTop =
      firstRect.top - containerRect.top + container.scrollTop - container.clientTop - gap / 2;
    anchorRect = firstRect;
  } else if (dropIndex >= itemEls.length) {
    const lastRect = itemEls[itemEls.length - 1].getBoundingClientRect();
    markerTop =
      lastRect.bottom - containerRect.top + container.scrollTop - container.clientTop + gap / 2;
    anchorRect = lastRect;
  } else {
    const prevRect = itemEls[dropIndex - 1].getBoundingClientRect();
    const nextRect = itemEls[dropIndex].getBoundingClientRect();
    markerTop =
      (prevRect.bottom + nextRect.top) / 2 -
      containerRect.top +
      container.scrollTop -
      container.clientTop;
    anchorRect = nextRect;
  }

  const markerLeft =
    anchorRect.left - containerRect.left + container.scrollLeft - container.clientLeft;

  container.setAttribute('data-drop', 'true');
  container.style.setProperty('--drop-x', `${markerLeft}px`);
  container.style.setProperty('--drop-y', `${markerTop}px`);
  container.style.setProperty('--drop-w', `${anchorRect.width}px`);
  return true;
}

// 检查用户是否开启了减少动态效果偏好
function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * 垂直列表鼠标拖拽与键盘辅助排序 Hook
 * 支持独立拖拽手柄与容器指针捕获，并通过 FLIP 动画实现平滑落位
 */
export function useVerticalDragSort<T extends string, E extends HTMLElement = HTMLElement>({
  items,
  disabled = false,
  onReorder,
  getItemLabel,
  formatReorderedMessage,
  formatCancelledMessage,
}: UseVerticalDragSortOptions<T>) {
  const [announcement, setAnnouncement] = useState('');

  const containerRef = useRef<E | null>(null);
  const itemRefs = useRef<Map<T, HTMLElement>>(new Map());
  const handleRefs = useRef<Map<T, HTMLElement>>(new Map());
  const dragSessionRef = useRef<DragSession<T> | null>(null);
  const activeAnimationsRef = useRef<Map<T, Animation>>(new Map());
  const dragGenerationRef = useRef(0);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const announceTimerRef = useRef<number | null>(null);

  // 通过先清空再延迟写入的方式触发屏幕阅读器播报，避免被焦点切换吞掉
  const announce = useCallback((message: string) => {
    if (announceTimerRef.current !== null) {
      window.clearTimeout(announceTimerRef.current);
      announceTimerRef.current = null;
    }
    setAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => {
      announceTimerRef.current = null;
      setAnnouncement(message);
    }, ANNOUNCE_DELAY_MS);
  }, []);

  // 取消并清理所有进行中的 FLIP 动画
  const cancelAllAnimations = useCallback(() => {
    activeAnimationsRef.current.forEach((anim) => anim.cancel());
    activeAnimationsRef.current.clear();
  }, []);

  // 为单个元素执行 FLIP 位移/缩放动画
  const playFlipAnimation = useCallback(
    (id: T, el: HTMLElement, beforeRect: DOMRect, generation: number, fromScale?: string) => {
      if (prefersReducedMotion()) return;

      const afterRect = el.getBoundingClientRect();
      const dx = beforeRect.left + beforeRect.width / 2 - (afterRect.left + afterRect.width / 2);
      const dy = beforeRect.top + beforeRect.height / 2 - (afterRect.top + afterRect.height / 2);
      const shouldScale = Boolean(fromScale);

      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !shouldScale) {
        return;
      }

      if (shouldScale) {
        el.setAttribute('data-settling', 'true');
      }

      const fromFrame: Keyframe = {
        translate: `${dx}px ${dy}px`,
        ...(fromScale ? { scale: fromScale } : {}),
      };
      const toFrame: Keyframe = {
        translate: '0px 0px',
        ...(fromScale ? { scale: '1' } : {}),
      };

      const anim = el.animate([fromFrame, toFrame], {
        duration: FLIP_DURATION_MS,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      });

      activeAnimationsRef.current.set(id, anim);
      anim.finished
        .catch(() => {})
        .finally(() => {
          if (activeAnimationsRef.current.get(id) === anim) {
            activeAnimationsRef.current.delete(id);
          }
          if (shouldScale && dragGenerationRef.current === generation) {
            el.removeAttribute('data-settling');
          }
        });
    },
    []
  );

  // 同步提交新顺序并对发生位置变化的元素执行 FLIP 过渡
  const commitOrderWithFlip = useCallback(
    (nextItems: T[], { movedId, isPointerRelease, restoreFocus }: CommitFlipOptions<T>) => {
      const generation = ++dragGenerationRef.current;
      const beforeRects = new Map<T, DOMRect>();

      itemRefs.current.forEach((el, id) => {
        beforeRects.set(id, el.getBoundingClientRect());
      });

      cancelAllAnimations();

      itemRefs.current.forEach((el) => {
        el.style.removeProperty('translate');
        el.removeAttribute('data-dragged');
        el.removeAttribute('data-settling');
      });

      flushSync(() => {
        onReorder(nextItems);
      });

      const movedEl = itemRefs.current.get(movedId);
      const focusTarget = handleRefs.current.get(movedId) ?? movedEl;
      if (movedEl) {
        movedEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      if (restoreFocus && focusTarget && document.activeElement !== focusTarget) {
        focusTarget.focus({ preventScroll: true });
      }

      for (const id of nextItems) {
        const el = itemRefs.current.get(id);
        const beforeRect = beforeRects.get(id);
        if (!el || !beforeRect) continue;

        const fromScale = isPointerRelease && id === movedId ? '1.02' : undefined;
        playFlipAnimation(id, el, beforeRect, generation, fromScale);
      }
    },
    [cancelAllAnimations, onReorder, playFlipAnimation]
  );

  // 将取消或原地释放的元素平滑回弹至原位
  const animateItemReset = useCallback(
    (itemEl: HTMLElement, tabId: T) => {
      const generation = ++dragGenerationRef.current;
      const beforeRect = itemEl.getBoundingClientRect();

      const existingAnim = activeAnimationsRef.current.get(tabId);
      if (existingAnim) {
        existingAnim.cancel();
        activeAnimationsRef.current.delete(tabId);
      }

      itemEl.style.removeProperty('translate');
      itemEl.removeAttribute('data-dragged');
      itemEl.removeAttribute('data-settling');
      itemEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });

      playFlipAnimation(tabId, itemEl, beforeRect, generation, '1.02');
    },
    [playFlipAnimation]
  );

  // 结束当前拖拽会话并决定提交重排或回弹取消
  const endDragSession = useCallback(
    (commit: boolean, announceCancel = false) => {
      const session = dragSessionRef.current;
      if (!session) return;

      dragSessionRef.current = null;
      session.cleanupListeners();

      if (session.captureActive) {
        try {
          if (session.captureEl.hasPointerCapture(session.pointerId)) {
            session.captureEl.releasePointerCapture(session.pointerId);
          }
        } catch {
          // 忽略指针释放异常
        }
      }

      if (!session.isActive) return;

      suppressClickRef.current = true;
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
      suppressTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false;
        suppressTimerRef.current = null;
      }, 0);

      document.documentElement.classList.remove('sidebar-dragging');
      session.containerEl.removeAttribute('data-dragging');
      clearDropMarker(session.containerEl);

      if (commit && session.dropIndex !== null) {
        const nextItems = [...session.itemsSnapshot];
        const [moved] = nextItems.splice(session.sourceIndex, 1);
        const targetIndex =
          session.dropIndex > session.sourceIndex ? session.dropIndex - 1 : session.dropIndex;
        nextItems.splice(targetIndex, 0, moved);

        commitOrderWithFlip(nextItems, {
          movedId: session.tabId,
          isPointerRelease: true,
          restoreFocus: false,
        });
        announce(
          formatReorderedMessage(getItemLabel(session.tabId), targetIndex + 1, nextItems.length)
        );
        return;
      }

      animateItemReset(session.itemEl, session.tabId);
      if (announceCancel) {
        announce(formatCancelledMessage(getItemLabel(session.tabId)));
      }
    },
    [
      animateItemReset,
      announce,
      commitOrderWithFlip,
      formatCancelledMessage,
      formatReorderedMessage,
      getItemLabel,
    ]
  );

  // 当组件禁用（如侧边栏收起）时立即取消活动拖拽
  useEffect(() => {
    if (disabled && dragSessionRef.current) {
      endDragSession(false, false);
    }
  }, [disabled, endDragSession]);

  // 组件卸载时彻底清理事件监听、定时器与全局拖拽类名
  useEffect(() => {
    return () => {
      const session = dragSessionRef.current;
      if (session) {
        dragSessionRef.current = null;
        session.cleanupListeners();
        document.documentElement.classList.remove('sidebar-dragging');
        session.containerEl.removeAttribute('data-dragging');
        clearDropMarker(session.containerEl);
      }
      cancelAllAnimations();
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
    };
  }, [cancelAllAnimations]);

  // 注册或注销单个列表项的 DOM 引用
  const registerItemRef = useCallback((id: T) => {
    return (el: HTMLElement | null) => {
      if (el) {
        itemRefs.current.set(id, el);
      } else {
        itemRefs.current.delete(id);
      }
    };
  }, []);

  // 注册或注销单个拖拽手柄的 DOM 引用（用于指针捕获与键盘焦点恢复）
  const registerHandleRef = useCallback((id: T) => {
    return (el: HTMLElement | null) => {
      if (el) {
        handleRefs.current.set(id, el);
      } else {
        handleRefs.current.delete(id);
      }
    };
  }, []);

  // 处理列表项或手柄指针按下事件，启动待激活拖拽会话
  const handleItemPointerDown = useCallback(
    (id: T, event: React.PointerEvent<HTMLElement>) => {
      if (disabled || items.length < 2 || event.button !== 0 || dragSessionRef.current !== null) {
        return;
      }

      const itemEl = itemRefs.current.get(id);
      const containerEl = containerRef.current;
      if (!itemEl || !containerEl) return;

      const captureEl = handleRefs.current.get(id) ?? event.currentTarget ?? itemEl;

      const sourceIndex = items.indexOf(id);
      if (sourceIndex < 0) return;

      const itemsSnapshot = [...items];

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const session = dragSessionRef.current;
        if (!session || moveEvent.pointerId !== session.pointerId) return;

        if (!session.isActive) {
          const distance = Math.hypot(
            moveEvent.clientX - session.startClientX,
            moveEvent.clientY - session.startClientY
          );
          if (distance < DRAG_THRESHOLD_PX) return;

          session.isActive = true;
          dragGenerationRef.current += 1;

          const activeAnim = activeAnimationsRef.current.get(session.tabId);
          if (activeAnim) {
            const beforeRect = session.itemEl.getBoundingClientRect();
            const beforeCenterY = beforeRect.top + beforeRect.height / 2;
            activeAnim.cancel();
            activeAnimationsRef.current.delete(session.tabId);
            const afterRect = session.itemEl.getBoundingClientRect();
            const afterCenterY = afterRect.top + afterRect.height / 2;
            session.startClientY -= beforeCenterY - afterCenterY;
          }
          session.itemEl.removeAttribute('data-settling');

          window.getSelection()?.removeAllRanges();

          try {
            session.captureEl.setPointerCapture(session.pointerId);
            session.captureActive = true;
          } catch {
            session.captureActive = false;
          }

          session.minDy = -session.itemEl.offsetTop - DRAG_OVERSHOOT_PX;
          session.maxDy =
            session.containerEl.offsetHeight -
            (session.itemEl.offsetTop + session.itemEl.offsetHeight) +
            DRAG_OVERSHOOT_PX;

          document.documentElement.classList.add('sidebar-dragging');
          session.containerEl.setAttribute('data-dragging', 'true');
          session.itemEl.setAttribute('data-dragged', 'true');
        }

        const rawDy =
          moveEvent.clientY -
          session.startClientY +
          (session.containerEl.scrollTop - session.startScrollTop);
        const clampedDy = Math.min(Math.max(rawDy, session.minDy), session.maxDy);
        session.itemEl.style.translate = `0px ${clampedDy}px`;

        const itemEls = session.itemsSnapshot
          .map((itemId) => itemRefs.current.get(itemId))
          .filter((el): el is HTMLElement => Boolean(el));

        const candidateIndex = findDropIndex(session.containerEl, itemEls, moveEvent.clientY);
        const hasMarker = updateDropMarker(
          session.containerEl,
          itemEls,
          session.sourceIndex,
          candidateIndex
        );
        session.dropIndex = hasMarker ? candidateIndex : null;
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        const session = dragSessionRef.current;
        if (!session || upEvent.pointerId !== session.pointerId) return;
        endDragSession(true, false);
      };

      const handlePointerCancel = (cancelEvent: PointerEvent) => {
        const session = dragSessionRef.current;
        if (!session || cancelEvent.pointerId !== session.pointerId) return;
        endDragSession(false, false);
      };

      const handleLostPointerCapture = (captureEvent: PointerEvent) => {
        const session = dragSessionRef.current;
        if (!session || captureEvent.pointerId !== session.pointerId) return;
        endDragSession(false, false);
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape') return;
        const session = dragSessionRef.current;
        if (!session || !session.isActive) return;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        endDragSession(false, true);
      };

      const handleWindowBlur = () => {
        if (dragSessionRef.current) {
          endDragSession(false, false);
        }
      };

      const cleanupListeners = () => {
        document.removeEventListener('pointermove', handlePointerMove);
        document.removeEventListener('pointerup', handlePointerUp);
        document.removeEventListener('pointercancel', handlePointerCancel);
        document.removeEventListener('keydown', handleKeyDown, true);
        window.removeEventListener('blur', handleWindowBlur);
        captureEl.removeEventListener('lostpointercapture', handleLostPointerCapture);
      };

      dragSessionRef.current = {
        pointerId: event.pointerId,
        tabId: id,
        sourceIndex,
        itemsSnapshot,
        itemEl,
        captureEl,
        containerEl,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startScrollTop: containerEl.scrollTop,
        minDy: 0,
        maxDy: 0,
        isActive: false,
        dropIndex: null,
        captureActive: false,
        cleanupListeners,
      };

      document.addEventListener('pointermove', handlePointerMove);
      document.addEventListener('pointerup', handlePointerUp);
      document.addEventListener('pointercancel', handlePointerCancel);
      document.addEventListener('keydown', handleKeyDown, true);
      window.addEventListener('blur', handleWindowBlur);
      captureEl.addEventListener('lostpointercapture', handleLostPointerCapture);
    },
    [disabled, endDragSession, items]
  );

  // 处理 Alt + 上下方向键辅助排序，满足键盘无障碍调整需求
  const handleItemKeyDown = useCallback(
    (id: T, event: React.KeyboardEvent<HTMLElement>) => {
      if (disabled || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (dragSessionRef.current?.isActive) return;

      const currentIndex = items.indexOf(id);
      if (currentIndex < 0) return;

      const targetIndex = event.key === 'ArrowUp' ? currentIndex - 1 : currentIndex + 1;
      if (targetIndex < 0 || targetIndex >= items.length) return;

      const nextItems = [...items];
      const [moved] = nextItems.splice(currentIndex, 1);
      nextItems.splice(targetIndex, 0, moved);

      commitOrderWithFlip(nextItems, {
        movedId: id,
        isPointerRelease: false,
        restoreFocus: true,
      });
      announce(formatReorderedMessage(getItemLabel(id), targetIndex + 1, nextItems.length));
    },
    [announce, commitOrderWithFlip, disabled, formatReorderedMessage, getItemLabel, items]
  );

  // 在拖拽结束后捕获并拦截紧随其后的合成 click 事件，防止意外切换路由
  const handleContainerClickCapture = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (!suppressClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickRef.current = false;
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
  }, []);

  // 键盘焦点进入某一项或手柄时确保整项进入可视区域（避开运行中的动画）
  const handleContainerFocus = useCallback((event: React.FocusEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const itemEl = target.closest<HTMLElement>('[data-sort-id]');
    const id = itemEl?.getAttribute('data-sort-id') as T | null;
    if (!itemEl || !id || activeAnimationsRef.current.has(id)) return;
    if (target.matches(':focus-visible')) {
      itemEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, []);

  return {
    containerRef,
    announcement,
    registerItemRef,
    registerHandleRef,
    handleItemPointerDown,
    handleItemKeyDown,
    handleContainerClickCapture,
    handleContainerFocus,
  };
}
