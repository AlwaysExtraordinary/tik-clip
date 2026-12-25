import { SidebarTabId } from '@/types/settings';
import { isTauri } from '@/services/fileSystem/index';

/** 默认字体栈 (与 CSS --font-sans 保持一致) */
export const FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Plus Jakarta Sans', 'Roboto', 'HarmonyOS Sans SC', 'Segoe UI', sans-serif";

/** 典藏衬线字体栈 */
export const FONT_SERIF =
  "'Garamond','Times New Roman', 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'SimSun', 'STSong', 'Yu Mincho', serif";

export interface SidebarTabConfig {
  id: SidebarTabId;
  icon: string;
  activeIcon: string;
  labelKey: 'nav.clips' | 'nav.videos' | 'nav.coverflow' | 'nav.browser';
  /** 仅桌面端可用（Web 端自动隐藏） */
  desktopOnly?: boolean;
}

/** 侧边栏导航标签页元数据配置 */
export const SIDEBAR_TABS: readonly SidebarTabConfig[] = [
  { id: '/clips', icon: 'lucide:zap', activeIcon: 'custom:zap-filled', labelKey: 'nav.clips' },
  {
    id: '/videos',
    icon: 'lucide:square-play',
    activeIcon: 'custom:square-play-filled',
    labelKey: 'nav.videos',
  },
  {
    id: '/coverflow',
    icon: 'lucide:gallery-horizontal-end',
    activeIcon: 'custom:gallery-horizontal-end-filled',
    labelKey: 'nav.coverflow',
  },
  {
    id: '/browser',
    icon: 'lucide:compass',
    activeIcon: 'custom:compass-filled',
    labelKey: 'nav.browser',
    desktopOnly: true,
  },
];

/** 默认侧边栏标签页排列顺序 */
export const DEFAULT_SIDEBAR_TAB_ORDER: readonly SidebarTabId[] = SIDEBAR_TABS.map((tab) => tab.id);

/** 侧边栏标签页 ID 到配置对象的映射 */
export const SIDEBAR_TAB_MAP: Record<SidebarTabId, SidebarTabConfig> = {
  '/clips': SIDEBAR_TABS[0],
  '/videos': SIDEBAR_TABS[1],
  '/coverflow': SIDEBAR_TABS[2],
  '/browser': SIDEBAR_TABS[3],
};

// 判断指定导航标签是否在当前运行平台可用
export function isSidebarTabAvailable(tabId: SidebarTabId): boolean {
  const config = SIDEBAR_TAB_MAP[tabId];
  if (!config) return false;
  if (config.desktopOnly && !isTauri()) return false;
  return true;
}

/**
 * 规范化侧边栏标签页顺序，过滤无效与重复项并补全缺失的默认标签页
 * @param order 待规范化的顺序数据
 * @returns 完整且合法的标签页 ID 排列数组
 */
export function normalizeSidebarTabOrder(order: unknown): SidebarTabId[] {
  const validIds = new Set<SidebarTabId>(DEFAULT_SIDEBAR_TAB_ORDER);
  const result: SidebarTabId[] = [];
  const seen = new Set<SidebarTabId>();

  if (Array.isArray(order)) {
    for (const item of order) {
      if (
        typeof item === 'string' &&
        validIds.has(item as SidebarTabId) &&
        !seen.has(item as SidebarTabId)
      ) {
        const tabId = item as SidebarTabId;
        result.push(tabId);
        seen.add(tabId);
      }
    }
  }

  for (const id of DEFAULT_SIDEBAR_TAB_ORDER) {
    if (!seen.has(id)) {
      result.push(id);
    }
  }

  return result;
}

/**
 * 规范化隐藏的侧边栏标签页列表，过滤无效与重复项并确保至少保留一个可见标签页
 * @param hidden 待规范化的隐藏标签页数据
 * @param order 当前标签页顺序（用于全隐藏时保留首个标签页）
 * @returns 合法的隐藏标签页 ID 数组
 */
export function normalizeHiddenSidebarTabs(
  hidden: unknown,
  order: readonly SidebarTabId[] = DEFAULT_SIDEBAR_TAB_ORDER
): SidebarTabId[] {
  const validIds = new Set<SidebarTabId>(DEFAULT_SIDEBAR_TAB_ORDER);
  const result: SidebarTabId[] = [];
  const seen = new Set<SidebarTabId>();

  if (Array.isArray(hidden)) {
    for (const item of hidden) {
      if (
        typeof item === 'string' &&
        validIds.has(item as SidebarTabId) &&
        !seen.has(item as SidebarTabId)
      ) {
        const tabId = item as SidebarTabId;
        result.push(tabId);
        seen.add(tabId);
      }
    }
  }

  // 保底逻辑：至少保留一个可见标签页
  if (result.length >= DEFAULT_SIDEBAR_TAB_ORDER.length) {
    const normalizedOrder = normalizeSidebarTabOrder(order);
    const keepVisibleId = normalizedOrder[0];
    return result.filter((id) => id !== keepVisibleId);
  }

  return result;
}

/**
 * 按顺序获取当前可见的侧边栏标签页列表
 * @param order 标签页排列顺序
 * @param hiddenTabs 已隐藏的标签页列表
 * @returns 至少包含一个标签页的可见列表
 */
export function getVisibleSidebarTabs(
  order: readonly SidebarTabId[],
  hiddenTabs: readonly SidebarTabId[]
): SidebarTabId[] {
  const hiddenSet = new Set(hiddenTabs);
  const available = order.filter((id) => isSidebarTabAvailable(id));
  const visible = available.filter((id) => !hiddenSet.has(id));
  if (visible.length > 0) return visible;
  return [available[0] ?? DEFAULT_SIDEBAR_TAB_ORDER[0]];
}

/**
 * 校验并回退启动页面，确保目标始终在当前可见的标签页内
 * @param startupPage 当前配置的启动页面
 * @param order 标签页排列顺序
 * @param hiddenTabs 已隐藏的标签页列表
 * @returns 合法且可见的启动页面路径
 */
export function resolveValidStartupPage(
  startupPage: SidebarTabId,
  order: readonly SidebarTabId[],
  hiddenTabs: readonly SidebarTabId[]
): SidebarTabId {
  const visibleTabs = getVisibleSidebarTabs(order, hiddenTabs);
  return visibleTabs.includes(startupPage) ? startupPage : visibleTabs[0];
}
