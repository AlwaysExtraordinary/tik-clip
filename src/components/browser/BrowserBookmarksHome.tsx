import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dropdown, Input } from '@heroui/react';
import { Icon } from '@iconify/react';
import { useTranslation } from 'react-i18next';
import { BookmarkRootEntry, BrowserBookmark, BrowserBookmarkFolder } from '@/types/browser';
import { SiteFavicon } from './SiteFavicon';
import { extractHostname } from '@/services/browser/nativeBrowser';
import { cn } from '@/utils/cn';

interface BrowserBookmarksHomeProps {
  bookmarks: BrowserBookmark[];
  folders: BrowserBookmarkFolder[];
  onOpenBookmark: (url: string) => void;
  onAddBookmark: () => void;
  onEditBookmark: (bookmark: BrowserBookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onReorderRootItems: (
    orderedEntries: Array<{ kind: 'bookmark' | 'folder'; id: string }>
  ) => Promise<void> | void;
  onCreateFolder: (
    sourceBookmarkId: string,
    targetBookmarkId: string,
    defaultName: string
  ) => Promise<string | null> | void;
  onMoveBookmarkToFolder: (bookmarkId: string, folderId: string) => Promise<void> | void;
  onRemoveBookmarkFromFolder: (bookmarkId: string) => Promise<void> | void;
  onReorderFolderBookmarks: (
    folderId: string,
    orderedBookmarkIds: string[]
  ) => Promise<void> | void;
  onRenameFolder: (folderId: string, name: string) => Promise<void> | void;
  onUngroupFolder: (folderId: string) => Promise<void> | void;
  onDeleteFolder: (folderId: string) => Promise<void> | void;
}

type RootDragIntent =
  | { type: 'reorder'; targetKey: string; position: 'before' | 'after' }
  | { type: 'create-folder'; targetBookmarkId: string }
  | { type: 'merge-into-folder'; targetFolderId: string }
  | null;

type FolderDragIntent =
  | { type: 'reorder'; targetBookmarkId: string; position: 'before' | 'after' }
  | { type: 'move-out' }
  | null;

interface ActiveDragState {
  scope: 'root' | 'folder';
  kind: 'bookmark' | 'folder';
  id: string;
  key: string;
  folderId?: string;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  label: string;
  bookmark?: BrowserBookmark;
  folderChildren?: BrowserBookmark[];
}

type FolderOverlayPhase = 'opening' | 'open' | 'closing';

const DRAG_THRESHOLD_PX = 6;
const FOLDER_CLOSE_DURATION_MS = 220;

function entryKey(kind: 'bookmark' | 'folder', id: string): string {
  return `${kind}:${id}`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// 计算展开浮层相对于来源文件夹卡片的 FLIP 缩放位移变换
function computeFolderFlipTransform(originRect: DOMRect, panelRect: DOMRect): string {
  const originCx = originRect.left + originRect.width / 2;
  const originCy = originRect.top + originRect.height / 2;
  const panelCx = panelRect.left + panelRect.width / 2;
  const panelCy = panelRect.top + panelRect.height / 2;
  const dx = originCx - panelCx;
  const dy = originCy - panelCy;
  const scaleX = originRect.width / Math.max(panelRect.width, 1);
  const scaleY = originRect.height / Math.max(panelRect.height, 1);
  const scale = Math.max(0.22, Math.min(0.42, Math.min(scaleX, scaleY)));
  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
}

/**
 * 浏览页默认主页视图：以卡片网格展示收藏站点与文件夹，支持拖拽排序、拖拽重叠生成文件夹、文件夹衔接动效展开与改名
 */
export const BrowserBookmarksHome: React.FC<BrowserBookmarksHomeProps> = ({
  bookmarks,
  folders,
  onOpenBookmark,
  onAddBookmark,
  onEditBookmark,
  onDeleteBookmark,
  onReorderRootItems,
  onCreateFolder,
  onMoveBookmarkToFolder,
  onRemoveBookmarkFromFolder,
  onReorderFolderBookmarks,
  onRenameFolder,
  onUngroupFolder,
  onDeleteFolder,
}) => {
  const { t } = useTranslation();

  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [folderPhase, setFolderPhase] = useState<FolderOverlayPhase>('open');
  const [isEditingFolderName, setIsEditingFolderName] = useState(false);
  const [folderNameDraft, setFolderNameDraft] = useState('');

  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [rootIntent, setRootIntent] = useState<RootDragIntent>(null);
  const [folderIntent, setFolderIntent] = useState<FolderDragIntent>(null);

  const rootGridRef = useRef<HTMLDivElement>(null);
  const rootCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevCardLayoutRef = useRef<Map<string, { left: number; top: number }>>(new Map());
  const cardFlipAnimsRef = useRef<Map<string, Animation>>(new Map());
  const folderCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const folderPanelRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameGuardUntilRef = useRef<number>(0);
  const folderOriginRectRef = useRef<DOMRect | null>(null);
  const folderCloseTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  // 构建根网格统一排序列表（顶层书签 + 非空文件夹）
  const rootEntries = useMemo<BookmarkRootEntry[]>(() => {
    const childrenByFolder = new Map<string, BrowserBookmark[]>();
    const rootBookmarks: BrowserBookmark[] = [];

    for (const bm of bookmarks) {
      if (bm.folderId) {
        const list = childrenByFolder.get(bm.folderId) ?? [];
        list.push(bm);
        childrenByFolder.set(bm.folderId, list);
      } else {
        rootBookmarks.push(bm);
      }
    }

    const entries: BookmarkRootEntry[] = [];
    for (const bm of rootBookmarks) {
      entries.push({ kind: 'bookmark', id: bm.id, order: bm.order, bookmark: bm });
    }
    for (const folder of folders) {
      const children = (childrenByFolder.get(folder.id) ?? []).sort((a, b) => a.order - b.order);
      if (children.length > 0) {
        entries.push({ kind: 'folder', id: folder.id, order: folder.order, folder, children });
      }
    }

    return entries.sort((a, b) => a.order - b.order);
  }, [bookmarks, folders]);

  const activeFolderEntry = useMemo(() => {
    if (!openFolderId) return null;
    const found = rootEntries.find(
      (entry): entry is Extract<BookmarkRootEntry, { kind: 'folder' }> =>
        entry.kind === 'folder' && entry.id === openFolderId
    );
    return found ?? null;
  }, [openFolderId, rootEntries]);

  // 监听网格容器尺寸与条目顺序变化，在列数折行或排序变化时对站点卡片应用连续 FLIP 补间动画
  const animateRootGridReflow = useCallback(() => {
    const prevMap = prevCardLayoutRef.current;
    const nextMap = new Map<string, { left: number; top: number }>();
    const reduced = prefersReducedMotion();

    rootCardRefs.current.forEach((el, key) => {
      const left = el.offsetLeft;
      const top = el.offsetTop;
      nextMap.set(key, { left, top });

      if (reduced || activeDrag) return;
      const prev = prevMap.get(key);
      if (!prev) return;
      const dx = prev.left - left;
      const dy = prev.top - top;
      // 仅在卡片跨行/跨列明显位移时补间，普通逐帧等比缩放直接跟随容器连续过渡
      if (Math.hypot(dx, dy) < 16) return;

      cardFlipAnimsRef.current.get(key)?.cancel();
      const anim = el.animate(
        [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
        {
          duration: 260,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        }
      );
      cardFlipAnimsRef.current.set(key, anim);
      anim.onfinish = () => {
        if (cardFlipAnimsRef.current.get(key) === anim) {
          cardFlipAnimsRef.current.delete(key);
        }
      };
    });

    prevCardLayoutRef.current = nextMap;
  }, [activeDrag]);

  useLayoutEffect(() => {
    animateRootGridReflow();
  }, [rootEntries, animateRootGridReflow]);

  useEffect(() => {
    const gridEl = rootGridRef.current;
    if (!gridEl) return;
    const observer = new ResizeObserver(() => {
      animateRootGridReflow();
    });
    observer.observe(gridEl);
    return () => observer.disconnect();
  }, [animateRootGridReflow, rootEntries.length]);

  // 组件卸载时清理未完成的关闭定时器与卡片补间动画
  useEffect(() => {
    const anims = cardFlipAnimsRef.current;
    return () => {
      if (folderCloseTimerRef.current !== null) {
        window.clearTimeout(folderCloseTimerRef.current);
      }
      anims.forEach((anim) => anim.cancel());
      anims.clear();
    };
  }, []);

  // 文件夹被删空或解散后自动关闭展开浮层
  useEffect(() => {
    if (openFolderId && !activeFolderEntry) {
      if (folderCloseTimerRef.current !== null) {
        window.clearTimeout(folderCloseTimerRef.current);
        folderCloseTimerRef.current = null;
      }
      setOpenFolderId(null);
      setIsEditingFolderName(false);
    }
  }, [openFolderId, activeFolderEntry]);

  // 进入文件夹改名态（设置短时保护窗，防止下拉菜单关闭归还焦点时误触发失焦退出）
  const beginFolderRename = useCallback((currentName: string) => {
    renameGuardUntilRef.current = performance.now() + 260;
    setFolderNameDraft(currentName);
    setIsEditingFolderName(true);
  }, []);

  // 进入改名态后可靠聚焦并全选输入框（覆盖 HeroUI Dropdown 卸载后的焦点回退）
  useEffect(() => {
    if (!isEditingFolderName || !openFolderId) return;

    const focusInput = () => {
      const input = renameInputRef.current;
      if (!input || document.activeElement === input) return;
      input.focus({ preventScroll: true });
      input.select();
    };

    const rafId = window.requestAnimationFrame(focusInput);
    const t1 = window.setTimeout(focusInput, 80);
    const t2 = window.setTimeout(focusInput, 180);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isEditingFolderName, openFolderId]);

  // 关闭文件夹（默认执行反向缩回来源卡片的衔接动画）
  const closeFolder = useCallback(
    (instant = false) => {
      if (!openFolderId) return;
      if (folderCloseTimerRef.current !== null) {
        window.clearTimeout(folderCloseTimerRef.current);
        folderCloseTimerRef.current = null;
      }

      setIsEditingFolderName(false);

      const panelEl = folderPanelRef.current;
      if (instant || prefersReducedMotion() || !panelEl) {
        setOpenFolderId(null);
        setFolderPhase('open');
        return;
      }

      setFolderPhase('closing');
      const cardEl = rootCardRefs.current.get(entryKey('folder', openFolderId));
      const targetRect = cardEl?.getBoundingClientRect() ?? folderOriginRectRef.current;
      const panelRect = panelEl.getBoundingClientRect();
      const targetTransform = targetRect
        ? computeFolderFlipTransform(targetRect, panelRect)
        : 'scale(0.92)';

      panelEl.style.transition =
        'transform 220ms cubic-bezier(0.4, 0, 0.2, 1), opacity 180ms ease-in';
      panelEl.style.transform = targetTransform;
      panelEl.style.opacity = '0';

      folderCloseTimerRef.current = window.setTimeout(() => {
        folderCloseTimerRef.current = null;
        setOpenFolderId(null);
        setFolderPhase('open');
      }, FOLDER_CLOSE_DURATION_MS);
    },
    [openFolderId]
  );

  // 展开文件夹时按 Escape 关闭（编辑名称态先取消重命名）
  useEffect(() => {
    if (!openFolderId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isEditingFolderName) {
        setIsEditingFolderName(false);
        return;
      }
      closeFolder(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openFolderId, isEditingFolderName, closeFolder]);

  // 展开文件夹首帧从来源文件夹卡片位置平滑放大衔接至中央
  useLayoutEffect(() => {
    if (!openFolderId || folderPhase !== 'opening') return;
    const panelEl = folderPanelRef.current;
    if (!panelEl) return;

    if (prefersReducedMotion()) {
      panelEl.style.transition = '';
      panelEl.style.transform = '';
      panelEl.style.opacity = '';
      setFolderPhase('open');
      return;
    }

    const originRect = folderOriginRectRef.current;
    const panelRect = panelEl.getBoundingClientRect();
    const startTransform = originRect
      ? computeFolderFlipTransform(originRect, panelRect)
      : 'scale(0.9)';

    panelEl.style.transition = 'none';
    panelEl.style.transform = startTransform;
    panelEl.style.opacity = '0';
    // 强制提交初始帧位置，避免展开时出现首帧闪现
    void panelEl.offsetWidth;

    const rafId = window.requestAnimationFrame(() => {
      panelEl.style.transition =
        'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out';
      panelEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
      panelEl.style.opacity = '1';
      setFolderPhase('open');
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [openFolderId, folderPhase]);

  const registerRootCardRef = useCallback(
    (key: string) => (el: HTMLDivElement | null) => {
      if (el) {
        rootCardRefs.current.set(key, el);
      } else {
        rootCardRefs.current.delete(key);
      }
    },
    []
  );

  const registerFolderCardRef = useCallback(
    (id: string) => (el: HTMLDivElement | null) => {
      if (el) {
        folderCardRefs.current.set(id, el);
      } else {
        folderCardRefs.current.delete(id);
      }
    },
    []
  );

  // 打开文件夹并记录来源卡片几何区域用于衔接动效
  const openFolder = useCallback(
    (folder: BrowserBookmarkFolder, startRename = false) => {
      if (folderCloseTimerRef.current !== null) {
        window.clearTimeout(folderCloseTimerRef.current);
        folderCloseTimerRef.current = null;
      }

      const cardEl = rootCardRefs.current.get(entryKey('folder', folder.id));
      folderOriginRectRef.current = cardEl ? cardEl.getBoundingClientRect() : null;

      setOpenFolderId(folder.id);
      setFolderPhase('opening');
      if (startRename) {
        beginFolderRename(folder.name);
      } else {
        setFolderNameDraft(folder.name);
        setIsEditingFolderName(false);
      }
    },
    [beginFolderRename]
  );

  // 提交文件夹改名
  const commitFolderRename = useCallback(async () => {
    if (!activeFolderEntry) return;
    const nextName = folderNameDraft.trim();
    setIsEditingFolderName(false);
    if (nextName && nextName !== activeFolderEntry.folder.name) {
      await onRenameFolder(activeFolderEntry.folder.id, nextName);
    }
  }, [activeFolderEntry, folderNameDraft, onRenameFolder]);

  // 根据指针位置计算根网格拖拽放置意图（排序 vs 重叠生成/移入文件夹）
  const computeRootDragIntent = useCallback(
    (clientX: number, clientY: number, drag: ActiveDragState): RootDragIntent => {
      let bestGapCandidate: {
        targetKey: string;
        position: 'before' | 'after';
        dist: number;
      } | null = null;

      for (const entry of rootEntries) {
        const key = entryKey(entry.kind, entry.id);
        if (key === drag.key) continue;
        const el = rootCardRefs.current.get(key);
        if (!el) continue;
        const rect = el.getBoundingClientRect();

        // 命中目标卡片内部区域
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const relX = (clientX - rect.left) / Math.max(rect.width, 1);

          if (drag.kind === 'bookmark') {
            if (entry.kind === 'folder' && relX >= 0.16 && relX <= 0.84) {
              return { type: 'merge-into-folder', targetFolderId: entry.id };
            }
            if (entry.kind === 'bookmark' && relX >= 0.22 && relX <= 0.78) {
              return { type: 'create-folder', targetBookmarkId: entry.id };
            }
          }

          return {
            type: 'reorder',
            targetKey: key,
            position: relX < 0.5 ? 'before' : 'after',
          };
        }

        // 指针落在卡片之间的间隙或行尾：匹配同一行最近卡片
        if (clientY >= rect.top - 10 && clientY <= rect.bottom + 10) {
          const centerX = rect.left + rect.width / 2;
          const dist = Math.abs(clientX - centerX);
          if (!bestGapCandidate || dist < bestGapCandidate.dist) {
            bestGapCandidate = {
              targetKey: key,
              position: clientX < centerX ? 'before' : 'after',
              dist,
            };
          }
        }
      }

      if (bestGapCandidate && bestGapCandidate.dist < 180) {
        return {
          type: 'reorder',
          targetKey: bestGapCandidate.targetKey,
          position: bestGapCandidate.position,
        };
      }
      return null;
    },
    [rootEntries]
  );

  // 根据指针位置计算文件夹内部拖拽意图（组内排序 vs 拖出文件夹）
  const computeFolderDragIntent = useCallback(
    (clientX: number, clientY: number, drag: ActiveDragState): FolderDragIntent => {
      const panelEl = folderPanelRef.current;
      if (panelEl) {
        const panelRect = panelEl.getBoundingClientRect();
        const isOutside =
          clientX < panelRect.left - 8 ||
          clientX > panelRect.right + 8 ||
          clientY < panelRect.top - 8 ||
          clientY > panelRect.bottom + 8;
        if (isOutside) {
          return { type: 'move-out' };
        }
      }

      if (!activeFolderEntry) return null;

      let bestCandidate: {
        targetBookmarkId: string;
        position: 'before' | 'after';
        dist: number;
      } | null = null;

      for (const bm of activeFolderEntry.children) {
        if (bm.id === drag.id) continue;
        const el = folderCardRefs.current.get(bm.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();

        if (clientY >= rect.top - 10 && clientY <= rect.bottom + 10) {
          const centerX = rect.left + rect.width / 2;
          const dist = Math.abs(clientX - centerX);
          if (!bestCandidate || dist < bestCandidate.dist) {
            bestCandidate = {
              targetBookmarkId: bm.id,
              position: clientX < centerX ? 'before' : 'after',
              dist,
            };
          }
        }
      }

      if (bestCandidate) {
        return {
          type: 'reorder',
          targetBookmarkId: bestCandidate.targetBookmarkId,
          position: bestCandidate.position,
        };
      }
      return null;
    },
    [activeFolderEntry]
  );

  /**
   * 发起卡片 Pointer 拖拽（超过移动阈值后激活，不影响正常点击打开站点）
   * @param e 指针按下事件
   * @param meta 待拖拽卡片元信息
   */
  const startCardDrag = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      meta: Omit<ActiveDragState, 'x' | 'y' | 'offsetX' | 'offsetY' | 'width' | 'height'>
    ) => {
      if (e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, input, [role="menu"], [role="menuitem"]')) return;

      const cardEl = e.currentTarget;
      const rect = cardEl.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const offsetX = startX - rect.left;
      const offsetY = startY - rect.top;

      let started = false;
      let latestRootIntent: RootDragIntent = null;
      let latestFolderIntent: FolderDragIntent = null;
      let currentDrag: ActiveDragState | null = null;

      const cleanup = () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        window.removeEventListener('keydown', handleKeyDown);
        document.documentElement.classList.remove('sidebar-dragging');
      };

      const handleMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (!started) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          started = true;
          suppressClickRef.current = true;
          document.documentElement.classList.add('sidebar-dragging');
        }

        currentDrag = {
          ...meta,
          x: moveEvent.clientX,
          y: moveEvent.clientY,
          offsetX,
          offsetY,
          width: rect.width,
          height: rect.height,
        };
        setActiveDrag(currentDrag);

        if (meta.scope === 'root') {
          latestRootIntent = computeRootDragIntent(
            moveEvent.clientX,
            moveEvent.clientY,
            currentDrag
          );
          setRootIntent(latestRootIntent);
        } else {
          latestFolderIntent = computeFolderDragIntent(
            moveEvent.clientX,
            moveEvent.clientY,
            currentDrag
          );
          setFolderIntent(latestFolderIntent);
        }
      };

      const handleUp = () => {
        cleanup();
        if (!started || !currentDrag) return;

        setActiveDrag(null);
        setRootIntent(null);
        setFolderIntent(null);

        // 拖拽松手后异步复位 click 拦截标记
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);

        if (meta.scope === 'root' && latestRootIntent) {
          if (latestRootIntent.type === 'create-folder') {
            onCreateFolder(
              meta.id,
              latestRootIntent.targetBookmarkId,
              t('browser.defaultFolderName')
            );
          } else if (latestRootIntent.type === 'merge-into-folder') {
            onMoveBookmarkToFolder(meta.id, latestRootIntent.targetFolderId);
          } else if (latestRootIntent.type === 'reorder') {
            const { targetKey, position } = latestRootIntent;
            const withoutSource = rootEntries.filter(
              (entry) => entryKey(entry.kind, entry.id) !== meta.key
            );
            const targetIndex = withoutSource.findIndex(
              (entry) => entryKey(entry.kind, entry.id) === targetKey
            );
            if (targetIndex !== -1) {
              const insertAt = position === 'before' ? targetIndex : targetIndex + 1;
              const nextOrder = [
                ...withoutSource.slice(0, insertAt),
                { kind: meta.kind, id: meta.id },
                ...withoutSource.slice(insertAt),
              ].map((item) => ({ kind: item.kind, id: item.id }));
              onReorderRootItems(nextOrder);
            }
          }
        } else if (meta.scope === 'folder' && meta.folderId && latestFolderIntent) {
          if (latestFolderIntent.type === 'move-out') {
            onRemoveBookmarkFromFolder(meta.id);
          } else if (latestFolderIntent.type === 'reorder' && activeFolderEntry) {
            const ids = activeFolderEntry.children.map((b) => b.id).filter((id) => id !== meta.id);
            const targetIdx = ids.indexOf(latestFolderIntent.targetBookmarkId);
            if (targetIdx !== -1) {
              const insertAt = latestFolderIntent.position === 'before' ? targetIdx : targetIdx + 1;
              const nextIds = [...ids.slice(0, insertAt), meta.id, ...ids.slice(insertAt)];
              onReorderFolderBookmarks(meta.folderId, nextIds);
            }
          }
        }
      };

      const handleCancel = () => {
        cleanup();
        setActiveDrag(null);
        setRootIntent(null);
        setFolderIntent(null);
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          handleCancel();
        }
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
      window.addEventListener('keydown', handleKeyDown);
    },
    [
      activeFolderEntry,
      computeFolderDragIntent,
      computeRootDragIntent,
      onCreateFolder,
      onMoveBookmarkToFolder,
      onRemoveBookmarkFromFolder,
      onReorderFolderBookmarks,
      onReorderRootItems,
      rootEntries,
      t,
    ]
  );

  // 渲染单个书签卡片（复用于根网格与文件夹展开视图）
  const renderBookmarkCard = (bm: BrowserBookmark, scope: 'root' | 'folder', folderId?: string) => {
    const key = entryKey('bookmark', bm.id);
    const isDragged = activeDrag?.scope === scope && activeDrag.id === bm.id;

    const isMergeTarget =
      scope === 'root' &&
      rootIntent?.type === 'create-folder' &&
      rootIntent.targetBookmarkId === bm.id;

    const insertPosition =
      scope === 'root'
        ? rootIntent?.type === 'reorder' && rootIntent.targetKey === key
          ? rootIntent.position
          : null
        : folderIntent?.type === 'reorder' && folderIntent.targetBookmarkId === bm.id
          ? folderIntent.position
          : null;

    return (
      <div
        key={bm.id}
        ref={scope === 'root' ? registerRootCardRef(key) : registerFolderCardRef(bm.id)}
        role="button"
        tabIndex={0}
        title={bm.url}
        onPointerDown={(e) =>
          startCardDrag(e, {
            scope,
            kind: 'bookmark',
            id: bm.id,
            key,
            folderId,
            label: bm.title || extractHostname(bm.url),
            bookmark: bm,
          })
        }
        onClick={() => {
          if (suppressClickRef.current) return;
          if (scope === 'folder') {
            closeFolder(true);
          }
          onOpenBookmark(bm.url);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (scope === 'folder') {
              closeFolder(true);
            }
            onOpenBookmark(bm.url);
          }
        }}
        className={cn(
          'group relative flex flex-col items-center gap-2.5 pt-5 pb-3.5 px-3 rounded-2xl border border-border/60 hover:border-border transition-all duration-150 cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          scope === 'folder' ? 'bg-surface/80 hover:bg-surface' : 'bg-surface/65 hover:bg-surface',
          isDragged && 'opacity-30 scale-95',
          isMergeTarget && 'ring-2 ring-accent bg-accent/10 border-accent/60 scale-[1.03]'
        )}
      >
        {/* 拖拽排序插入指示线 */}
        {insertPosition === 'before' && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-2 top-2 bottom-2 w-1 rounded-full bg-accent shadow-subtle z-20"
          />
        )}
        {insertPosition === 'after' && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-2 top-2 bottom-2 w-1 rounded-full bg-accent shadow-subtle z-20"
          />
        )}

        {/* 右上角统一收起操作菜单，彻底避免与站点图标重叠 */}
        <div
          className="absolute top-1.5 right-1.5 z-10"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <Dropdown>
            <Dropdown.Trigger
              aria-label={t('common.more')}
              className="size-6 rounded-lg flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover/80 data-[open=true]:bg-surface-hover/80 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[open=true]:opacity-100 transition-[opacity,background-color,color] cursor-pointer"
            >
              <Icon icon="lucide:ellipsis" className="size-3.5" aria-hidden="true" />
            </Dropdown.Trigger>
            <Dropdown.Popover className="min-w-36 rounded-xl">
              <Dropdown.Menu
                onAction={(actionKey) => {
                  if (actionKey === 'edit') {
                    onEditBookmark(bm);
                  } else if (actionKey === 'removeFromFolder') {
                    onRemoveBookmarkFromFolder(bm.id);
                  } else if (actionKey === 'delete') {
                    onDeleteBookmark(bm.id);
                  }
                }}
              >
                <Dropdown.Item id="edit" className="rounded-lg px-2 py-1.5 min-h-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <Icon icon="lucide:pencil" className="size-3.5" aria-hidden="true" />
                    <span>{t('browser.editBookmark')}</span>
                  </div>
                </Dropdown.Item>
                {scope === 'folder' && (
                  <Dropdown.Item id="removeFromFolder" className="rounded-lg px-2 py-1.5 min-h-0">
                    <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                      <Icon icon="lucide:folder-output" className="size-3.5" aria-hidden="true" />
                      <span>{t('browser.removeFromFolder')}</span>
                    </div>
                  </Dropdown.Item>
                )}
                <Dropdown.Item id="delete" className="rounded-lg px-2 py-1.5 min-h-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-danger">
                    <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                    <span>{t('common.delete')}</span>
                  </div>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>

        <SiteFavicon url={bm.url} title={bm.title} iconUrl={bm.iconUrl} size="lg" />

        <div className="w-full text-center min-w-0">
          <div className="text-xs font-medium text-foreground truncate">
            {bm.title || extractHostname(bm.url)}
          </div>
          <div className="text-[11px] text-foreground-muted truncate mt-0.5">
            {extractHostname(bm.url)}
          </div>
        </div>
      </div>
    );
  };

  // 渲染文件夹卡片（展示最多 4 个缩小的站点图标）
  const renderFolderCard = (folder: BrowserBookmarkFolder, children: BrowserBookmark[]) => {
    const key = entryKey('folder', folder.id);
    const isDragged = activeDrag?.scope === 'root' && activeDrag.key === key;
    const isCurrentlyExpanded = openFolderId === folder.id && folderPhase !== 'closing';
    const isDropIntoTarget =
      rootIntent?.type === 'merge-into-folder' && rootIntent.targetFolderId === folder.id;
    const insertPosition =
      rootIntent?.type === 'reorder' && rootIntent.targetKey === key ? rootIntent.position : null;
    const previewChildren = children.slice(0, 4);

    return (
      <div
        key={folder.id}
        ref={registerRootCardRef(key)}
        role="button"
        tabIndex={0}
        title={folder.name}
        onPointerDown={(e) =>
          startCardDrag(e, {
            scope: 'root',
            kind: 'folder',
            id: folder.id,
            key,
            label: folder.name,
            folderChildren: previewChildren,
          })
        }
        onClick={() => {
          if (suppressClickRef.current) return;
          openFolder(folder, false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openFolder(folder, false);
          }
        }}
        className={cn(
          'group relative flex flex-col items-center gap-2.5 pt-5 pb-3.5 px-3 rounded-2xl bg-surface/65 hover:bg-surface border border-border/60 hover:border-border transition-all duration-200 cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          isDragged && 'opacity-30 scale-95',
          isCurrentlyExpanded && 'opacity-0 scale-90',
          isDropIntoTarget && 'ring-2 ring-accent bg-accent/10 border-accent/60 scale-[1.03]'
        )}
      >
        {insertPosition === 'before' && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-2 top-2 bottom-2 w-1 rounded-full bg-accent shadow-subtle z-20"
          />
        )}
        {insertPosition === 'after' && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-2 top-2 bottom-2 w-1 rounded-full bg-accent shadow-subtle z-20"
          />
        )}

        {/* 右上角文件夹操作菜单 */}
        <div
          className="absolute top-1.5 right-1.5 z-10"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <Dropdown>
            <Dropdown.Trigger
              aria-label={t('common.more')}
              className="size-6 rounded-lg flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover/80 data-[open=true]:bg-surface-hover/80 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[open=true]:opacity-100 transition-[opacity,background-color,color] cursor-pointer"
            >
              <Icon icon="lucide:ellipsis" className="size-3.5" aria-hidden="true" />
            </Dropdown.Trigger>
            <Dropdown.Popover className="min-w-36 rounded-xl">
              <Dropdown.Menu
                onAction={(actionKey) => {
                  if (actionKey === 'rename') {
                    openFolder(folder, true);
                  } else if (actionKey === 'ungroup') {
                    onUngroupFolder(folder.id);
                  } else if (actionKey === 'delete') {
                    onDeleteFolder(folder.id);
                  }
                }}
              >
                <Dropdown.Item id="rename" className="rounded-lg px-2 py-1.5 min-h-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <Icon icon="lucide:pencil" className="size-3.5" aria-hidden="true" />
                    <span>{t('browser.renameFolder')}</span>
                  </div>
                </Dropdown.Item>
                <Dropdown.Item id="ungroup" className="rounded-lg px-2 py-1.5 min-h-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <Icon icon="lucide:folder-symlink" className="size-3.5" aria-hidden="true" />
                    <span>{t('browser.ungroupFolder')}</span>
                  </div>
                </Dropdown.Item>
                <Dropdown.Item id="delete" className="rounded-lg px-2 py-1.5 min-h-0">
                  <div className="flex items-center gap-2 text-xs font-medium text-danger">
                    <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                    <span>{t('browser.deleteFolder')}</span>
                  </div>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>

        {/* 2×2 缩略站点图标预览格 */}
        <div className="size-11 rounded-2xl bg-background/80 border border-border/60 shadow-subtle p-1.5 grid grid-cols-2 grid-rows-2 gap-1 place-items-center shrink-0">
          {previewChildren.map((child) => (
            <SiteFavicon
              key={child.id}
              url={child.url}
              title={child.title}
              iconUrl={child.iconUrl}
              size="xs"
            />
          ))}
        </div>

        <div className="w-full text-center min-w-0">
          <div className="text-xs font-medium text-foreground truncate">{folder.name}</div>
          <div className="text-[11px] text-foreground-muted truncate mt-0.5 tabular-nums">
            {t('browser.folderSiteCount', { count: children.length })}
          </div>
        </div>
      </div>
    );
  };

  // 计算拖拽浮层底部状态提示文案
  const dragBadgeText = (() => {
    if (!activeDrag) return null;
    if (activeDrag.scope === 'root') {
      if (rootIntent?.type === 'create-folder') return t('browser.dropToCreateFolder');
      if (rootIntent?.type === 'merge-into-folder') return t('browser.dropIntoFolder');
    } else if (activeDrag.scope === 'folder') {
      if (folderIntent?.type === 'move-out') return t('browser.dropToRemoveFromFolder');
    }
    return null;
  })();

  const isOverlayBackdropVisible = folderPhase === 'open';

  return (
    <div className="@container relative flex-1 min-h-0 h-full overflow-hidden">
      <div className="scrollbar h-full overflow-y-auto overscroll-contain px-4 py-5 @[460px]:px-6 @[460px]:py-7 @[680px]:px-10 @[680px]:py-9">
        <div className="max-w-4xl mx-auto flex flex-col gap-5 @[460px]:gap-6">
          {/* 标题栏 */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-foreground min-w-0">
              <Icon icon="lucide:star" className="size-4 text-accent shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold truncate">{t('browser.bookmarksTitle')}</h2>
              {bookmarks.length > 0 && (
                <span className="text-xs text-foreground-muted tabular-nums shrink-0">
                  ({bookmarks.length})
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onAddBookmark}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-foreground-muted hover:text-foreground bg-surface hover:bg-surface-hover border border-border/70 transition-colors cursor-pointer shrink-0"
            >
              <Icon icon="lucide:plus" className="size-3.5" aria-hidden="true" />
              <span>{t('browser.addBookmark')}</span>
            </button>
          </div>

          {/* 收藏站点与文件夹网格 */}
          {rootEntries.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-border/80 bg-surface/40 px-5 py-12 @[460px]:px-6 @[460px]:py-14 flex flex-col items-center justify-center text-center gap-3">
              <div className="size-12 rounded-2xl bg-accent/10 text-accent flex items-center justify-center">
                <Icon icon="lucide:compass" className="size-6" aria-hidden="true" />
              </div>
              <div className="space-y-1 max-w-sm">
                <p className="text-sm font-medium text-foreground">{t('browser.emptyBookmarks')}</p>
                <p className="text-xs text-foreground-muted leading-relaxed">
                  {t('browser.emptyBookmarksHint')}
                </p>
              </div>
              <button
                type="button"
                onClick={onAddBookmark}
                className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-accent text-accent-foreground hover:opacity-90 active:scale-95 transition-all cursor-pointer"
              >
                <Icon icon="lucide:plus" className="size-3.5" aria-hidden="true" />
                <span>{t('browser.addBookmark')}</span>
              </button>
            </div>
          ) : (
            <div
              ref={rootGridRef}
              className="relative grid grid-cols-2 @[320px]:grid-cols-3 @[460px]:grid-cols-4 @[620px]:grid-cols-5 @[780px]:grid-cols-6 gap-3 @[460px]:gap-3.5"
            >
              {rootEntries.map((entry) =>
                entry.kind === 'bookmark'
                  ? renderBookmarkCard(entry.bookmark, 'root')
                  : renderFolderCard(entry.folder, entry.children)
              )}
            </div>
          )}
        </div>
      </div>

      {/* 文件夹展开浮层（从来源文件夹卡片平滑衔接展开与收起） */}
      {activeFolderEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeFolderEntry.folder.name}
          onClick={() => {
            if (folderPhase === 'closing') return;
            if (isEditingFolderName) {
              commitFolderRename();
              return;
            }
            closeFolder(false);
          }}
          className={cn(
            'absolute inset-0 z-30 flex items-center justify-center p-4 bg-background/60 backdrop-blur-md transition-opacity duration-200',
            isOverlayBackdropVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          )}
        >
          <div
            ref={folderPanelRef}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'w-full max-w-lg max-h-[82%] rounded-3xl bg-background/95 border shadow-floating flex flex-col overflow-hidden will-change-transform',
              folderIntent?.type === 'move-out' ? 'border-accent border-dashed' : 'border-border'
            )}
          >
            {/* 文件夹顶栏：可点击改名的标题 + 文件夹菜单 + 关闭 */}
            <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-border/70 shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Icon
                  icon="lucide:folder-open"
                  className="size-4.5 text-accent shrink-0"
                  aria-hidden="true"
                />
                {isEditingFolderName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitFolderRename();
                    }}
                    className="flex-1 min-w-0"
                  >
                    <Input
                      ref={renameInputRef}
                      autoFocus
                      value={folderNameDraft}
                      onChange={(e) => setFolderNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setIsEditingFolderName(false);
                        }
                      }}
                      onBlur={() => {
                        if (performance.now() < renameGuardUntilRef.current) return;
                        commitFolderRename();
                      }}
                      placeholder={t('browser.folderNamePlaceholder')}
                      className="w-full h-8 text-sm"
                    />
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => beginFolderRename(activeFolderEntry.folder.name)}
                    title={t('browser.renameFolder')}
                    className="group/title inline-flex items-center gap-1.5 min-w-0 max-w-full rounded-lg px-1.5 py-0.5 -ml-1.5 hover:bg-surface-hover transition-colors cursor-pointer"
                  >
                    <span className="text-sm font-semibold text-foreground truncate">
                      {activeFolderEntry.folder.name}
                    </span>
                    <Icon
                      icon="lucide:pencil"
                      className="size-3.5 text-foreground-muted opacity-60 group-hover/title:opacity-100 shrink-0"
                      aria-hidden="true"
                    />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <Dropdown>
                  <Dropdown.Trigger
                    aria-label={t('common.more')}
                    className="size-7 rounded-lg flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
                  >
                    <Icon icon="lucide:ellipsis" className="size-4" aria-hidden="true" />
                  </Dropdown.Trigger>
                  <Dropdown.Popover className="min-w-36 rounded-xl">
                    <Dropdown.Menu
                      onAction={(actionKey) => {
                        if (actionKey === 'rename') {
                          beginFolderRename(activeFolderEntry.folder.name);
                        } else if (actionKey === 'ungroup') {
                          onUngroupFolder(activeFolderEntry.folder.id);
                          closeFolder(true);
                        } else if (actionKey === 'delete') {
                          onDeleteFolder(activeFolderEntry.folder.id);
                          closeFolder(true);
                        }
                      }}
                    >
                      <Dropdown.Item id="rename" className="rounded-lg px-2 py-1.5 min-h-0">
                        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                          <Icon icon="lucide:pencil" className="size-3.5" aria-hidden="true" />
                          <span>{t('browser.renameFolder')}</span>
                        </div>
                      </Dropdown.Item>
                      <Dropdown.Item id="ungroup" className="rounded-lg px-2 py-1.5 min-h-0">
                        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                          <Icon
                            icon="lucide:folder-symlink"
                            className="size-3.5"
                            aria-hidden="true"
                          />
                          <span>{t('browser.ungroupFolder')}</span>
                        </div>
                      </Dropdown.Item>
                      <Dropdown.Item id="delete" className="rounded-lg px-2 py-1.5 min-h-0">
                        <div className="flex items-center gap-2 text-xs font-medium text-danger">
                          <Icon icon="lucide:trash-2" className="size-3.5" aria-hidden="true" />
                          <span>{t('browser.deleteFolder')}</span>
                        </div>
                      </Dropdown.Item>
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown>

                <button
                  type="button"
                  aria-label={t('common.close')}
                  onClick={() => closeFolder(false)}
                  className="size-7 rounded-lg flex items-center justify-center text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  <Icon icon="lucide:x" className="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 文件夹内书签网格 */}
            <div className="scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
              <div className="grid grid-cols-2 @[440px]:grid-cols-3 gap-3">
                {activeFolderEntry.children.map((child) =>
                  renderBookmarkCard(child, 'folder', activeFolderEntry.folder.id)
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 拖拽中的跟随预览卡片 */}
      {activeDrag && (
        <div
          aria-hidden="true"
          className="fixed left-0 top-0 z-50 pointer-events-none"
          style={{
            width: activeDrag.width,
            transform: `translate3d(${activeDrag.x - activeDrag.offsetX}px, ${activeDrag.y - activeDrag.offsetY}px, 0) scale(1.04)`,
          }}
        >
          <div className="flex flex-col items-center gap-2.5 pt-5 pb-3.5 px-3 rounded-2xl bg-surface/95 border border-accent/60 shadow-floating backdrop-blur-sm">
            {activeDrag.kind === 'bookmark' && activeDrag.bookmark ? (
              <SiteFavicon
                url={activeDrag.bookmark.url}
                title={activeDrag.bookmark.title}
                iconUrl={activeDrag.bookmark.iconUrl}
                size="lg"
              />
            ) : (
              <div className="size-11 rounded-2xl bg-background/80 border border-border/60 p-1.5 grid grid-cols-2 grid-rows-2 gap-1 place-items-center">
                {(activeDrag.folderChildren ?? []).slice(0, 4).map((child) => (
                  <SiteFavicon
                    key={child.id}
                    url={child.url}
                    title={child.title}
                    iconUrl={child.iconUrl}
                    size="xs"
                  />
                ))}
              </div>
            )}
            <div className="w-full text-center text-xs font-medium text-foreground truncate">
              {activeDrag.label}
            </div>
          </div>

          {dragBadgeText && (
            <div className="mt-1.5 flex justify-center">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-accent text-accent-foreground shadow-floating whitespace-nowrap">
                {dragBadgeText}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
