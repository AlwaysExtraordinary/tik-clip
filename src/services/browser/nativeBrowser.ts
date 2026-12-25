import { isTauri } from '@/services/fileSystem/index';
import {
  BrowserBounds,
  BrowserFilterList,
  BrowserHideRule,
  BrowserSearchEngine,
  BrowserSettings,
  BrowserUserscript,
  BrowserUserscriptMenuCommand,
} from '@/types/browser';

export interface AdblockStats {
  enabled: boolean;
  blockPopups: boolean;
  totalBlocked: number;
  activeFilterCount: number;
  hideRuleCount: number;
}

export interface FilterListUpdateResult {
  id: string;
  ok: boolean;
  ruleCount: number;
  updatedAt: number;
  error?: string | null;
}

export interface FetchedFaviconPayload {
  dataUrl: string;
  sourceUrl: string;
  width: number;
}

export interface TabUpdatedEvent {
  tabId: string;
  url?: string | null;
  title?: string | null;
  favicon?: string | null;
  isLoading?: boolean | null;
  canGoBack?: boolean | null;
  canGoForward?: boolean | null;
  blockedCount?: number | null;
}

export interface NewTabRequestedEvent {
  url: string;
  sourceTabId: string;
  active: boolean;
}

export interface ElementPickedEvent {
  tabId: string;
  host: string;
  selector: string;
}

export interface PickerClosedEvent {
  tabId: string;
}

export interface UserscriptMenusEvent {
  tabId: string;
  menus: BrowserUserscriptMenuCommand[];
}

export interface ExternalProtocolEvent {
  tabId: string;
  url: string;
  scheme: string;
}

const BLOCKED_EXTERNAL_SCHEMES = new Set([
  'http',
  'https',
  'about',
  'blob',
  'data',
  'ws',
  'wss',
  'file',
  'javascript',
  'vbscript',
  'jscript',
  'ms-msdt',
  'search-ms',
  'ms-cxh',
  'ms-officecmd',
  'shell',
  'cmd',
  'powershell',
]);

// 检测输入文本是否为可交由外部应用处理的自定义协议（如 magnet: / thunder:// / ed2k://）
export function detectExternalProtocolScheme(rawInput: string): string | null {
  const input = rawInput.trim();
  const match = input.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  if (BLOCKED_EXTERNAL_SCHEMES.has(scheme)) return null;
  // 排除类似 localhost:3000 这种主机+端口格式
  if (/^[a-zA-Z0-9-]+:\d+(\/|$)/.test(input)) return null;
  return scheme;
}

const SEARCH_ENGINE_URLS: Record<Exclude<BrowserSearchEngine, 'custom'>, string> = {
  bing: 'https://www.bing.com/search?q={query}',
  google: 'https://www.google.com/search?q={query}',
  baidu: 'https://www.baidu.com/s?wd={query}',
  duckduckgo: 'https://duckduckgo.com/?q={query}',
};

/**
 * 将地址栏输入智能解析为完整网址或搜索引擎查询地址
 * @param rawInput 用户在地址栏输入的文本
 * @param settings 当前浏览器全局设置
 */
export function resolveAddressInput(rawInput: string, settings: BrowserSettings): string {
  const input = rawInput.trim();
  if (!input) return '';

  // 已有明确协议
  if (/^https?:\/\//i.test(input)) {
    return input;
  }

  // 无空格且形似域名、IP 或 localhost 时自动补全协议
  if (!/\s/.test(input)) {
    if (
      /^localhost(:\d+)?(\/.*)?$/i.test(input) ||
      /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(input)
    ) {
      return `http://${input}`;
    }
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(:\d+)?(\/.*)?$/.test(input)) {
      return `https://${input}`;
    }
  }

  const template =
    settings.searchEngine === 'custom' && settings.customSearchUrl.trim()
      ? settings.customSearchUrl.trim()
      : SEARCH_ENGINE_URLS[settings.searchEngine === 'custom' ? 'bing' : settings.searchEngine];

  const encoded = encodeURIComponent(input);
  if (template.includes('{query}')) {
    return template.replace(/\{query\}/g, encoded);
  }
  return `${template}${encoded}`;
}

/**
 * 根据视频标题和配置的搜索模板生成跳转网址
 * @param title 视频名称
 * @param settings 浏览器设置
 */
export function buildVideoSearchUrl(title: string, settings: BrowserSettings): string {
  const trimmed = title.trim();
  if (!trimmed) return '';
  const tpl = settings.videoSearchTemplate.trim();
  if (tpl) {
    const encoded = encodeURIComponent(trimmed);
    if (tpl.includes('{title}')) return tpl.replace(/\{title\}/g, encoded);
    if (tpl.includes('{query}')) return tpl.replace(/\{query\}/g, encoded);
    return `${tpl}${encoded}`;
  }
  return resolveAddressInput(trimmed, settings);
}

// 提取 URL 的主机名（用于按域名匹配隐藏规则和展示）
export function extractHostname(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

// 构造站点默认 favicon 地址（仅用于书签卡片兜底图标）
export function getDefaultFaviconUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}/favicon.ico`;
    }
  } catch {
    // 忽略非法 URL
  }
  return undefined;
}

// 构造高清第三方图标回退地址（用于低清 16/32px favicon.ico 或缺失图标时的无感升级）
export function getHighResFaviconServiceUrl(url: string): string | undefined {
  const host = extractHostname(url);
  if (!host || host === 'localhost' || /^\d+(\.\d+){3}$/.test(host)) {
    return undefined;
  }
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
}

// Web 端或未命中本地持久缓存时的会话级高清图标探测缓存
export const sessionHdFaviconCache = new Map<string, string>();
export const sessionFailedHdFaviconHosts = new Set<string>();

// 清空会话级图标内存缓存
export function clearSessionFaviconMemoryCache(): void {
  sessionHdFaviconCache.clear();
  sessionFailedHdFaviconHosts.clear();
}

async function invokeBrowser<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function nativeCreateTab(
  tabId: string,
  url: string,
  bounds: BrowserBounds,
  visible: boolean
): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_create_tab', { tabId, url, bounds, visible });
}

export async function nativeNavigateTab(tabId: string, url: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_navigate', { tabId, url });
}

export async function nativeSetTabBounds(tabId: string, bounds: BrowserBounds): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_set_bounds', { tabId, bounds });
}

export async function nativeSetTabVisible(tabId: string, visible: boolean): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_set_visible', { tabId, visible });
}

export async function nativeSyncVisibility(
  showTabId: string | null,
  aliveTabIds: string[],
  bounds?: BrowserBounds
): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_sync_visibility', {
    showTabId,
    aliveTabIds,
    bounds: bounds ?? null,
  });
}

export async function nativeCloseTab(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_close_tab', { tabId });
}

export async function nativeGoBack(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_go_back', { tabId });
}

export async function nativeGoForward(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_go_forward', { tabId });
}

export async function nativeReloadTab(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_reload', { tabId });
}

export async function nativeStopTab(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_stop', { tabId });
}

export async function nativeClearBrowsingData(): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_clear_browsing_data');
}

export async function nativeStartElementPicker(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_start_element_picker', { tabId });
}

export async function nativeStopElementPicker(tabId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_stop_element_picker', { tabId });
}

export async function nativeSyncHideRules(rules: BrowserHideRule[]): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_sync_hide_rules', { rules });
}

export async function nativeSyncAdblockConfig(config: {
  enabled: boolean;
  blockPopups: boolean;
  customRules: string;
  filterLists: BrowserFilterList[];
}): Promise<AdblockStats | null> {
  if (!isTauri()) return null;
  return invokeBrowser<AdblockStats>('browser_sync_adblock_config', { config });
}

export async function nativeUpdateFilterLists(
  lists: BrowserFilterList[]
): Promise<FilterListUpdateResult[]> {
  if (!isTauri()) return [];
  return invokeBrowser<FilterListUpdateResult[]>('browser_update_filter_lists', { lists });
}

export async function nativeGetAdblockStats(): Promise<AdblockStats | null> {
  if (!isTauri()) return null;
  return invokeBrowser<AdblockStats>('browser_get_adblock_stats');
}

export async function nativeSyncUserscripts(
  enabled: boolean,
  scripts: BrowserUserscript[]
): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_sync_userscripts', { enabled, scripts });
}

export async function nativeFetchUserscriptUrl(url: string): Promise<string> {
  if (!isTauri()) {
    throw new Error('Desktop runtime required');
  }
  return invokeBrowser<string>('browser_fetch_userscript_url', { url });
}

export async function nativeFetchFaviconData(
  url: string,
  preferredIconUrl?: string
): Promise<FetchedFaviconPayload | null> {
  if (!isTauri()) return null;
  return invokeBrowser<FetchedFaviconPayload | null>('browser_fetch_favicon_data', {
    url,
    preferredIconUrl: preferredIconUrl || null,
  }).catch(() => null);
}

export async function nativeTriggerUserscriptMenu(tabId: string, menuId: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_trigger_userscript_menu', { tabId, menuId });
}

export async function nativeSetColorScheme(
  scheme: 'dark' | 'light' | 'auto',
  backgroundColor?: string
): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_set_color_scheme', { scheme, backgroundColor });
}

export async function nativeOpenExternalProtocol(url: string): Promise<void> {
  if (!isTauri()) return;
  await invokeBrowser('browser_open_external_protocol', { url });
}
