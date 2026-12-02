/**
 * @file ThemePaletteSetting.tsx
 * @description 通用设置主题色板选择器：分别配置浅色与深色两套独立主题色，支持实时预览与无障碍键盘交互
 */

import React from 'react';
import { Icon } from '@iconify/react';
import { Chip } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@/stores/settingsStore';
import { useIsDarkTheme } from '@/hooks/useTheme';
import {
  DARK_THEME_PALETTES,
  LIGHT_THEME_PALETTES,
  ThemePaletteDefinition,
} from '@/utils/themes';
import { cn } from '@/utils/cn';

interface PaletteSectionProps<T extends string> {
  title: string;
  icon: string;
  isActiveMode: boolean;
  palettes: readonly ThemePaletteDefinition<T>[];
  selectedId: T;
  onSelect: (id: T) => void;
}

/**
 * 渲染单个明暗模式下的主题色卡网格区块
 * @param props 分组标题、图标、当前模式是否生效、色板列表与选中回调
 */
function PaletteSection<T extends string>({
  title,
  icon,
  isActiveMode,
  palettes,
  selectedId,
  onSelect,
}: PaletteSectionProps<T>) {
  const { t } = useTranslation();

  return (
    <div className="px-4 py-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon icon={icon} className="size-3.5 text-foreground-muted shrink-0" aria-hidden="true" />
          <span className="text-xs font-medium text-foreground-muted truncate">{title}</span>
        </div>
        {isActiveMode && (
          <Chip size="sm" color="accent" variant="soft" className="h-5 px-2 text-[11px] shrink-0">
            {t('settings.themeActiveBadge')}
          </Chip>
        )}
      </div>

      <div
        role="radiogroup"
        aria-label={title}
        className="grid grid-cols-2 sm:grid-cols-3 gap-2"
      >
        {palettes.map((palette) => {
          const isSelected = palette.id === selectedId;
          const label = t(palette.labelKey);

          return (
            <button
              key={palette.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onSelect(palette.id)}
              className={cn(
                'group relative flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors duration-150 cursor-pointer',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                isSelected
                  ? isActiveMode
                    ? 'border-accent bg-accent/10 text-foreground'
                    : 'border-foreground-muted/45 bg-surface-hover/85 text-foreground'
                  : 'border-border/70 bg-(--field-background)/75 text-foreground hover:bg-surface-hover/80 hover:border-border-strong'
              )}
            >
              {/* 矢量圆形双拼色板预览：两个半圆分别呈现主题底色与强调色，避免 CSS border 渐变平铺漏边 */}
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-6 shrink-0 rounded-full shadow-subtle [forced-color-adjust:none]"
              >
                <circle cx="12" cy="12" r="11" fill={palette.colors.background} />
                <path
                  d="M 19.778 4.222 A 11 11 0 0 1 4.222 19.778 Z"
                  fill={palette.colors.accent}
                />
                <circle
                  cx="12"
                  cy="12"
                  r="11"
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.16"
                  strokeWidth="1"
                />
              </svg>

              <span className="min-w-0 flex-1 truncate text-xs font-medium">{label}</span>

              {isSelected && (
                <Icon
                  icon="lucide:check"
                  className={cn(
                    'size-3.5 shrink-0',
                    isActiveMode ? 'text-accent' : 'text-foreground-muted'
                  )}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 浅色与深色双轨主题色板配置区域
 */
export const ThemePaletteSetting: React.FC = () => {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const lightTheme = useSettingsStore((state) => state.lightTheme);
  const darkTheme = useSettingsStore((state) => state.darkTheme);
  const setLightTheme = useSettingsStore((state) => state.setLightTheme);
  const setDarkTheme = useSettingsStore((state) => state.setDarkTheme);

  return (
    <>
      <PaletteSection
        title={t('settings.lightThemePalette')}
        icon="lucide:sun"
        isActiveMode={!isDark}
        palettes={LIGHT_THEME_PALETTES}
        selectedId={lightTheme}
        onSelect={setLightTheme}
      />
      <PaletteSection
        title={t('settings.darkThemePalette')}
        icon="lucide:moon"
        isActiveMode={isDark}
        palettes={DARK_THEME_PALETTES}
        selectedId={darkTheme}
        onSelect={setDarkTheme}
      />
    </>
  );
};
