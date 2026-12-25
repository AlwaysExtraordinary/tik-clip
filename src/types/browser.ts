export type BrowserSearchEngine = 'bing' | 'google' | 'baidu' | 'duckduckgo' | 'custom';

export type BrowserColorScheme = 'followApp' | 'system' | 'light' | 'dark';

export type BrowserExternalProtocolMode = 'ask' | 'always' | 'block';

export type BrowserSettingsCategory = 'general' | 'adblock' | 'hideRules' | 'userscripts';

export interface PendingExternalProtocol {
  tabId: string;
  url: string;
  scheme: string;
}

export type BrowserUserscriptRunAt = 'document-start' | 'document-end' | 'document-idle';

export interface BrowserBookmark {
  id: string;
  title: string;
  url: string;
  iconUrl?: string;
  /** 所属文件夹 ID（为空表示位于根网格） */
  folderId?: string;
  order: number;
  createdAt: number;
}

export interface BrowserBookmarkFolder {
  id: string;
  name: string;
  order: number;
  createdAt: number;
}

export interface BrowserFaviconCache {
  /** 主机名（小写，如 www.google.com） */
  host: string;
  /** 本地缓存的图标 Data URL */
  dataUrl: string;
  /** 实际抓取的图标来源地址 */
  sourceUrl?: string;
  /** 图标像素宽度 */
  width?: number;
  /** 最近一次拉取更新的时间戳（ms） */
  updatedAt: number;
}

export type BookmarkRootEntry =
  | { kind: 'bookmark'; id: string; order: number; bookmark: BrowserBookmark }
  | {
      kind: 'folder';
      id: string;
      order: number;
      folder: BrowserBookmarkFolder;
      children: BrowserBookmark[];
    };

export interface BrowserHideRule {
  id: string;
  host: string;
  selector: string;
  enabled: boolean;
  note?: string;
  createdAt: number;
}

export interface BrowserFilterList {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  ruleCount?: number;
  updatedAt?: number;
  builtIn?: boolean;
}

export interface BrowserUserscript {
  id: string;
  name: string;
  namespace?: string;
  version?: string;
  description?: string;
  author?: string;
  icon?: string;
  sourceUrl?: string;
  code: string;
  enabled: boolean;
  matches: string[];
  includes: string[];
  excludes: string[];
  runAt: BrowserUserscriptRunAt;
  grants: string[];
  requires: string[];
  createdAt: number;
  updatedAt: number;
}

export interface BrowserUserscriptMenuCommand {
  id: string;
  scriptId: string;
  scriptName: string;
  caption: string;
}

export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  favicon?: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  blockedCount: number;
  /** 是否处于收藏站点主页视图（不挂载外部子 Webview） */
  isHome: boolean;
  /** Rust 侧是否已创建对应子 Webview */
  hasWebview: boolean;
  /** 当前标签页是否正处于元素拾取模式 */
  isPickerActive: boolean;
  /** 当前页面由油猴脚本注册的菜单命令 */
  menuCommands: BrowserUserscriptMenuCommand[];
}

export interface BrowserSettings {
  searchEngine: BrowserSearchEngine;
  customSearchUrl: string;
  colorScheme: BrowserColorScheme;
  externalProtocolMode: BrowserExternalProtocolMode;
  allowedProtocols: string[];
  openVideoLinksInApp: boolean;
  adblockEnabled: boolean;
  blockPopups: boolean;
  filterLists: BrowserFilterList[];
  adblockCustomRules: string;
  userscriptsEnabled: boolean;
  videoSearchTemplate: string;
}

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BrowserSidePanelTab = 'hideRules' | 'adblock' | 'userscripts' | 'bookmarks';
