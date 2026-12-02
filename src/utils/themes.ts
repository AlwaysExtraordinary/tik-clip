/**
 * @file themes.ts
 * @description 应用浅色与深色多主题色板定义、校验归一化与查找工具
 */

import { DarkThemeId, LightThemeId } from '@/types/settings';

export interface ThemePaletteColors {
  background: string;
  surface: string;
  surfaceSecondary: string;
  surfaceTertiary: string;
  surfaceHover: string;
  surfaceActive: string;
  overlay: string;
  fieldBackground: string;
  segment: string;
  foreground: string;
  foregroundMuted: string;
  border: string;
  borderStrong: string;
  separator: string;
  accent: string;
  accentHover: string;
  accentForeground: string;
  plasticEdge: string;
}

export interface ThemePaletteDefinition<T extends string = string> {
  id: T;
  mode: 'light' | 'dark';
  labelKey: string;
  colors: ThemePaletteColors;
}

export const DEFAULT_LIGHT_THEME: LightThemeId = 'slate-mist';
export const DEFAULT_DARK_THEME: DarkThemeId = 'charcoal';

/** 浅色主题色板集合（6 套） */
export const LIGHT_THEME_PALETTES: readonly ThemePaletteDefinition<LightThemeId>[] = [
  // 晴蓝（默认浅色主题）
  {
    id: 'slate-mist',
    mode: 'light',
    labelKey: 'settings.themes.light.slateMist',
    colors: {
      background: '#f3f4f6',
      surface: '#e4e5e7',
      surfaceSecondary: '#f0f1f3',
      surfaceTertiary: '#dfe1e5',
      surfaceHover: '#dadce0',
      surfaceActive: '#c8ccd3',
      overlay: '#ffffff',
      fieldBackground: '#ffffff',
      segment: '#ffffff',
      foreground: '#111827',
      foregroundMuted: '#6b7280',
      border: '#c5c9d2',
      borderStrong: '#b6bbc6',
      separator: '#d6d9e0',
      accent: '#2563eb',
      accentHover: '#1d4ed8',
      accentForeground: '#ffffff',
      plasticEdge: '#e2e8f0',
    },
  },
  {
    id: 'warm-paper',
    mode: 'light',
    labelKey: 'settings.themes.light.warmPaper',
    colors: {
      background: '#f6f3ee',
      surface: '#ebe5dc',
      surfaceSecondary: '#f4efe8',
      surfaceTertiary: '#e3dbcf',
      surfaceHover: '#e0d7ca',
      surfaceActive: '#d2c7b6',
      overlay: '#fdfbf8',
      fieldBackground: '#fdfbf8',
      segment: '#fdfbf8',
      foreground: '#2a241e',
      foregroundMuted: '#75685b',
      border: '#d6ccbe',
      borderStrong: '#c4b7a5',
      separator: '#e2d9cc',
      accent: '#c25e28',
      accentHover: '#a84e1e',
      accentForeground: '#ffffff',
      plasticEdge: '#e8e0d4',
    },
  },
  {
    id: 'celadon-mist',
    mode: 'light',
    labelKey: 'settings.themes.light.celadonMist',
    colors: {
      background: '#f1f5f2',
      surface: '#e2eae4',
      surfaceSecondary: '#eef3ef',
      surfaceTertiary: '#d7e2da',
      surfaceHover: '#d4e0d7',
      surfaceActive: '#c3d3c8',
      overlay: '#fafcfa',
      fieldBackground: '#fafcfa',
      segment: '#fafcfa',
      foreground: '#15241b',
      foregroundMuted: '#5c7164',
      border: '#c5d4c9',
      borderStrong: '#b0c4b6',
      separator: '#d6e2d9',
      accent: '#1f7a53',
      accentHover: '#186343',
      accentForeground: '#ffffff',
      plasticEdge: '#dbe5de',
    },
  },
  {
    id: 'sakura-film',
    mode: 'light',
    labelKey: 'settings.themes.light.sakuraFilm',
    colors: {
      background: '#f9f4f5',
      surface: '#efe6e8',
      surfaceSecondary: '#f6f0f1',
      surfaceTertiary: '#e6d9dc',
      surfaceHover: '#e4d6da',
      surfaceActive: '#d6c3c9',
      overlay: '#fffcfd',
      fieldBackground: '#fffcfd',
      segment: '#fffcfd',
      foreground: '#24171b',
      foregroundMuted: '#786168',
      border: '#deced3',
      borderStrong: '#ceb8bf',
      separator: '#e8dce0',
      accent: '#d92d58',
      accentHover: '#be2149',
      accentForeground: '#ffffff',
      plasticEdge: '#eadde1',
    },
  },
  {
    id: 'lavender-mist',
    mode: 'light',
    labelKey: 'settings.themes.light.lavenderMist',
    colors: {
      background: '#f4f3f8',
      surface: '#e7e4f0',
      surfaceSecondary: '#f1eff7',
      surfaceTertiary: '#dcd8e9',
      surfaceHover: '#dad5e8',
      surfaceActive: '#cac3de',
      overlay: '#fcfbff',
      fieldBackground: '#fcfbff',
      segment: '#fcfbff',
      foreground: '#1d192b',
      foregroundMuted: '#69627d',
      border: '#cfc9de',
      borderStrong: '#bdb5d1',
      separator: '#ded9ea',
      accent: '#6d4aff',
      accentHover: '#5a37eb',
      accentForeground: '#ffffff',
      plasticEdge: '#e2deee',
    },
  },
  {
    id: 'swiss-mono',
    mode: 'light',
    labelKey: 'settings.themes.light.swissMono',
    colors: {
      background: '#fafafa',
      surface: '#efefef',
      surfaceSecondary: '#f6f6f6',
      surfaceTertiary: '#e6e6e6',
      surfaceHover: '#e4e4e7',
      surfaceActive: '#d4d4d8',
      overlay: '#ffffff',
      fieldBackground: '#ffffff',
      segment: '#ffffff',
      foreground: '#09090b',
      foregroundMuted: '#71717a',
      border: '#d4d4d8',
      borderStrong: '#bdbdc4',
      separator: '#e4e4e7',
      accent: '#18181b',
      accentHover: '#27272a',
      accentForeground: '#fafafa',
      plasticEdge: '#e4e4e7',
    },
  },
] as const;

/** 深色主题色板集合（7 套） */
export const DARK_THEME_PALETTES: readonly ThemePaletteDefinition<DarkThemeId>[] = [
  // 星蓝（默认深色主题）
  {
    id: 'charcoal',
    mode: 'dark',
    labelKey: 'settings.themes.dark.charcoal',
    colors: {
      background: '#121214',
      surface: '#1c1c20',
      surfaceSecondary: '#222227',
      surfaceTertiary: '#28282f',
      surfaceHover: '#26262c',
      surfaceActive: '#303038',
      overlay: '#222227',
      fieldBackground: '#1a1a1e',
      segment: '#34343d',
      foreground: '#f3f3f3',
      foregroundMuted: '#9ca3af',
      border: '#2c2c34',
      borderStrong: '#3c3c46',
      separator: '#27272f',
      accent: '#3b82f6',
      accentHover: '#60a5fa',
      accentForeground: '#ffffff',
      plasticEdge: '#1e293b',
    },
  },
  {
    id: 'midnight-ocean',
    mode: 'dark',
    labelKey: 'settings.themes.dark.midnightOcean',
    colors: {
      background: '#0d131f',
      surface: '#151e2e',
      surfaceSecondary: '#1a2538',
      surfaceTertiary: '#202d44',
      surfaceHover: '#1f2b41',
      surfaceActive: '#293854',
      overlay: '#1a2538',
      fieldBackground: '#121b2a',
      segment: '#2b3c59',
      foreground: '#ebf1f8',
      foregroundMuted: '#8ea1bc',
      border: '#25334d',
      borderStrong: '#334769',
      separator: '#202d44',
      accent: '#38bdf8',
      accentHover: '#5ccbfa',
      accentForeground: '#082032',
      plasticEdge: '#182438',
    },
  },
  {
    id: 'cinema-amber',
    mode: 'dark',
    labelKey: 'settings.themes.dark.cinemaAmber',
    colors: {
      background: '#13110f',
      surface: '#1e1b18',
      surfaceSecondary: '#25211d',
      surfaceTertiary: '#2c2722',
      surfaceHover: '#2a2520',
      surfaceActive: '#362f28',
      overlay: '#25211d',
      fieldBackground: '#1a1714',
      segment: '#3a332b',
      foreground: '#f5f0e8',
      foregroundMuted: '#a89d8e',
      border: '#332d27',
      borderStrong: '#453c34',
      separator: '#2b2620',
      accent: '#e59a3c',
      accentHover: '#efad58',
      accentForeground: '#1a130a',
      plasticEdge: '#26211c',
    },
  },
  {
    id: 'neon-crimson',
    mode: 'dark',
    labelKey: 'settings.themes.dark.neonCrimson',
    colors: {
      background: '#121014',
      surface: '#1c1820',
      surfaceSecondary: '#231e28',
      surfaceTertiary: '#2a2430',
      surfaceHover: '#28222e',
      surfaceActive: '#342c3c',
      overlay: '#231e28',
      fieldBackground: '#18141c',
      segment: '#393042',
      foreground: '#f6f2f8',
      foregroundMuted: '#a598af',
      border: '#322b3a',
      borderStrong: '#443a4f',
      separator: '#292330',
      accent: '#f43f6e',
      accentHover: '#fb6188',
      accentForeground: '#ffffff',
      plasticEdge: '#251e2c',
    },
  },
  {
    id: 'forest-obsidian',
    mode: 'dark',
    labelKey: 'settings.themes.dark.forestObsidian',
    colors: {
      background: '#0e1412',
      surface: '#16201d',
      surfaceSecondary: '#1c2824',
      surfaceTertiary: '#22312c',
      surfaceHover: '#202e29',
      surfaceActive: '#293b35',
      overlay: '#1c2824',
      fieldBackground: '#131c19',
      segment: '#2d413a',
      foreground: '#ecf4f0',
      foregroundMuted: '#8ea89c',
      border: '#273832',
      borderStrong: '#364d45',
      separator: '#21302b',
      accent: '#34d399',
      accentHover: '#52dfac',
      accentForeground: '#062419',
      plasticEdge: '#1b2924',
    },
  },
  {
    id: 'nebula-violet',
    mode: 'dark',
    labelKey: 'settings.themes.dark.nebulaViolet',
    colors: {
      background: '#11101a',
      surface: '#1b1928',
      surfaceSecondary: '#221f32',
      surfaceTertiary: '#29253c',
      surfaceHover: '#272338',
      surfaceActive: '#332e4a',
      overlay: '#221f32',
      fieldBackground: '#171522',
      segment: '#373252',
      foreground: '#f1effa',
      foregroundMuted: '#9d97b8',
      border: '#302c46',
      borderStrong: '#423c61',
      separator: '#28243b',
      accent: '#7c5cff',
      accentHover: '#947aff',
      accentForeground: '#ffffff',
      plasticEdge: '#231f36',
    },
  },
  {
    id: 'pure-oled',
    mode: 'dark',
    labelKey: 'settings.themes.dark.pureOled',
    colors: {
      background: '#000000',
      surface: '#111113',
      surfaceSecondary: '#17171a',
      surfaceTertiary: '#1e1e22',
      surfaceHover: '#1d1d21',
      surfaceActive: '#27272c',
      overlay: '#18181b',
      fieldBackground: '#0e0e10',
      segment: '#2c2c32',
      foreground: '#fafafa',
      foregroundMuted: '#a1a1aa',
      border: '#26262a',
      borderStrong: '#38383f',
      separator: '#1f1f24',
      accent: '#f4f4f5',
      accentHover: '#ffffff',
      accentForeground: '#09090b',
      plasticEdge: '#18181b',
    },
  },
] as const;

export const LIGHT_THEME_MAP: Record<LightThemeId, ThemePaletteDefinition<LightThemeId>> =
  LIGHT_THEME_PALETTES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<LightThemeId, ThemePaletteDefinition<LightThemeId>>
  );

export const DARK_THEME_MAP: Record<DarkThemeId, ThemePaletteDefinition<DarkThemeId>> =
  DARK_THEME_PALETTES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<DarkThemeId, ThemePaletteDefinition<DarkThemeId>>
  );

/**
 * 规范化浅色主题 ID，遇到非法值时回退至默认浅色主题
 * @param value 外部读取的原始值
 */
export function normalizeLightThemeId(value: unknown): LightThemeId {
  if (typeof value === 'string' && value in LIGHT_THEME_MAP) {
    return value as LightThemeId;
  }
  return DEFAULT_LIGHT_THEME;
}

/**
 * 规范化深色主题 ID，遇到非法值时回退至默认深色主题
 * @param value 外部读取的原始值
 */
export function normalizeDarkThemeId(value: unknown): DarkThemeId {
  if (typeof value === 'string' && value in DARK_THEME_MAP) {
    return value as DarkThemeId;
  }
  return DEFAULT_DARK_THEME;
}

/**
 * 根据当前生效的明暗模式与主题 ID 获取完整主题色板配置
 * @param isDark 是否处于深色模式
 * @param lightThemeId 浅色主题 ID
 * @param darkThemeId 深色主题 ID
 */
export function getActiveThemePalette(
  isDark: boolean,
  lightThemeId: LightThemeId,
  darkThemeId: DarkThemeId
): ThemePaletteDefinition {
  return isDark
    ? DARK_THEME_MAP[normalizeDarkThemeId(darkThemeId)]
    : LIGHT_THEME_MAP[normalizeLightThemeId(lightThemeId)];
}
