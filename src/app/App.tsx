import React, { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/app/router';
import { useResolvedTheme, useTheme } from '@/hooks/useTheme';
import { useRestoreDirectory } from '@/hooks/useRestoreDirectory';
import { useSettingsStore } from '@/stores/settingsStore';
import { useBrowserStore } from '@/stores/browserStore';
import { isTauri } from '@/services/fileSystem/index';
import { useDirectoryWatcher } from '@/hooks/useDirectoryWatcher';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { useAutoUpdateCheck } from '@/hooks/useAutoUpdateCheck';

export const App: React.FC = () => {
  useTheme();
  useRestoreDirectory();
  useDirectoryWatcher();
  useGlobalShortcuts();
  useAutoUpdateCheck();

  const initLanguage = useSettingsStore((state) => state.initLanguage);
  const initStartupPage = useSettingsStore((state) => state.initStartupPage);
  const initSidebarTabOrder = useSettingsStore((state) => state.initSidebarTabOrder);
  const initHiddenSidebarTabs = useSettingsStore((state) => state.initHiddenSidebarTabs);
  const initCoverAspectRatio = useSettingsStore((state) => state.initCoverAspectRatio);
  const initCoverflowBackground = useSettingsStore((state) => state.initCoverflowBackground);
  const initBlurCovers = useSettingsStore((state) => state.initBlurCovers);
  const initBrowser = useBrowserStore((state) => state.initBrowser);
  const browserColorScheme = useBrowserStore((state) => state.settings.colorScheme);
  const browserInitialized = useBrowserStore((state) => state.initialized);
  const syncColorScheme = useBrowserStore((state) => state.syncColorScheme);
  const { isDark: isDarkTheme, palette: activeThemePalette } = useResolvedTheme();

  useEffect(() => {
    if (!isTauri() || !browserInitialized) return;
    syncColorScheme(isDarkTheme, activeThemePalette.colors.background);
  }, [
    browserInitialized,
    browserColorScheme,
    isDarkTheme,
    activeThemePalette.colors.background,
    syncColorScheme,
  ]);

  useEffect(() => {
    initLanguage();
    initStartupPage();
    initSidebarTabOrder();
    initHiddenSidebarTabs();
    initCoverAspectRatio();
    initCoverflowBackground();
    initBlurCovers();
    if (isTauri()) {
      initBrowser();
    }
  }, [
    initLanguage,
    initStartupPage,
    initSidebarTabOrder,
    initHiddenSidebarTabs,
    initCoverAspectRatio,
    initCoverflowBackground,
    initBlurCovers,
    initBrowser,
  ]);

  return <RouterProvider router={router} />;
};
