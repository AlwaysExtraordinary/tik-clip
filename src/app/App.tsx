import React, { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/app/router';
import { useTheme } from '@/hooks/useTheme';
import { useRestoreDirectory } from '@/hooks/useRestoreDirectory';
import { useSettingsStore } from '@/stores/settingsStore';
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

  useEffect(() => {
    initLanguage();
    initStartupPage();
    initSidebarTabOrder();
    initHiddenSidebarTabs();
    initCoverAspectRatio();
    initCoverflowBackground();
    initBlurCovers();
  }, [
    initLanguage,
    initStartupPage,
    initSidebarTabOrder,
    initHiddenSidebarTabs,
    initCoverAspectRatio,
    initCoverflowBackground,
    initBlurCovers,
  ]);

  return <RouterProvider router={router} />;
};
