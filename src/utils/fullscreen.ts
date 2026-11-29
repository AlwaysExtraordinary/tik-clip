import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '@/services/fileSystem/index';

// 当前 Tauri 桌面端处于视频全屏的目标容器标识（null 表示未处于桌面视频全屏）
let desktopFullscreenTargetId: string | null = null;
// 全屏切换状态锁，防止快速连击触发竞态
let isTogglingFullscreen = false;
// 状态订阅监听器集合
const listeners = new Set<() => void>();
// 桌面全屏期间挂载的全局清理回调（Esc 监听与原生窗口尺寸/全屏同步监听）
let cleanupDesktopListeners: (() => void) | null = null;

// 通知所有订阅者全屏状态已更新
function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

// 卸载桌面端视频全屏期间的键盘与原生窗口状态监听
function detachDesktopFullscreenListeners(): void {
  if (cleanupDesktopListeners) {
    cleanupDesktopListeners();
    cleanupDesktopListeners = null;
  }
}

// 挂载桌面端视频全屏期间的 Esc 退出监听与系统外部退出全屏同步监听
function attachDesktopFullscreenListeners(): void {
  detachDesktopFullscreenListeners();

  let active = true;

  // Esc 键退出视频全屏（若当前存在顶层弹窗则交由弹窗优先处理）
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !desktopFullscreenTargetId) return;
    if (document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    void exitDesktopFullscreen();
  };
  window.addEventListener('keydown', handleKeyDown, true);

  // 监听原生窗口尺寸变动：当用户通过 macOS 红绿灯/快捷键等系统行为退出原生全屏时，同步退出视频铺满状态
  const appWindow = getCurrentWindow();
  const unlistenResizePromise = appWindow.onResized(async () => {
    if (!active || isTogglingFullscreen || !desktopFullscreenTargetId) return;
    try {
      const isNativeFullscreen = await appWindow.isFullscreen();
      if (active && !isTogglingFullscreen && desktopFullscreenTargetId && !isNativeFullscreen) {
        void exitDesktopFullscreen();
      }
    } catch {
      // 忽略窗口状态查询异常
    }
  });

  cleanupDesktopListeners = () => {
    active = false;
    window.removeEventListener('keydown', handleKeyDown, true);
    void unlistenResizePromise.then((unlisten) => unlisten()).catch(() => {});
  };
}

/**
 * 订阅桌面端视频全屏目标变更
 * @param listener 变更回调
 * @returns 取消订阅函数
 */
export function subscribeDesktopFullscreen(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// 获取当前桌面端视频全屏目标标识
export function getDesktopFullscreenTargetId(): string | null {
  return desktopFullscreenTargetId;
}

/**
 * 进入 Tauri 桌面端视频全屏（Rust 窗口状态机 + 前端视口铺满）
 * @param targetId 目标容器唯一标识
 */
async function enterDesktopFullscreen(targetId: string): Promise<void> {
  if (isTogglingFullscreen) return;
  isTogglingFullscreen = true;

  try {
    await invoke('set_app_fullscreen', { fullscreen: true });
    desktopFullscreenTargetId = targetId;
    attachDesktopFullscreenListeners();
    notifyListeners();
  } catch (err) {
    console.error('Failed to enter Tauri desktop fullscreen:', err);
  } finally {
    isTogglingFullscreen = false;
  }
}

/**
 * 退出 Tauri 桌面端视频全屏并按原状态恢复窗口
 * @param force 是否强制退出（用于组件卸载清理，忽略切换锁）
 */
export async function exitDesktopFullscreen(force = false): Promise<void> {
  if (!desktopFullscreenTargetId) return;
  if (!force && isTogglingFullscreen) return;

  isTogglingFullscreen = true;
  detachDesktopFullscreenListeners();
  desktopFullscreenTargetId = null;
  notifyListeners();

  try {
    await invoke('set_app_fullscreen', { fullscreen: false });
  } catch (err) {
    console.error('Failed to exit Tauri desktop fullscreen:', err);
  } finally {
    isTogglingFullscreen = false;
  }
}

/**
 * 切换指定容器元素的全屏状态
 * - Web 端：使用标准 HTML5 Fullscreen API
 * - Tauri 桌面端：不再调用易冲突的 WebView HTML5 requestFullscreen，统一使用
 *   Rust 原生窗口状态机（兼容 Windows 最大化任务栏防黑边与 macOS 红绿灯原生全屏）+ 前端视口铺满。
 *
 * @param container 目标 DOM 容器元素（Web 端必填）
 * @param targetId 目标容器唯一标识（Tauri 桌面端用于标识当前铺满的容器）
 */
export async function toggleFullscreen(
  container: HTMLElement | null,
  targetId = 'default'
): Promise<void> {
  if (isTauri()) {
    if (desktopFullscreenTargetId) {
      await exitDesktopFullscreen();
    } else {
      await enterDesktopFullscreen(targetId);
    }
    return;
  }

  if (!container || isTogglingFullscreen) return;
  isTogglingFullscreen = true;

  try {
    if (!document.fullscreenElement) {
      await container.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch (err) {
    console.error('Failed to toggle Web fullscreen:', err);
  } finally {
    setTimeout(() => {
      isTogglingFullscreen = false;
    }, 200);
  }
}
