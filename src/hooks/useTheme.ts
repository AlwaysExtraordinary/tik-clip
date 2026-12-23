import { useEffect, useMemo, useState } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { isTauri } from '@/services/fileSystem/index';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ThemeMode } from '@/types/settings';
import { getActiveThemePalette, ThemePaletteDefinition } from '@/utils/themes';

// 计算当前主题设置对应的实际深色状态
function resolveIsDarkTheme(theme: ThemeMode): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * 响应式获取当前生效的深浅色状态（自动监听用户主题切换与系统配色变更）
 */
export function useIsDarkTheme(): boolean {
  const theme = useSettingsStore((state) => state.theme);
  const [isDark, setIsDark] = useState<boolean>(() => resolveIsDarkTheme(theme));

  useEffect(() => {
    setIsDark(resolveIsDarkTheme(theme));
    if (theme !== 'system' || typeof window === 'undefined') return;

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setIsDark(e.matches);
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [theme]);

  return isDark;
}

export interface ResolvedThemeInfo {
  isDark: boolean;
  mode: 'light' | 'dark';
  palette: ThemePaletteDefinition;
}

/**
 * 响应式获取当前生效的明暗模式与完整主题色板配置
 */
export function useResolvedTheme(): ResolvedThemeInfo {
  const isDark = useIsDarkTheme();
  const lightTheme = useSettingsStore((state) => state.lightTheme);
  const darkTheme = useSettingsStore((state) => state.darkTheme);

  return useMemo(() => {
    const palette = getActiveThemePalette(isDark, lightTheme, darkTheme);
    return {
      isDark,
      mode: isDark ? 'dark' : 'light',
      palette,
    };
  }, [isDark, lightTheme, darkTheme]);
}

/**
 * 主题管理 Hook，负责切换浅色/深色主题色、更新根节点语义属性并同步原生窗口底色
 */
export function useTheme() {
  const theme = useSettingsStore((state) => state.theme);
  const lightTheme = useSettingsStore((state) => state.lightTheme);
  const darkTheme = useSettingsStore((state) => state.darkTheme);
  const logoFollowTheme = useSettingsStore((state) => state.logoFollowTheme);
  const initTheme = useSettingsStore((state) => state.initTheme);

  useEffect(() => {
    initTheme();
  }, [initTheme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.logoFollowTheme = String(logoFollowTheme);
  }, [logoFollowTheme]);

  useEffect(() => {
    const root = document.documentElement;

    /**
     * 应用主题类、色板数据属性到 DOM 并同步桌面窗口底色
     * @param isDark 当前是否处于深色模式
     */
    const applyTheme = (isDark: boolean) => {
      root.dataset.lightTheme = lightTheme;
      root.dataset.darkTheme = darkTheme;
      root.classList.toggle('dark', isDark);
      root.style.colorScheme = isDark ? 'dark' : 'light';

      const activePalette = getActiveThemePalette(isDark, lightTheme, darkTheme);

      // 同步桌面端原生窗口底色
      if (isTauri()) {
        try {
          getCurrentWindow().setBackgroundColor(activePalette.colors.background);
        } catch (err) {
          console.warn('Failed to set native window background color:', err);
        }
      }
    };

    if (theme === 'dark') {
      applyTheme(true);
      return;
    }

    if (theme === 'light') {
      applyTheme(false);
      return;
    }

    // 跟随系统模式
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    applyTheme(mediaQuery.matches);

    const handleChange = (e: MediaQueryListEvent) => {
      applyTheme(e.matches);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [theme, lightTheme, darkTheme]);
}
