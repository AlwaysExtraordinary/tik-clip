export type ThemeMode = 'light' | 'dark' | 'system';
export type SupportedLanguage = 'zh' | 'en' | 'ja';
export type SidebarTabId = '/clips' | '/videos' | '/coverflow';
export type StartupPage = SidebarTabId;

export interface AppSettings {
  videoDirectoryName?: string;
  theme: ThemeMode;
  language: SupportedLanguage;
  startupPage?: StartupPage;
  sidebarTabOrder?: SidebarTabId[];
  hiddenSidebarTabs?: SidebarTabId[];
}

export interface StoredSettingsEntry {
  key: string;
  value: unknown;
}
