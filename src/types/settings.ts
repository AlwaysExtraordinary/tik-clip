export type ThemeMode = 'light' | 'dark' | 'system';
export type LightThemeId =
  'slate-mist' | 'warm-paper' | 'celadon-mist' | 'sakura-film' | 'lavender-mist' | 'swiss-mono';
export type DarkThemeId =
  | 'charcoal'
  | 'midnight-ocean'
  | 'cinema-amber'
  | 'neon-crimson'
  | 'forest-obsidian'
  | 'nebula-violet'
  | 'pure-oled';
export type SupportedLanguage = 'zh' | 'en' | 'ja';
export type SidebarTabId = '/clips' | '/videos' | '/coverflow' | '/browser';
export type StartupPage = SidebarTabId;
export type ClipTimerStyle = 'capsule' | 'ring';
export type CoverflowBackgroundStyle = 'solid' | 'aurora' | 'ambient' | 'dot-grid';

export interface CoverAspectRatio {
  height: number;
  width: number;
  singleWidth: number;
}

export interface AppSettings {
  videoDirectoryName?: string;
  theme: ThemeMode;
  lightTheme?: LightThemeId;
  darkTheme?: DarkThemeId;
  logoFollowTheme?: boolean;
  language: SupportedLanguage;
  startupPage?: StartupPage;
  sidebarTabOrder?: SidebarTabId[];
  hiddenSidebarTabs?: SidebarTabId[];
  clipTimerStyle?: ClipTimerStyle;
  coverAspectRatio?: CoverAspectRatio;
  coverflowBackground?: CoverflowBackgroundStyle;
  blurCovers?: boolean;
}

export interface StoredSettingsEntry {
  key: string;
  value: unknown;
}
