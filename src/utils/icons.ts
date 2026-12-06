import { addIcon } from '@iconify/react';

// 基础与导航
import zap from '@iconify-icons/lucide/zap';
import squarePlay from '@iconify-icons/lucide/square-play';
import settings from '@iconify-icons/lucide/settings';
import panelLeftOpen from '@iconify-icons/lucide/panel-left-open';
import panelLeftClose from '@iconify-icons/lucide/panel-left-close';

// 窗口控制
import minus from '@iconify-icons/lucide/minus';
import copy from '@iconify-icons/lucide/copy';
import square from '@iconify-icons/lucide/square';
import x from '@iconify-icons/lucide/x';

// 视频播放与控制
import play from '@iconify-icons/lucide/play';
import pause from '@iconify-icons/lucide/pause';
import playCircle from '@iconify-icons/lucide/play-circle';
import circlePlay from '@iconify-icons/lucide/circle-play';
import skipBack from '@iconify-icons/lucide/skip-back';
import skipForward from '@iconify-icons/lucide/skip-forward';
import fastForward from '@iconify-icons/lucide/fast-forward';
import maximize from '@iconify-icons/lucide/maximize';
import maximize2 from '@iconify-icons/lucide/maximize-2';
import minimize from '@iconify-icons/lucide/minimize';
import crop from '@iconify-icons/lucide/crop';
import rectangleHorizontal from '@iconify-icons/lucide/rectangle-horizontal';
import timer from '@iconify-icons/lucide/timer';
import timerOff from '@iconify-icons/lucide/timer-off';
import clock from '@iconify-icons/lucide/clock';
import volume from '@iconify-icons/lucide/volume';
import volume1 from '@iconify-icons/lucide/volume-1';
import volume2 from '@iconify-icons/lucide/volume-2';
import volumeX from '@iconify-icons/lucide/volume-x';
import video from '@iconify-icons/lucide/video';
import videoOff from '@iconify-icons/lucide/video-off';
import film from '@iconify-icons/lucide/film';
import scissors from '@iconify-icons/lucide/scissors';
import arrowDownToDot from '@iconify-icons/lucide/arrow-down-to-dot';

// 视频列表与页面操作
import folder from '@iconify-icons/lucide/folder';
import folderPlus from '@iconify-icons/lucide/folder-plus';
import folderSearch from '@iconify-icons/lucide/folder-search';
import folderSymlink from '@iconify-icons/lucide/folder-symlink';
import imageOff from '@iconify-icons/lucide/image-off';
import eyeOff from '@iconify-icons/lucide/eye-off';
import pencil from '@iconify-icons/lucide/pencil';
import pencilLine from '@iconify-icons/lucide/pencil-line';
import trash2 from '@iconify-icons/lucide/trash-2';
import tag from '@iconify-icons/lucide/tag';
import ellipsis from '@iconify-icons/lucide/ellipsis';
import plus from '@iconify-icons/lucide/plus';
import check from '@iconify-icons/lucide/check';
import arrowLeft from '@iconify-icons/lucide/arrow-left';
import unlock from '@iconify-icons/lucide/unlock';
import info from '@iconify-icons/lucide/info';
import fileText from '@iconify-icons/lucide/file-text';
import user from '@iconify-icons/lucide/user';
import arrowUpDown from '@iconify-icons/lucide/arrow-up-down';
import link from '@iconify-icons/lucide/link';
import externalLink from '@iconify-icons/lucide/external-link';
import search from '@iconify-icons/lucide/search';

// 状态与设置
import loader2 from '@iconify-icons/lucide/loader-2';
import alertCircle from '@iconify-icons/lucide/alert-circle';
import alertTriangle from '@iconify-icons/lucide/alert-triangle';
import shieldAlert from '@iconify-icons/lucide/shield-alert';
import refreshCw from '@iconify-icons/lucide/refresh-cw';
import rotateCcw from '@iconify-icons/lucide/rotate-ccw';
import gripVertical from '@iconify-icons/lucide/grip-vertical';
import languages from '@iconify-icons/lucide/languages';
import sun from '@iconify-icons/lucide/sun';
import moon from '@iconify-icons/lucide/moon';
import laptop from '@iconify-icons/lucide/laptop';
import circleArrowUp from '@iconify-icons/lucide/circle-arrow-up';
import download from '@iconify-icons/lucide/download';

// Coverflow 3D 封面流与信息面板
import galleryThumbnails from '@iconify-icons/lucide/gallery-thumbnails';
import galleryHorizontal from '@iconify-icons/lucide/gallery-horizontal';
import layers from '@iconify-icons/lucide/layers';
import columns3 from '@iconify-icons/lucide/columns-3';
import chevronLeft from '@iconify-icons/lucide/chevron-left';
import chevronRight from '@iconify-icons/lucide/chevron-right';
import rotateCw from '@iconify-icons/lucide/rotate-cw';
import galleryHorizontalEnd from '@iconify-icons/lucide/gallery-horizontal-end';
import chartColumnStacked from '@iconify-icons/lucide/chart-column-stacked';
import bookOpen from '@iconify-icons/lucide/book-open';

// 侧边栏选中态实心图标（与对应 Lucide 图标保持一致的 24x24 几何外轮廓）
const zapFilled: typeof zap = {
  width: 24,
  height: 24,
  body: '<path fill="currentColor" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z"/>',
};

const squarePlayFilled: typeof zap = {
  width: 24,
  height: 24,
  body: '<path fill="currentColor" fill-rule="evenodd" d="M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3ZM9 9.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997A1 1 0 0 1 9 14.996z"/>',
};

const galleryHorizontalEndFilled: typeof zap = {
  width: 24,
  height: 24,
  body: '<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M2 7v10M6 5v14"/><rect width="12" height="18" x="10" y="3" rx="2" fill="currentColor"/></g>',
};

/**
 * 集中注册项目中所有使用的 Lucide 图标至 Iconify 本地离线缓存
 * 彻底杜绝运行时在线 HTTP 请求，实现零延迟、零闪烁与纯离线可用
 */
export function setupIcons(): void {
  const iconMap: Record<string, typeof zap> = {
    'lucide:zap': zap,
    'lucide:square-play': squarePlay,
    'lucide:settings': settings,
    'lucide:panel-left-open': panelLeftOpen,
    'lucide:panel-left-close': panelLeftClose,

    'lucide:minus': minus,
    'lucide:copy': copy,
    'lucide:square': square,
    'lucide:x': x,

    'lucide:play': play,
    'lucide:pause': pause,
    'lucide:play-circle': playCircle,
    'lucide:circle-play': circlePlay,
    'lucide:skip-back': skipBack,
    'lucide:skip-forward': skipForward,
    'lucide:fast-forward': fastForward,
    'lucide:maximize': maximize,
    'lucide:maximize-2': maximize2,
    'lucide:minimize': minimize,
    'lucide:crop': crop,
    'lucide:rectangle-horizontal': rectangleHorizontal,
    'lucide:timer': timer,
    'lucide:timer-off': timerOff,
    'lucide:clock': clock,
    'lucide:volume': volume,
    'lucide:volume-1': volume1,
    'lucide:volume-2': volume2,
    'lucide:volume-x': volumeX,
    'lucide:video': video,
    'lucide:video-off': videoOff,
    'lucide:film': film,
    'lucide:scissors': scissors,
    'lucide:arrow-down-to-dot': arrowDownToDot,

    'lucide:folder': folder,
    'lucide:folder-plus': folderPlus,
    'lucide:folder-search': folderSearch,
    'lucide:folder-symlink': folderSymlink,
    'lucide:image-off': imageOff,
    'lucide:eye-off': eyeOff,
    'lucide:pencil': pencil,
    'lucide:pencil-line': pencilLine,
    'lucide:trash-2': trash2,
    'lucide:tag': tag,
    'lucide:ellipsis': ellipsis,
    'lucide:plus': plus,
    'lucide:check': check,
    'lucide:arrow-left': arrowLeft,
    'lucide:unlock': unlock,
    'lucide:info': info,
    'lucide:file-text': fileText,
    'lucide:user': user,
    'lucide:arrow-up-down': arrowUpDown,
    'lucide:link': link,
    'lucide:external-link': externalLink,
    'lucide:search': search,

    'lucide:loader-2': loader2,
    'lucide:alert-circle': alertCircle,
    'lucide:alert-triangle': alertTriangle,
    'lucide:shield-alert': shieldAlert,
    'lucide:refresh-cw': refreshCw,
    'lucide:rotate-ccw': rotateCcw,
    'lucide:grip-vertical': gripVertical,
    'lucide:languages': languages,
    'lucide:sun': sun,
    'lucide:moon': moon,
    'lucide:laptop': laptop,
    'lucide:circle-arrow-up': circleArrowUp,
    'lucide:download': download,

    'lucide:gallery-thumbnails': galleryThumbnails,
    'lucide:gallery-horizontal': galleryHorizontal,
    'lucide:layers': layers,
    'lucide:columns-3': columns3,
    'lucide:chevron-left': chevronLeft,
    'lucide:chevron-right': chevronRight,
    'lucide:rotate-cw': rotateCw,
    'lucide:gallery-horizontal-end': galleryHorizontalEnd,
    'lucide:chart-column-stacked': chartColumnStacked,
    'lucide:book-open': bookOpen,

    'custom:zap-filled': zapFilled,
    'custom:square-play-filled': squarePlayFilled,
    'custom:gallery-horizontal-end-filled': galleryHorizontalEndFilled,
  };

  Object.entries(iconMap).forEach(([name, iconData]) => {
    addIcon(name, iconData);
  });
}
