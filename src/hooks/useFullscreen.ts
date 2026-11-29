import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { isTauri } from '@/services/fileSystem/index';
import {
  exitDesktopFullscreen,
  getDesktopFullscreenTargetId,
  subscribeDesktopFullscreen,
  toggleFullscreen,
} from '@/utils/fullscreen';

// 获取当前是否处于 Tauri 桌面端视频全屏状态（供标题栏、布局等外层组件响应）
export function useDesktopFullscreen(): boolean {
  const targetId = useSyncExternalStore(
    subscribeDesktopFullscreen,
    getDesktopFullscreenTargetId,
    () => null
  );
  return isTauri() && targetId !== null;
}

interface UseElementFullscreenOptions {
  /** 是否由当前组件自主管理全屏状态（受控模式下传 false） */
  enabled?: boolean;
  /** 全屏状态变更回调 */
  onChange?: (isFullscreen: boolean) => void;
}

/**
 * 统一管理视频容器的全屏状态（Web 端走 HTML5 Fullscreen API，Tauri 桌面端走窗口状态机 + 视口铺满）
 * @param containerRef 目标容器 DOM 引用
 * @param options 可选配置项
 */
export function useElementFullscreen<T extends HTMLElement>(
  containerRef: React.RefObject<T | null>,
  options: UseElementFullscreenOptions = {}
) {
  const { enabled = true, onChange } = options;
  const targetId = useId();
  const isTauriEnv = isTauri();

  const desktopTargetId = useSyncExternalStore(
    subscribeDesktopFullscreen,
    getDesktopFullscreenTargetId,
    () => null
  );
  const [webFullscreen, setWebFullscreen] = useState(false);

  const isDesktopFullscreen = isTauriEnv && enabled && desktopTargetId === targetId;
  const isFullscreen = isTauriEnv ? isDesktopFullscreen : enabled && webFullscreen;

  // Web 端监听原生 fullscreenchange 事件
  useEffect(() => {
    if (isTauriEnv || !enabled) return;

    const handleFullscreenChange = () => {
      setWebFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [isTauriEnv, enabled]);

  // 全屏状态变更时触发外部回调（跳过首次挂载）
  const prevFullscreenRef = useRef(isFullscreen);
  useEffect(() => {
    if (prevFullscreenRef.current !== isFullscreen) {
      prevFullscreenRef.current = isFullscreen;
      onChange?.(isFullscreen);
    }
  }, [isFullscreen, onChange]);

  // 桌面端组件卸载或禁用时，若当前组件正处于全屏则自动退出还原
  useEffect(() => {
    if (!isTauriEnv || !enabled) return;
    return () => {
      if (getDesktopFullscreenTargetId() === targetId) {
        void exitDesktopFullscreen(true);
      }
    };
  }, [isTauriEnv, enabled, targetId]);

  // 切换全屏
  const toggle = useCallback(() => {
    if (!enabled) return;
    void toggleFullscreen(containerRef.current, targetId);
  }, [containerRef, enabled, targetId]);

  return {
    isFullscreen,
    isDesktopFullscreen,
    toggle,
  };
}
