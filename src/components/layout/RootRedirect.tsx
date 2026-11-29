import React from 'react';
import { Navigate } from 'react-router-dom';
import { useSettingsStore } from '@/stores/settingsStore';
import { resolveValidStartupPage } from '@/utils/constants';

// 根路径重定向组件：根据用户配置的启动页面与可见标签动态跳转
export const RootRedirect: React.FC = () => {
  const startupPage = useSettingsStore((state) => state.startupPage);
  const sidebarTabOrder = useSettingsStore((state) => state.sidebarTabOrder);
  const hiddenSidebarTabs = useSettingsStore((state) => state.hiddenSidebarTabs);
  const target = resolveValidStartupPage(
    startupPage || '/clips',
    sidebarTabOrder,
    hiddenSidebarTabs
  );

  return <Navigate to={target} replace />;
};
