import { useEffect } from 'react';
import { isTauri } from '@/services/fileSystem/index';

/**
 * 桌面端全局物理多媒体按键支持（MediaPlayPause, MediaTrackNext, MediaTrackPrevious）
 * 通过派发全局多媒体事件交由当前活跃的 VideoPlayer / ClipFeedContainer 处理，确保与流容器及片段边界保持同步
 */
export function useGlobalShortcuts() {
  useEffect(() => {
    if (!isTauri()) {
      return;
    }

    let isRegistered = false;

    async function registerMediaKeys() {
      try {
        const { register, unregisterAll } = await import('@tauri-apps/plugin-global-shortcut');

        // 先清理旧注册
        await unregisterAll().catch(() => {});

        // 下一个片段
        await register('MediaTrackNext', (event) => {
          if (event.state === 'Pressed') {
            window.dispatchEvent(new CustomEvent('tik-clip:media-next'));
          }
        }).catch(() => {});

        // 上一个片段
        await register('MediaTrackPrevious', (event) => {
          if (event.state === 'Pressed') {
            window.dispatchEvent(new CustomEvent('tik-clip:media-previous'));
          }
        }).catch(() => {});

        // 播放/暂停
        await register('MediaPlayPause', (event) => {
          if (event.state === 'Pressed') {
            window.dispatchEvent(new CustomEvent('tik-clip:media-play-pause'));
          }
        }).catch(() => {});

        isRegistered = true;
      } catch (err) {
        console.warn('[Shortcuts] Failed to register global media shortcuts:', err);
      }
    }

    registerMediaKeys();

    return () => {
      if (isTauri() && isRegistered) {
        import('@tauri-apps/plugin-global-shortcut')
          .then(({ unregisterAll }) => unregisterAll())
          .catch(() => {});
      }
    };
  }, []);
}
