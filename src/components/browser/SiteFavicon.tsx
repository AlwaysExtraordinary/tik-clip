import React, { useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import { cn } from '@/utils/cn';
import {
  extractHostname,
  getDefaultFaviconUrl,
  getHighResFaviconServiceUrl,
  sessionFailedHdFaviconHosts,
  sessionHdFaviconCache,
} from '@/services/browser/nativeBrowser';
import { useBrowserStore } from '@/stores/browserStore';

interface SiteFaviconProps {
  url: string;
  title?: string;
  iconUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const CONTAINER_SIZE_MAP = {
  xs: 'size-3.5 rounded-[4px]',
  sm: 'size-4 rounded',
  md: 'size-6 rounded-lg',
  lg: 'size-11 rounded-2xl',
};

const IMG_PADDING_MAP = {
  xs: 'p-0',
  sm: 'p-0',
  md: 'p-0.5',
  lg: 'p-2',
};

const TEXT_SIZE_MAP = {
  xs: 'text-[8px]',
  sm: 'text-[10px]',
  md: 'text-xs',
  lg: 'text-base',
};

/**
 * 网站图标组件：优先零网络延迟读取本地 Dexie 缓存的 Data URL，未命中时回退至远程图标并在低清时无感升级，加载失败平滑回退首字母徽章
 */
const SiteFaviconInner: React.FC<SiteFaviconProps> = ({
  url,
  title,
  iconUrl,
  size = 'md',
  className,
}) => {
  const host = extractHostname(url);
  const cachedDataUrl = useBrowserStore((state) =>
    host ? state.faviconCache[host]?.dataUrl : undefined
  );

  const defaultFavicon = getDefaultFaviconUrl(url);
  const hdServiceUrl = getHighResFaviconServiceUrl(url);
  const primarySrc = iconUrl?.trim() || defaultFavicon;
  const isCustomExplicitIcon = Boolean(
    iconUrl?.trim() && defaultFavicon && iconUrl.trim() !== defaultFavicon
  );

  const cachedHd = !isCustomExplicitIcon && host ? sessionHdFaviconCache.get(host) : undefined;
  const [upgradedSrc, setUpgradedSrc] = useState<string | null>(cachedHd ?? null);
  const [failedSrcs, setFailedSrcs] = useState<string[]>([]);

  useEffect(() => {
    if (!isCustomExplicitIcon && host && sessionHdFaviconCache.has(host)) {
      setUpgradedSrc(sessionHdFaviconCache.get(host) ?? null);
    } else {
      setUpgradedSrc(null);
    }
  }, [host, isCustomExplicitIcon, primarySrc, cachedDataUrl]);

  // 优先使用本地持久化缓存的 Data URL（离线秒开、无网络闪烁），未缓存时再按远程候选依次回退
  const activeSrc = (() => {
    if (cachedDataUrl && !failedSrcs.includes(cachedDataUrl)) {
      return cachedDataUrl;
    }
    const candidates = [upgradedSrc, primarySrc, hdServiceUrl].filter((s): s is string =>
      Boolean(s)
    );
    for (const candidate of candidates) {
      if (!failedSrcs.includes(candidate)) {
        return candidate;
      }
    }
    return null;
  })();

  const initial = (title?.trim() || host || '?').charAt(0).toUpperCase();

  // 未命中本地缓存且大尺寸展示时，若检测到原生图标分辨率过低（<48px），后台无感探测高清图标
  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (cachedDataUrl && activeSrc === cachedDataUrl) return;
    if (size !== 'lg' && size !== 'md') return;
    if (
      !host ||
      !hdServiceUrl ||
      activeSrc === hdServiceUrl ||
      sessionFailedHdFaviconHosts.has(host)
    ) {
      return;
    }
    const natW = e.currentTarget.naturalWidth;
    const natH = e.currentTarget.naturalHeight;
    if (natW === 0 || Math.max(natW, natH) >= 48) return;

    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth >= 64 && probe.naturalWidth > natW) {
        sessionHdFaviconCache.set(host, hdServiceUrl);
        setUpgradedSrc(hdServiceUrl);
      } else {
        sessionFailedHdFaviconHosts.add(host);
      }
    };
    probe.onerror = () => {
      sessionFailedHdFaviconHosts.add(host);
    };
    probe.src = hdServiceUrl;
  };

  const handleImageError = () => {
    if (!activeSrc) return;
    if (activeSrc === hdServiceUrl && host) {
      sessionFailedHdFaviconHosts.add(host);
    }
    setFailedSrcs((prev) => (prev.includes(activeSrc) ? prev : [...prev, activeSrc]));
  };

  if (activeSrc) {
    if (size === 'lg') {
      return (
        <span
          className={cn(
            CONTAINER_SIZE_MAP.lg,
            IMG_PADDING_MAP.lg,
            'inline-flex items-center justify-center shrink-0 bg-background/80 border border-border/60 shadow-subtle overflow-hidden',
            className
          )}
        >
          <img
            src={activeSrc}
            alt=""
            draggable={false}
            onLoad={handleImageLoad}
            onError={handleImageError}
            className="size-full object-contain rounded-md"
          />
        </span>
      );
    }

    return (
      <img
        src={activeSrc}
        alt=""
        draggable={false}
        onLoad={handleImageLoad}
        onError={handleImageError}
        className={cn(
          CONTAINER_SIZE_MAP[size],
          IMG_PADDING_MAP[size],
          'object-contain shrink-0',
          size === 'md' && 'bg-surface-hover/50',
          className
        )}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        CONTAINER_SIZE_MAP[size],
        TEXT_SIZE_MAP[size],
        'inline-flex items-center justify-center shrink-0 font-semibold bg-accent/15 text-accent border border-accent/20 select-none',
        className
      )}
    >
      {initial === '?' ? <Icon icon="lucide:globe" className="size-3/5" /> : initial}
    </span>
  );
};

export const SiteFavicon = React.memo(SiteFaviconInner);
