import { useEffect } from 'react';
import {
  isTauri,
  scanVideoDirectory,
  scanVideoFolders,
  isFolderRecentlySelfWritten,
} from '@/services/fileSystem/index';
import { useAppStore } from '@/stores/appStore';
import { useDirectory } from '@/hooks/useDirectory';

interface FsChangedPayload {
  folders?: string[];
  fullRescan?: boolean;
}

/**
 * 桌面端原生文件系统变动监听与文件夹拖拽导入 Hook
 * 1. 当视频库外部发生文件增删改时，过滤应用自身写入并按受影响子目录串行增量同步；
 * 2. 支持将系统文件夹直接拖入应用窗口无缝切换视频库。
 */
export function useDirectoryWatcher() {
  const directoryRef = useAppStore((s) => s.directoryRef);
  const directoryPath = directoryRef?.path;
  const { openDirectoryByPath } = useDirectory();

  // 1. 监听当前选定目录的文件变动
  useEffect(() => {
    if (!isTauri() || !directoryPath) {
      return;
    }

    let unlistenFn: (() => void) | null = null;
    let isMounted = true;
    let isProcessing = false;
    let pendingFullRescan = false;
    const pendingFolders = new Set<string>();

    // 串行消费积压的目录变动队列，杜绝并发重复扫描
    const flushPendingChanges = async () => {
      if (isProcessing || !isMounted) return;
      isProcessing = true;

      try {
        while (isMounted && (pendingFullRescan || pendingFolders.size > 0)) {
          // 若当前正在执行手动全量扫描，暂缓至结束后再处理
          if (useAppStore.getState().isScanning) {
            break;
          }

          const currentDir = useAppStore.getState().directoryRef;
          if (!currentDir) {
            pendingFullRescan = false;
            pendingFolders.clear();
            break;
          }

          const doFull = pendingFullRescan;
          const foldersBatch = Array.from(pendingFolders);
          pendingFullRescan = false;
          pendingFolders.clear();

          if (doFull) {
            console.info('[Watcher] Root change detected, performing incremental full rescan...');
            await scanVideoDirectory(currentDir);
          } else if (foldersBatch.length > 0) {
            console.info('[Watcher] Subfolder changes detected, syncing:', foldersBatch);
            await scanVideoFolders(currentDir, foldersBatch);
          }
        }
      } catch (err) {
        console.warn('[Watcher] Background rescan failed:', err);
      } finally {
        isProcessing = false;
      }
    };

    async function initWatcher() {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const { listen } = await import('@tauri-apps/api/event');

        // 启动 Rust 目录监听
        await invoke('start_watching_directory', { path: directoryPath });

        if (!isMounted) return;

        // 监听 Rust 发送的文件变动事件
        unlistenFn = await listen<FsChangedPayload | null>('app://fs-changed', async (event) => {
          const payload = event.payload;
          if (!payload || payload.fullRescan) {
            pendingFullRescan = true;
            pendingFolders.clear();
          } else if (Array.isArray(payload.folders)) {
            for (const folder of payload.folders) {
              // 过滤应用自身刚写入 data.json 触发的回环事件
              if (!isFolderRecentlySelfWritten(folder)) {
                pendingFolders.add(folder);
              }
            }
          }

          if (pendingFullRescan || pendingFolders.size > 0) {
            await flushPendingChanges();
          }
        });
      } catch (err) {
        console.warn('[Watcher] Failed to start native directory watcher:', err);
      }
    }

    initWatcher();

    return () => {
      isMounted = false;
      pendingFullRescan = false;
      pendingFolders.clear();
      if (unlistenFn) {
        unlistenFn();
      }
      if (isTauri()) {
        import('@tauri-apps/api/core')
          .then(({ invoke }) => invoke('stop_watching_directory'))
          .catch(() => {});
      }
    };
  }, [directoryPath]);

  // 2. 监听系统文件/文件夹拖拽入窗口事件
  useEffect(() => {
    if (!isTauri()) return;

    let unlistenDragDrop: (() => void) | null = null;

    async function initDragDrop() {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        unlistenDragDrop = await listen<any>('tauri://drag-drop', async (event) => {
          const paths: string[] = event.payload?.paths || [];
          if (paths.length > 0 && paths[0]) {
            console.info('[DragDrop] Dropped path detected:', paths[0]);
            await openDirectoryByPath(paths[0]);
          }
        });
      } catch (err) {
        console.warn('[DragDrop] Failed to listen to drag-drop event:', err);
      }
    }

    initDragDrop();

    return () => {
      if (unlistenDragDrop) {
        unlistenDragDrop();
      }
    };
  }, [openDirectoryByPath]);
}
