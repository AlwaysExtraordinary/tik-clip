import { useEffect } from 'react';
import { isTauri } from '@/services/fileSystem';
import { useUpdaterStore } from '@/stores/updaterStore';

const INITIAL_CHECK_DELAY_MS = 3000;
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

// 应用启动后延迟静默检查更新，并在桌面端保持周期性后台检查
export function useAutoUpdateCheck(): void {
  const initVersion = useUpdaterStore((state) => state.initVersion);
  const checkForUpdates = useUpdaterStore((state) => state.checkForUpdates);

  useEffect(() => {
    initVersion();

    if (!isTauri()) return;

    const startupTimer = window.setTimeout(() => {
      checkForUpdates({ silent: true });
    }, INITIAL_CHECK_DELAY_MS);

    const intervalTimer = window.setInterval(() => {
      checkForUpdates({ silent: true });
    }, PERIODIC_CHECK_INTERVAL_MS);

    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(intervalTimer);
    };
  }, [initVersion, checkForUpdates]);
}
