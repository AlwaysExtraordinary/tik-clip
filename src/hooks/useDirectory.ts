import { useCallback } from 'react';
import { useAppStore } from '@/stores/appStore';
import { getStoredDirectoryRef, setStoredDirectoryRef, clearStoredDirectory } from '@/db/settings';
import {
  promptDirectoryPicker,
  requestDirectoryPermission,
  scanVideoDirectory,
  DirectoryRef,
} from '@/services/fileSystem/index';
import { useClipsFeedStore } from '@/stores/clipsFeedStore';
import { useVideosPageStore } from '@/stores/videosPageStore';

export function useDirectory() {
  const directoryRef = useAppStore((s) => s.directoryRef);
  const directoryHandle = useAppStore((s) => s.directoryHandle);
  const directoryName = useAppStore((s) => s.directoryName);
  const isScanning = useAppStore((s) => s.isScanning);
  const scanProgress = useAppStore((s) => s.scanProgress);
  const isHandleRestoring = useAppStore((s) => s.isHandleRestoring);
  const hasDirectoryPermission = useAppStore((s) => s.hasDirectoryPermission);
  const setDirectoryRef = useAppStore((s) => s.setDirectoryRef);
  const setDirectoryHandle = useAppStore((s) => s.setDirectoryHandle);
  const setIsScanning = useAppStore((s) => s.setIsScanning);
  const setScanProgress = useAppStore((s) => s.setScanProgress);
  const setHasDirectoryPermission = useAppStore((s) => s.setHasDirectoryPermission);
  const setErrorMessage = useAppStore((s) => s.setErrorMessage);

  // 扫描目录辅助方法
  const performScan = useCallback(
    async (target: DirectoryRef | FileSystemDirectoryHandle) => {
      setIsScanning(true);
      setErrorMessage(null);
      try {
        await scanVideoDirectory(target, (progress) => {
          setScanProgress(progress);
        });
      } catch (err: unknown) {
        console.error('Scan error:', err);
        setErrorMessage(err instanceof Error ? err.message : 'Error scanning directory');
      } finally {
        setIsScanning(false);
        setScanProgress(null);
      }
    },
    [setIsScanning, setScanProgress, setErrorMessage]
  );

  // 请求选择新目录
  const selectDirectory = useCallback(async () => {
    try {
      setErrorMessage(null);
      const currentRef = directoryRef || (await getStoredDirectoryRef());
      const ref = await promptDirectoryPicker(currentRef);
      if (!ref) return false;

      await setStoredDirectoryRef(ref);

      // 切换文件夹时与目录更新、进入扫描态同步重置 clips 与播放详情保活状态，避免旧目录数据误重加载
      useClipsFeedStore.getState().resetFeed();
      useVideosPageStore.getState().setActiveVideoDetailId(null);
      setDirectoryRef(ref);
      setHasDirectoryPermission(true);
      await performScan(ref);
      return true;
    } catch (err: unknown) {
      console.error('Directory selection error:', err);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to select directory');
      return false;
    }
  }, [directoryRef, setDirectoryRef, setHasDirectoryPermission, performScan, setErrorMessage]);

  // 重新授权已保存的目录（由用户交互点击触发，唤起浏览器权限弹窗）
  const reauthorizeDirectory = useCallback(async () => {
    try {
      const storedRef = await getStoredDirectoryRef();
      if (storedRef && (storedRef.handle || storedRef.path)) {
        const hasPerm = await requestDirectoryPermission(storedRef, 'readwrite');
        if (hasPerm) {
          setDirectoryRef(storedRef);
          setHasDirectoryPermission(true);
          await performScan(storedRef);
          return true;
        }
        return false;
      }
      return await selectDirectory();
    } catch (err) {
      console.error('Re-authorization error:', err);
      return await selectDirectory();
    }
  }, [selectDirectory, setDirectoryRef, setHasDirectoryPermission, performScan]);

  const openDirectoryByPath = useCallback(
    async (path: string) => {
      try {
        setErrorMessage(null);
        const normalized = path.replace(/[\\/]+$/, '');
        const parts = normalized.split(/[\\/]/);
        const name = parts[parts.length - 1] || path;
        const ref: DirectoryRef = { name, path };

        await setStoredDirectoryRef(ref);

        useClipsFeedStore.getState().resetFeed();
        useVideosPageStore.getState().setActiveVideoDetailId(null);
        setDirectoryRef(ref);
        setHasDirectoryPermission(true);
        await performScan(ref);
        return true;
      } catch (err: unknown) {
        console.error('Open directory by path error:', err);
        setErrorMessage(err instanceof Error ? err.message : 'Failed to open directory');
        return false;
      }
    },
    [setDirectoryRef, setHasDirectoryPermission, performScan, setErrorMessage]
  );

  const disconnectDirectory = useCallback(async () => {
    useClipsFeedStore.getState().resetFeed();
    useVideosPageStore.getState().setActiveVideoDetailId(null);
    await clearStoredDirectory();
    setDirectoryRef(null);
    setHasDirectoryPermission(false);
  }, [setDirectoryRef, setHasDirectoryPermission]);

  return {
    directoryRef,
    directoryHandle,
    directoryName,
    isScanning,
    scanProgress,
    isHandleRestoring,
    hasDirectoryPermission,
    selectDirectory,
    openDirectoryByPath,
    reauthorizeDirectory,
    performScan,
    disconnectDirectory,
    setDirectoryHandle,
  };
}
