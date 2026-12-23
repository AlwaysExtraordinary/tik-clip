import { db } from '@/db/database';
import {
  ThemeMode,
  LightThemeId,
  DarkThemeId,
  SupportedLanguage,
  StartupPage,
  SidebarTabId,
  CoverAspectRatio,
  CoverflowBackgroundStyle,
} from '@/types/settings';
import { DirectoryRef, isTauri } from '@/services/fileSystem/index';
import { normalizeSidebarTabOrder, normalizeHiddenSidebarTabs } from '@/utils/constants';
import { normalizeLightThemeId, normalizeDarkThemeId } from '@/utils/themes';
import { normalizeCoverAspectRatio } from '@/utils/coverAspectRatio';
import { normalizeCoverflowBackground } from '@/utils/coverflowBackground';

// 存储键常量定义
const KEY_THEME = 'theme';
const KEY_LIGHT_THEME = 'lightTheme';
const KEY_DARK_THEME = 'darkTheme';
const KEY_LOGO_FOLLOW_THEME = 'logoFollowTheme';
const KEY_LANGUAGE = 'language';
const KEY_STARTUP_PAGE = 'startupPage';
const KEY_SIDEBAR_TAB_ORDER = 'sidebarTabOrder';
const KEY_HIDDEN_SIDEBAR_TABS = 'hiddenSidebarTabs';
const KEY_COVER_ASPECT_RATIO = 'coverAspectRatio';
const KEY_COVERFLOW_BACKGROUND = 'coverflowBackground';
const KEY_BLUR_COVERS = 'blurCovers';
const KEY_DIR_HANDLE = 'videoDirectoryHandle';
const KEY_DIR_PATH = 'videoDirectoryPath';
const KEY_DIR_NAME = 'videoDirectoryName';

/**
 * 获取本地存储的主题设置
 * @returns 主题模式 ('light' | 'dark' | 'system')，默认为 'system'
 */
export async function getStoredTheme(): Promise<ThemeMode> {
  const entry = await db.settings.get(KEY_THEME);
  return (entry?.value as ThemeMode) || 'system';
}

/**
 * 保存主题设置到本地数据库
 * @param theme 主题模式 ('light' | 'dark' | 'system')
 */
export async function setStoredTheme(theme: ThemeMode): Promise<void> {
  await db.settings.put({ key: KEY_THEME, value: theme });
}

/**
 * 获取本地存储的浅色主题色 ID
 * @returns 规范化后的浅色主题 ID，未存储时返回 null
 */
export async function getStoredLightTheme(): Promise<LightThemeId | null> {
  const entry = await db.settings.get(KEY_LIGHT_THEME);
  if (entry?.value === undefined) return null;
  return normalizeLightThemeId(entry.value);
}

/**
 * 保存浅色主题色 ID 到本地数据库
 * @param themeId 浅色主题 ID
 */
export async function setStoredLightTheme(themeId: LightThemeId): Promise<void> {
  await db.settings.put({ key: KEY_LIGHT_THEME, value: normalizeLightThemeId(themeId) });
}

/**
 * 获取本地存储的深色主题色 ID
 * @returns 规范化后的深色主题 ID，未存储时返回 null
 */
export async function getStoredDarkTheme(): Promise<DarkThemeId | null> {
  const entry = await db.settings.get(KEY_DARK_THEME);
  if (entry?.value === undefined) return null;
  return normalizeDarkThemeId(entry.value);
}

/**
 * 保存深色主题色 ID 到本地数据库
 * @param themeId 深色主题 ID
 */
export async function setStoredDarkTheme(themeId: DarkThemeId): Promise<void> {
  await db.settings.put({ key: KEY_DARK_THEME, value: normalizeDarkThemeId(themeId) });
}

/**
 * 获取本地存储的 Logo 跟随主题色开关状态
 * @returns 开关布尔值，未存储时返回 null
 */
export async function getStoredLogoFollowTheme(): Promise<boolean | null> {
  const entry = await db.settings.get(KEY_LOGO_FOLLOW_THEME);
  if (typeof entry?.value !== 'boolean') return null;
  return entry.value;
}

/**
 * 保存 Logo 跟随主题色开关状态到本地数据库
 * @param enabled 是否开启 Logo 跟随主题色
 */
export async function setStoredLogoFollowTheme(enabled: boolean): Promise<void> {
  await db.settings.put({ key: KEY_LOGO_FOLLOW_THEME, value: enabled });
}

/**
 * 获取本地存储的语言设置
 * @returns 语言类型 ('zh' | 'en')，默认为 'zh'
 */
export async function getStoredLanguage(): Promise<SupportedLanguage> {
  const entry = await db.settings.get(KEY_LANGUAGE);
  return (entry?.value as SupportedLanguage) || 'zh';
}

/**
 * 保存语言设置到本地数据库
 * @param language 语言类型 ('zh' | 'en')
 */
export async function setStoredLanguage(language: SupportedLanguage): Promise<void> {
  await db.settings.put({ key: KEY_LANGUAGE, value: language });
}

/**
 * 获取本地存储的启动页面设置
 * @returns 启动页面路径 ('/clips' | '/videos' | '/coverflow')，默认为 '/clips'
 */
export async function getStoredStartupPage(): Promise<StartupPage> {
  const entry = await db.settings.get(KEY_STARTUP_PAGE);
  return (entry?.value as StartupPage) || '/clips';
}

/**
 * 保存启动页面设置到本地数据库
 * @param startupPage 启动页面路径 ('/clips' | '/videos' | '/coverflow')
 */
export async function setStoredStartupPage(startupPage: StartupPage): Promise<void> {
  await db.settings.put({ key: KEY_STARTUP_PAGE, value: startupPage });
}

/**
 * 获取本地存储的侧边栏标签页顺序
 * @returns 规范化后的标签页顺序数组，未存储时返回 null
 */
export async function getStoredSidebarTabOrder(): Promise<SidebarTabId[] | null> {
  const entry = await db.settings.get(KEY_SIDEBAR_TAB_ORDER);
  if (entry?.value === undefined) return null;
  return normalizeSidebarTabOrder(entry.value);
}

/**
 * 保存侧边栏标签页顺序到本地数据库
 * @param order 侧边栏标签页 ID 排列数组
 */
export async function setStoredSidebarTabOrder(order: SidebarTabId[]): Promise<void> {
  await db.settings.put({
    key: KEY_SIDEBAR_TAB_ORDER,
    value: normalizeSidebarTabOrder(order),
  });
}

/**
 * 获取本地存储的隐藏侧边栏标签页列表
 * @returns 规范化后的隐藏标签页数组，未存储时返回 null
 */
export async function getStoredHiddenSidebarTabs(): Promise<SidebarTabId[] | null> {
  const entry = await db.settings.get(KEY_HIDDEN_SIDEBAR_TABS);
  if (entry?.value === undefined) return null;
  return normalizeHiddenSidebarTabs(entry.value);
}

/**
 * 保存隐藏的侧边栏标签页列表到本地数据库
 * @param hiddenTabs 隐藏的标签页 ID 数组
 */
export async function setStoredHiddenSidebarTabs(hiddenTabs: SidebarTabId[]): Promise<void> {
  await db.settings.put({
    key: KEY_HIDDEN_SIDEBAR_TABS,
    value: normalizeHiddenSidebarTabs(hiddenTabs),
  });
}

/**
 * 获取本地存储的自定义封面比例设置
 * @returns 规范化后的封面比例配置，未存储时返回 null
 */
export async function getStoredCoverAspectRatio(): Promise<CoverAspectRatio | null> {
  const entry = await db.settings.get(KEY_COVER_ASPECT_RATIO);
  if (entry?.value === undefined) return null;
  return normalizeCoverAspectRatio(entry.value);
}

/**
 * 保存自定义封面比例设置到本地数据库
 * @param ratio 封面比例配置
 */
export async function setStoredCoverAspectRatio(ratio: CoverAspectRatio): Promise<void> {
  await db.settings.put({
    key: KEY_COVER_ASPECT_RATIO,
    value: normalizeCoverAspectRatio(ratio),
  });
}

/**
 * 获取本地存储的封面流背景风格设置
 * @returns 规范化后的背景风格 ID，未存储时返回 null
 */
export async function getStoredCoverflowBackground(): Promise<CoverflowBackgroundStyle | null> {
  const entry = await db.settings.get(KEY_COVERFLOW_BACKGROUND);
  if (entry?.value === undefined) return null;
  return normalizeCoverflowBackground(entry.value);
}

/**
 * 保存封面流背景风格设置到本地数据库
 * @param style 封面流背景风格 ID
 */
export async function setStoredCoverflowBackground(style: CoverflowBackgroundStyle): Promise<void> {
  await db.settings.put({
    key: KEY_COVERFLOW_BACKGROUND,
    value: normalizeCoverflowBackground(style),
  });
}

/**
 * 获取本地存储的模糊封面开关状态
 * @returns 开关布尔值，未存储时返回 null
 */
export async function getStoredBlurCovers(): Promise<boolean | null> {
  const entry = await db.settings.get(KEY_BLUR_COVERS);
  if (typeof entry?.value !== 'boolean') return null;
  return entry.value;
}

/**
 * 保存模糊封面开关状态到本地数据库
 * @param enabled 是否开启模糊封面
 */
export async function setStoredBlurCovers(enabled: boolean): Promise<void> {
  await db.settings.put({ key: KEY_BLUR_COVERS, value: enabled });
}

/**
 * 获取 Web 端存储的视频目录句柄（FileSystemDirectoryHandle）
 * @returns 目录句柄或 null
 */
export async function getStoredDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  const entry = await db.settings.get(KEY_DIR_HANDLE);
  return (entry?.value as FileSystemDirectoryHandle) || null;
}

/**
 * 保存 Web 端视频目录句柄及其名称
 * @param handle 目录句柄
 */
export async function setStoredDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  await db.settings.put({ key: KEY_DIR_HANDLE, value: handle });
  await db.settings.put({ key: KEY_DIR_NAME, value: handle.name });
}

/**
 * 获取 Tauri 桌面端存储的视频目录路径
 * @returns 目录绝对路径或 null
 */
export async function getStoredDirectoryPath(): Promise<string | null> {
  const entry = await db.settings.get(KEY_DIR_PATH);
  return (entry?.value as string) || null;
}

/**
 * 保存 Tauri 桌面端视频目录路径及名称
 * @param path 视频目录绝对路径
 * @param name 视频目录名称（可选）
 */
export async function setStoredDirectoryPath(path: string, name?: string): Promise<void> {
  await db.settings.put({ key: KEY_DIR_PATH, value: path });
  if (name) {
    await db.settings.put({ key: KEY_DIR_NAME, value: name });
  }
}

/**
 * 获取存储的视频目录显示名称
 * @returns 目录名称字符串，未设置时返回空字符串
 */
export async function getStoredDirectoryName(): Promise<string> {
  const entry = await db.settings.get(KEY_DIR_NAME);
  return (entry?.value as string) || '';
}

/**
 * 根据当前运行环境（Tauri 桌面端或 Web 浏览器端）获取通用的视频目录引用信息
 * @returns 目录引用对象（包含名称与对应环境的 path 或 handle），未配置时返回 null
 */
export async function getStoredDirectoryRef(): Promise<DirectoryRef | null> {
  const name = await getStoredDirectoryName();
  if (isTauri()) {
    const path = await getStoredDirectoryPath();
    if (!path) return null;
    return { name: name || path, path };
  } else {
    const handle = await getStoredDirectoryHandle();
    if (!handle) return null;
    return { name: name || handle.name, handle };
  }
}

/**
 * 保存视频目录引用信息，根据引用对象内容自动适配保存路径或句柄
 * @param ref 目录引用对象
 */
export async function setStoredDirectoryRef(ref: DirectoryRef): Promise<void> {
  await db.settings.put({ key: KEY_DIR_NAME, value: ref.name });
  if (ref.path) {
    await db.settings.put({ key: KEY_DIR_PATH, value: ref.path });
  }
  if (ref.handle) {
    await db.settings.put({ key: KEY_DIR_HANDLE, value: ref.handle });
  }
}

/**
 * 清除本地存储的视频目录全部信息（句柄、路径以及目录名称）
 */
export async function clearStoredDirectory(): Promise<void> {
  await db.settings.delete(KEY_DIR_HANDLE);
  await db.settings.delete(KEY_DIR_PATH);
  await db.settings.delete(KEY_DIR_NAME);
}
