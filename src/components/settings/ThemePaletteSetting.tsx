/**
 * @file ThemePaletteSetting.tsx
 * @description 通用设置主题色板选择器：分别以下拉控件配置浅色与深色两套独立主题色，支持双拼色板预览与无障碍键盘交互
 */

import React, { useId } from 'react';
import { Icon } from '@iconify/react';
import { Chip, ListBox, Select, Switch } from '@heroui/react';
import { useTranslation } from 'react-i18next';
import themeSwatchSvg from '@/assets/svg/icons/theme-swatch.svg?raw';
import { InlineSvg } from '@/components/general/InlineSvg';
import { useSettingsStore } from '@/stores/settingsStore';
import { useIsDarkTheme } from '@/hooks/useTheme';
import { DARK_THEME_PALETTES, LIGHT_THEME_PALETTES, ThemePaletteDefinition } from '@/utils/themes';

interface PaletteSelectRowProps<T extends string> {
  title: string;
  icon: string;
  isActiveMode: boolean;
  palettes: readonly ThemePaletteDefinition<T>[];
  selectedId: T;
  onSelect: (id: T) => void;
}

/**
 * 渲染单个明暗模式下的主题色下拉选择行
 * @param props 行标题、图标、当前模式是否生效、色板列表、当前选中值与变更回调
 */
function PaletteSelectRow<T extends string>({
  title,
  icon,
  isActiveMode,
  palettes,
  selectedId,
  onSelect,
}: PaletteSelectRowProps<T>) {
  const { t } = useTranslation();
  const labelId = useId();

  return (
    <div className="flex items-center justify-between gap-3 sm:gap-4 px-4 py-3">
      <div className="flex items-center gap-2 min-w-0">
        <Icon icon={icon} className="size-4 text-foreground-muted shrink-0" aria-hidden="true" />
        <span id={labelId} className="text-sm font-medium text-foreground truncate">
          {title}
        </span>
        {isActiveMode && (
          <Chip size="sm" color="accent" variant="soft" className="h-5 px-2 text-[11px] shrink-0">
            {t('settings.themeActiveBadge')}
          </Chip>
        )}
      </div>

      <Select
        value={selectedId}
        onChange={(key) => {
          if (key) onSelect(key as T);
        }}
        aria-labelledby={labelId}
        className="w-38 sm:w-40 shrink-0"
      >
        <Select.Trigger className="text-sm rounded-full">
          <Select.Value className="text-sm min-w-0 truncate" />
          <Select.Indicator className="text-foreground-muted" />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {palettes.map((palette) => {
              const label = t(palette.labelKey);

              return (
                <ListBox.Item key={palette.id} id={palette.id} textValue={label}>
                  <div className="flex items-center gap-2 min-w-0">
                    {/* 矢量圆形双拼色板预览：两个半圆分别呈现主题底色与强调色 */}
                    <InlineSvg
                      svg={themeSwatchSvg}
                      aria-hidden="true"
                      style={
                        {
                          '--swatch-bg': palette.colors.background,
                          '--swatch-accent': palette.colors.accent,
                        } as React.CSSProperties
                      }
                      className="size-4.5 shrink-0 rounded-full shadow-subtle [forced-color-adjust:none]"
                    />
                    <span className="truncate">{label}</span>
                  </div>
                  <ListBox.ItemIndicator className="text-accent" />
                </ListBox.Item>
              );
            })}
          </ListBox>
        </Select.Popover>
      </Select>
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
  const logoFollowTheme = useSettingsStore((state) => state.logoFollowTheme);
  const setLightTheme = useSettingsStore((state) => state.setLightTheme);
  const setDarkTheme = useSettingsStore((state) => state.setDarkTheme);
  const setLogoFollowTheme = useSettingsStore((state) => state.setLogoFollowTheme);

  return (
    <>
      <PaletteSelectRow
        title={t('settings.lightThemePalette')}
        icon="lucide:sun"
        isActiveMode={!isDark}
        palettes={LIGHT_THEME_PALETTES}
        selectedId={lightTheme}
        onSelect={setLightTheme}
      />
      <PaletteSelectRow
        title={t('settings.darkThemePalette')}
        icon="lucide:moon"
        isActiveMode={isDark}
        palettes={DARK_THEME_PALETTES}
        selectedId={darkTheme}
        onSelect={setDarkTheme}
      />
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <label className="text-sm font-medium text-foreground">
          {t('settings.logoFollowTheme')}
        </label>
        <Switch
          isSelected={logoFollowTheme}
          onChange={setLogoFollowTheme}
          aria-label={t('settings.logoFollowTheme')}
          size="md"
        >
          <Switch.Content>
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch.Content>
        </Switch>
      </div>
    </>
  );
};
