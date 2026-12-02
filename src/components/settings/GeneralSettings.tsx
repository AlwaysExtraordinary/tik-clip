/**
 * @file GeneralSettings.tsx
 * @description 通用设置模块：视频目录与授权、扫描、启动页面、语言、主题模式、侧边栏导航管理
 */

import React from 'react';
import { Icon } from '@iconify/react';
import { Button, Select, ListBox, Surface, Tabs } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { useDirectory } from '@/hooks/useDirectory';
import { ThemeMode, SupportedLanguage, StartupPage } from '@/types/settings';
import { getVisibleSidebarTabs, SIDEBAR_TAB_MAP } from '@/utils/constants';
import { SidebarTabsSetting } from './SidebarTabsSetting';
import { ThemePaletteSetting } from './ThemePaletteSetting';

interface SelectOption<T extends string> {
  id: T;
  label: string;
  icon?: string;
}

interface SettingSelectRowProps<T extends string> {
  label: string;
  value: T;
  options: SelectOption<T>[];
  triggerIcon?: string;
  onChange: (value: T) => void;
}

/**
 * 渲染通用设置下拉选择行
 * @param props 下拉行配置（标题、当前值、选项列表、可选前置图标与变更回调）
 */
function SettingSelectRow<T extends string>({
  label,
  value,
  options,
  triggerIcon,
  onChange,
}: SettingSelectRowProps<T>) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <label className="text-sm font-medium text-foreground shrink-0">{label}</label>
      <Select
        value={value}
        onChange={(key) => {
          if (key) onChange(key as T);
        }}
        aria-label={label}
        className="w-38 sm:w-40"
      >
        <Select.Trigger className="text-sm rounded-full">
          <div className="flex items-center gap-1.5 min-w-0">
            {triggerIcon && (
              <Icon icon={triggerIcon} className="size-4 text-foreground-muted shrink-0" />
            )}
            <Select.Value className="text-sm truncate" />
          </div>
          <Select.Indicator className="text-foreground-muted" />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {options.map((option) => (
              <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                {option.icon ? (
                  <div className="flex items-center gap-2">
                    <Icon icon={option.icon} className="size-4 text-foreground-muted shrink-0" />
                    <span>{option.label}</span>
                  </div>
                ) : (
                  <span>{option.label}</span>
                )}
                <ListBox.ItemIndicator className="text-accent" />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    </div>
  );
}

export const GeneralSettings: React.FC = () => {
  const { t } = useTranslation();
  const {
    theme,
    setTheme,
    language,
    setLanguage,
    startupPage,
    setStartupPage,
    sidebarTabOrder,
    hiddenSidebarTabs,
  } = useSettingsStore();

  const {
    directoryName,
    selectDirectory,
    reauthorizeDirectory,
    performScan,
    directoryRef,
    directoryHandle,
    isScanning,
    hasDirectoryPermission,
  } = useDirectory();

  const activeDirectory = React.useMemo(
    () =>
      directoryRef ||
      (directoryHandle ? { name: directoryHandle.name, handle: directoryHandle } : null),
    [directoryRef, directoryHandle]
  );

  const themes: { id: ThemeMode; label: string; icon: string }[] = [
    { id: 'light', label: t('settings.themeLight'), icon: 'lucide:sun' },
    { id: 'dark', label: t('settings.themeDark'), icon: 'lucide:moon' },
    { id: 'system', label: t('settings.themeSystem'), icon: 'lucide:laptop' },
  ];

  const languages: { id: SupportedLanguage; label: string }[] = [
    { id: 'zh', label: '简体中文' },
    { id: 'en', label: 'English' },
    { id: 'ja', label: '日本語' },
  ];

  const visibleSidebarTabs = React.useMemo(
    () => getVisibleSidebarTabs(sidebarTabOrder, hiddenSidebarTabs),
    [sidebarTabOrder, hiddenSidebarTabs]
  );

  const startupPages: { id: StartupPage; label: string; icon: string }[] = visibleSidebarTabs.map(
    (tabId) => {
      const tab = SIDEBAR_TAB_MAP[tabId];
      return { id: tab.id, label: t(tab.labelKey), icon: tab.icon };
    }
  );

  // 处理文件夹重新扫描
  const handleRescan = () => {
    if (isScanning || !activeDirectory) return;
    if (!hasDirectoryPermission) {
      reauthorizeDirectory();
    } else {
      performScan(activeDirectory);
    }
  };

  return (
    <div className="space-y-4">
      {/* 视频目录与扫描卡片 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3">
          <label className="text-sm font-medium text-foreground shrink-0">
            {t('settings.videoDirectory')}
          </label>
          <div className="flex items-center gap-2 min-w-0 max-w-full">
            <div
              className="flex items-center gap-1.5 min-w-0 px-3 py-1.5 bg-(--field-background) border border-border rounded-full cursor-pointer"
              onClick={hasDirectoryPermission ? selectDirectory : reauthorizeDirectory}
            >
              <Icon icon="lucide:folder" className="size-4 text-foreground-muted shrink-0" />
              <span className="text-sm truncate text-foreground">
                {directoryName || t('settings.noDirectorySelected')}
              </span>
            </div>
            {!hasDirectoryPermission && directoryName ? (
              <Button size="sm" variant="primary" onPress={reauthorizeDirectory}>
                {t('emptyState.authorizeFolder')}
              </Button>
            ) : (
              <Button size="sm" variant="secondary" onPress={selectDirectory}>
                {t('settings.change')}
              </Button>
            )}
          </div>
        </div>

        {activeDirectory && (
          <div className="flex items-center justify-end px-4 py-2">
            <button
              type="button"
              disabled={isScanning}
              onClick={handleRescan}
              className="text-xs flex gap-1.5 items-center py-1 px-2.5 text-foreground-muted hover:text-foreground hover:bg-surface-hover rounded-full cursor-pointer transition-colors disabled:opacity-60"
            >
              <Icon
                icon="lucide:refresh-cw"
                className={`size-3.5 ${isScanning ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isScanning ? t('settings.scanning') : t('settings.rescanFolder')}</span>
            </button>
          </div>
        )}
      </Surface>

      {/* 启动页与语言卡片 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <SettingSelectRow
          label={t('settings.startupPage')}
          value={startupPage}
          options={startupPages}
          onChange={setStartupPage}
        />

        <SettingSelectRow
          label={t('settings.language')}
          value={language}
          options={languages}
          triggerIcon="lucide:languages"
          onChange={setLanguage}
        />
      </Surface>

      {/* 外观模式与浅色/深色主题色卡片 */}
      <Surface
        variant="secondary"
        className="rounded-2xl border border-border/70 divide-y divide-border/50"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <label className="text-sm font-medium text-foreground shrink-0">
            {t('settings.theme')}
          </label>
          <Tabs
            selectedKey={theme}
            onSelectionChange={(key) => setTheme(key as ThemeMode)}
            aria-label={t('settings.theme')}
          >
            <Tabs.ListContainer className="min-w-0">
              <Tabs.List>
                {themes.map((tItem) => (
                  <Tabs.Tab
                    key={tItem.id}
                    id={tItem.id}
                    className="px-2.5 sm:px-3 gap-1.5 cursor-pointer"
                  >
                    <Icon icon={tItem.icon} className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="text-xs whitespace-nowrap">{tItem.label}</span>
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        <ThemePaletteSetting />
      </Surface>

      {/* 侧边栏导航排序与显示控制 */}
      <SidebarTabsSetting />
    </div>
  );
};
