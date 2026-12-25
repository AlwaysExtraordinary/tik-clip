import { db } from '@/db/database';
import {
  BrowserBookmark,
  BrowserBookmarkFolder,
  BrowserFaviconCache,
  BrowserFilterList,
  BrowserHideRule,
  BrowserSettings,
  BrowserUserscript,
} from '@/types/browser';

const KEY_BROWSER_SETTINGS = 'browserSettings';
const STORAGE_KEY_BROWSER_SETTINGS = 'tik_clip_browser_settings';

/** 预置广告拦截订阅列表 */
export const DEFAULT_FILTER_LISTS: BrowserFilterList[] = [
  {
    id: 'easylist',
    name: 'EasyList',
    url: 'https://easylist.to/easylist/easylist.txt',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'easylist-china',
    name: 'EasyList China',
    url: 'https://easylist-downloads.adblockplus.org/easylistchina.txt',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'adguard-base',
    name: 'AdGuard Base',
    url: 'https://filters.adtidy.org/extension/ublock/filters/2.txt',
    enabled: false,
    builtIn: true,
  },
  {
    id: 'adguard-annoyances',
    name: 'AdGuard Annoyances',
    url: 'https://filters.adtidy.org/extension/ublock/filters/14.txt',
    enabled: false,
    builtIn: true,
  },
];

/** 默认内置浏览器全局设置 */
export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  searchEngine: 'bing',
  customSearchUrl: 'https://www.google.com/search?q={query}',
  colorScheme: 'followApp',
  externalProtocolMode: 'ask',
  allowedProtocols: [],
  openVideoLinksInApp: true,
  adblockEnabled: true,
  blockPopups: true,
  filterLists: DEFAULT_FILTER_LISTS,
  adblockCustomRules: '',
  userscriptsEnabled: true,
  videoSearchTemplate: '',
};

// 规范化浏览器全局设置，补全缺失字段与新增预置订阅
export function normalizeBrowserSettings(raw: unknown): BrowserSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_BROWSER_SETTINGS, filterLists: [...DEFAULT_FILTER_LISTS] };
  }
  const obj = raw as Partial<BrowserSettings>;
  const validEngines = new Set(['bing', 'google', 'baidu', 'duckduckgo', 'custom']);
  const searchEngine =
    typeof obj.searchEngine === 'string' && validEngines.has(obj.searchEngine)
      ? obj.searchEngine
      : DEFAULT_BROWSER_SETTINGS.searchEngine;

  const existingLists = Array.isArray(obj.filterLists) ? obj.filterLists : [];
  const mergedLists: BrowserFilterList[] = [];
  const seenIds = new Set<string>();

  for (const item of existingLists) {
    if (item && typeof item.id === 'string' && typeof item.url === 'string') {
      seenIds.add(item.id);
      mergedLists.push({
        id: item.id,
        name: item.name || item.id,
        url: item.url,
        enabled: Boolean(item.enabled),
        ruleCount: typeof item.ruleCount === 'number' ? item.ruleCount : undefined,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : undefined,
        builtIn: Boolean(item.builtIn),
      });
    }
  }
  for (const preset of DEFAULT_FILTER_LISTS) {
    if (!seenIds.has(preset.id)) {
      mergedLists.push({ ...preset });
    }
  }

  const validSchemes = new Set(['followApp', 'system', 'light', 'dark']);
  const colorScheme =
    typeof obj.colorScheme === 'string' && validSchemes.has(obj.colorScheme)
      ? obj.colorScheme
      : DEFAULT_BROWSER_SETTINGS.colorScheme;

  const validProtoModes = new Set(['ask', 'always', 'block']);
  const externalProtocolMode =
    typeof obj.externalProtocolMode === 'string' && validProtoModes.has(obj.externalProtocolMode)
      ? obj.externalProtocolMode
      : DEFAULT_BROWSER_SETTINGS.externalProtocolMode;

  const allowedProtocols = Array.isArray(obj.allowedProtocols)
    ? Array.from(
        new Set(
          obj.allowedProtocols
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().toLowerCase())
        )
      )
    : [];

  return {
    searchEngine,
    customSearchUrl:
      typeof obj.customSearchUrl === 'string'
        ? obj.customSearchUrl
        : DEFAULT_BROWSER_SETTINGS.customSearchUrl,
    colorScheme,
    externalProtocolMode,
    allowedProtocols,
    openVideoLinksInApp:
      typeof obj.openVideoLinksInApp === 'boolean'
        ? obj.openVideoLinksInApp
        : DEFAULT_BROWSER_SETTINGS.openVideoLinksInApp,
    adblockEnabled:
      typeof obj.adblockEnabled === 'boolean'
        ? obj.adblockEnabled
        : DEFAULT_BROWSER_SETTINGS.adblockEnabled,
    blockPopups:
      typeof obj.blockPopups === 'boolean' ? obj.blockPopups : DEFAULT_BROWSER_SETTINGS.blockPopups,
    filterLists: mergedLists,
    adblockCustomRules: typeof obj.adblockCustomRules === 'string' ? obj.adblockCustomRules : '',
    userscriptsEnabled:
      typeof obj.userscriptsEnabled === 'boolean'
        ? obj.userscriptsEnabled
        : DEFAULT_BROWSER_SETTINGS.userscriptsEnabled,
    videoSearchTemplate: typeof obj.videoSearchTemplate === 'string' ? obj.videoSearchTemplate : '',
  };
}

// 从 localStorage 同步读取初始浏览器设置
export function getInitialBrowserSettings(): BrowserSettings {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_BROWSER_SETTINGS);
    if (saved) {
      return normalizeBrowserSettings(JSON.parse(saved));
    }
  } catch {
    // 忽略存储异常
  }
  return normalizeBrowserSettings(null);
}

// 从全局 Dexie settings 读取浏览器设置
export async function getStoredBrowserSettings(): Promise<BrowserSettings> {
  const entry = await db.settings.get(KEY_BROWSER_SETTINGS);
  if (!entry?.value) {
    return getInitialBrowserSettings();
  }
  return normalizeBrowserSettings(entry.value);
}

// 双写浏览器全局设置到 localStorage 与 Dexie
export async function setStoredBrowserSettings(settings: BrowserSettings): Promise<void> {
  const normalized = normalizeBrowserSettings(settings);
  try {
    localStorage.setItem(STORAGE_KEY_BROWSER_SETTINGS, JSON.stringify(normalized));
  } catch {
    // 忽略存储异常
  }
  await db.settings.put({ key: KEY_BROWSER_SETTINGS, value: normalized });
}

// 读取全部全局收藏站点（按 order 升序）
export async function getAllBookmarks(): Promise<BrowserBookmark[]> {
  return db.browserBookmarks.orderBy('order').toArray();
}

// 保存或更新收藏站点
export async function saveBookmark(bookmark: BrowserBookmark): Promise<void> {
  await db.browserBookmarks.put(bookmark);
}

// 批量保存或更新收藏站点
export async function saveBookmarksBulk(bookmarks: BrowserBookmark[]): Promise<void> {
  if (bookmarks.length === 0) return;
  await db.browserBookmarks.bulkPut(bookmarks);
}

// 删除收藏站点
export async function deleteBookmark(id: string): Promise<void> {
  await db.browserBookmarks.delete(id);
}

// 批量删除收藏站点
export async function deleteBookmarksBulk(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.browserBookmarks.bulkDelete(ids);
}

// 读取全部全局收藏文件夹（按 order 升序）
export async function getAllBookmarkFolders(): Promise<BrowserBookmarkFolder[]> {
  return db.browserBookmarkFolders.orderBy('order').toArray();
}

// 保存或更新收藏文件夹
export async function saveBookmarkFolder(folder: BrowserBookmarkFolder): Promise<void> {
  await db.browserBookmarkFolders.put(folder);
}

// 批量保存或更新收藏文件夹
export async function saveBookmarkFoldersBulk(folders: BrowserBookmarkFolder[]): Promise<void> {
  if (folders.length === 0) return;
  await db.browserBookmarkFolders.bulkPut(folders);
}

// 删除收藏文件夹
export async function deleteBookmarkFolderInDb(id: string): Promise<void> {
  await db.browserBookmarkFolders.delete(id);
}

// 读取全部站点图标本地缓存
export async function getAllFaviconCaches(): Promise<BrowserFaviconCache[]> {
  return db.browserFavicons.toArray();
}

// 保存或更新单条站点图标缓存
export async function saveFaviconCache(entry: BrowserFaviconCache): Promise<void> {
  await db.browserFavicons.put(entry);
}

// 清空全部站点图标本地缓存
export async function clearAllFaviconCachesInDb(): Promise<void> {
  await db.browserFavicons.clear();
}

// 读取全部手动元素隐藏规则（按创建时间倒序）
export async function getAllHideRules(): Promise<BrowserHideRule[]> {
  const list = await db.browserHideRules.orderBy('createdAt').reverse().toArray();
  return list;
}

// 保存或更新单条手动元素隐藏规则
export async function saveHideRule(rule: BrowserHideRule): Promise<void> {
  await db.browserHideRules.put(rule);
}

// 删除单条手动元素隐藏规则
export async function deleteHideRule(id: string): Promise<void> {
  await db.browserHideRules.delete(id);
}

// 清空全部手动元素隐藏规则
export async function clearAllHideRulesInDb(): Promise<void> {
  await db.browserHideRules.clear();
}

// 读取全部全局油猴脚本（按更新时间倒序）
export async function getAllUserscripts(): Promise<BrowserUserscript[]> {
  return db.browserUserscripts.orderBy('updatedAt').reverse().toArray();
}

// 保存或更新油猴脚本
export async function saveUserscript(script: BrowserUserscript): Promise<void> {
  await db.browserUserscripts.put(script);
}

// 删除油猴脚本
export async function deleteUserscript(id: string): Promise<void> {
  await db.browserUserscripts.delete(id);
}
