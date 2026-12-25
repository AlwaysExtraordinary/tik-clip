import type { NavigateFunction } from 'react-router-dom';
import { isTauri, openExternalUrl } from '@/services/fileSystem/index';
import { useBrowserStore } from '@/stores/browserStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { buildVideoSearchUrl } from '@/services/browser/nativeBrowser';

/**
 * 统一打开外部链接：桌面端且启用了「视频链接在内置浏览器打开」且未隐藏「浏览」标签时，
 * 直接跳转到应用内置浏览器标签页；否则调用系统默认浏览器打开。
 * @param url 目标链接地址
 * @param navigate React Router 导航函数
 * @returns 是否在内置浏览器中打开
 */
export async function openUrlInPreferredBrowser(
  url: string,
  navigate?: NavigateFunction
): Promise<boolean> {
  const trimmed = url.trim();
  if (!trimmed) return false;

  const browserHidden = useSettingsStore.getState().hiddenSidebarTabs.includes('/browser');
  const openInApp = useBrowserStore.getState().settings.openVideoLinksInApp;

  if (isTauri() && openInApp && !browserHidden && navigate) {
    navigate('/browser');
    await useBrowserStore.getState().openUrlFromOutside(trimmed);
    return true;
  }

  await openExternalUrl(trimmed);
  return false;
}

/**
 * 在内置浏览器中按影片名称直接搜索（支持浏览器设置中自定义视频搜索模板）
 * @param title 影片名称
 * @param navigate React Router 导航函数
 */
export async function searchVideoInBrowser(
  title: string,
  navigate: NavigateFunction
): Promise<void> {
  const { settings, openUrlFromOutside } = useBrowserStore.getState();
  const targetUrl = buildVideoSearchUrl(title, settings);
  if (!targetUrl) return;
  navigate('/browser');
  await openUrlFromOutside(targetUrl);
}
