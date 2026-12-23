/**
 * @file CoverflowBackground.tsx
 * @description 3D 封面流创意背景渲染层（位于透明 WebGL 画布之下）
 * 通过命令式句柄直接更新封面流光色值与视差位移，确保列表滚动切卡期间零 React 重渲染，
 * 同时保持 Three.js 场景静止自动休眠（Idle Sleep）不被打破。
 */

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { CoverAspectRatio, CoverflowBackgroundStyle } from '@/types/settings';
import { ThemePaletteDefinition } from '@/utils/themes';
import {
  CoverflowGlowPalette,
  deriveCoverAmbientPalette,
  deriveThemeGlowPalette,
} from '@/utils/coverflowBackground';
import { extractCoverColorProfile } from './three/coverThemePalette';
import { CoverflowMovie } from './types';

export interface CoverflowBackgroundHandle {
  /** 更新当前居中封面，在放大详情态驱动「封面流光」动态配色（零 React 重渲染） */
  setActiveMovie: (movie: CoverflowMovie | null, frontCanvas?: HTMLCanvasElement) => void;
  /** 更新连续滚动偏移以驱动「视差点阵」景深视差（零 React 重渲染） */
  setScrollOffset: (scrollOffset: number) => void;
}

interface CoverflowBackgroundProps {
  styleType: CoverflowBackgroundStyle;
  themeMode: 'light' | 'dark';
  themePalette: ThemePaletteDefinition;
  coverAspectRatio: CoverAspectRatio;
  isFocused: boolean;
  isPaused: boolean;
}

// 点阵平铺周期（与 coverflowBackground.css 中 background-size: 28px 28px 保持一致）
const DOT_GRID_TILE_PX = 28;
const DOT_GRID_SCROLL_FACTOR = 26;
const AMBIENT_DEBOUNCE_MS = 55;

export const CoverflowBackground = memo(
  forwardRef<CoverflowBackgroundHandle, CoverflowBackgroundProps>(function CoverflowBackground(
    { styleType, themeMode, themePalette, coverAspectRatio, isFocused, isPaused },
    ref
  ) {
    const isDark = themeMode === 'dark';
    const rootRef = useRef<HTMLDivElement>(null);
    const dotTilesRef = useRef<HTMLDivElement>(null);

    // 保存最近一次居中封面与最新配置，供命令式回调与切换模式时同步读取
    const latestMovieRef = useRef<{
      movie: CoverflowMovie | null;
      frontCanvas?: HTMLCanvasElement;
    }>({ movie: null });
    const styleTypeRef = useRef(styleType);
    const isDarkRef = useRef(isDark);
    const isFocusedRef = useRef(isFocused);
    const coverAspectRatioRef = useRef(coverAspectRatio);
    const ambientTimerRef = useRef<number | null>(null);
    const ambientRequestSeqRef = useRef(0);
    const lastScrollOffsetRef = useRef(0);

    // 按当前主题强调色派生和谐三色氛围光团
    const themeGlowPalette = useMemo<CoverflowGlowPalette>(
      () => deriveThemeGlowPalette(themePalette.colors.accent, isDark),
      [themePalette.colors.accent, isDark]
    );
    const themeGlowPaletteRef = useRef(themeGlowPalette);

    // 将三色氛围光团写入根节点 CSS 自定义属性，由 @property 自动插值过渡
    const applyGlowVars = useCallback((palette: CoverflowGlowPalette) => {
      const el = rootRef.current;
      if (!el) return;
      el.style.setProperty('--cf-glow-1', palette.primary);
      el.style.setProperty('--cf-glow-2', palette.secondary);
      el.style.setProperty('--cf-glow-3', palette.tertiary);
    }, []);

    // 将连续滚动偏移映射至视差点阵层的 GPU transform
    const applyScrollTransform = useCallback((scrollOffset: number) => {
      lastScrollOffsetRef.current = scrollOffset;

      if (styleTypeRef.current === 'dot-grid' && dotTilesRef.current) {
        const raw = -scrollOffset * DOT_GRID_SCROLL_FACTOR;
        const wrapped = ((raw % DOT_GRID_TILE_PX) + DOT_GRID_TILE_PX) % DOT_GRID_TILE_PX;
        dotTilesRef.current.style.transform = `translate3d(${(wrapped - DOT_GRID_TILE_PX).toFixed(2)}px, 0, 0)`;
      }
    }, []);

    // 从当前居中封面提取 OKLCH 主色并驱动「封面流光」平滑变色
    const syncAmbientFromMovie = useCallback(
      (movie: CoverflowMovie | null, frontCanvas?: HTMLCanvasElement) => {
        const fallback = themeGlowPaletteRef.current;
        const dark = isDarkRef.current;
        const ratio = coverAspectRatioRef.current;

        if (!movie) {
          applyGlowVars(fallback);
          return;
        }

        if (frontCanvas) {
          const profile = extractCoverColorProfile(frontCanvas, 'full', ratio);
          applyGlowVars(deriveCoverAmbientPalette(profile, fallback, dark));
          return;
        }

        // 首次渲染或网格尚未缓存完成时，降级通过已存在的本地 ObjectURL 异步采样一次
        if (!movie.textureUrl) {
          applyGlowVars(fallback);
          return;
        }

        const reqSeq = ++ambientRequestSeqRef.current;
        const img = new Image();
        img.onload = () => {
          if (
            ambientRequestSeqRef.current !== reqSeq ||
            styleTypeRef.current !== 'ambient' ||
            !isFocusedRef.current
          ) {
            return;
          }
          const profile = extractCoverColorProfile(img, 'front-right', coverAspectRatioRef.current);
          applyGlowVars(
            deriveCoverAmbientPalette(profile, themeGlowPaletteRef.current, isDarkRef.current)
          );
        };
        img.onerror = () => {
          if (
            ambientRequestSeqRef.current !== reqSeq ||
            styleTypeRef.current !== 'ambient' ||
            !isFocusedRef.current
          ) {
            return;
          }
          applyGlowVars(themeGlowPaletteRef.current);
        };
        img.src = movie.textureUrl;
      },
      [applyGlowVars]
    );

    // 同步最新 props 至内部 refs，并在主题、聚焦态或背景风格变更时立即刷新色值与视差状态
    useEffect(() => {
      styleTypeRef.current = styleType;
      isDarkRef.current = isDark;
      isFocusedRef.current = isFocused;
      coverAspectRatioRef.current = coverAspectRatio;
      themeGlowPaletteRef.current = themeGlowPalette;

      // 离开封面流光模式或退出放大详情态时，取消未完成的封面采色任务与异步回写
      if (styleType !== 'ambient' || !isFocused) {
        if (ambientTimerRef.current !== null) {
          window.clearTimeout(ambientTimerRef.current);
          ambientTimerRef.current = null;
        }
        ambientRequestSeqRef.current += 1;
      }

      if (styleType === 'solid') return;

      if (styleType === 'ambient' && isFocused) {
        const { movie, frontCanvas } = latestMovieRef.current;
        if (movie) {
          syncAmbientFromMovie(movie, frontCanvas);
        } else {
          applyGlowVars(themeGlowPalette);
        }
      } else {
        applyGlowVars(themeGlowPalette);
      }

      applyScrollTransform(lastScrollOffsetRef.current);
    }, [
      styleType,
      isDark,
      isFocused,
      coverAspectRatio,
      themeGlowPalette,
      applyGlowVars,
      applyScrollTransform,
      syncAmbientFromMovie,
    ]);

    // 卸载时清理未完成的防抖定时器与异步采样序列
    useEffect(() => {
      return () => {
        if (ambientTimerRef.current !== null) {
          window.clearTimeout(ambientTimerRef.current);
          ambientTimerRef.current = null;
        }
        ambientRequestSeqRef.current += 1;
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        setActiveMovie(movie, frontCanvas) {
          latestMovieRef.current = { movie, frontCanvas };
          if (styleTypeRef.current !== 'ambient' || !isFocusedRef.current) return;

          if (ambientTimerRef.current !== null) {
            window.clearTimeout(ambientTimerRef.current);
          }
          ambientTimerRef.current = window.setTimeout(() => {
            ambientTimerRef.current = null;
            if (styleTypeRef.current !== 'ambient' || !isFocusedRef.current) return;
            const latest = latestMovieRef.current;
            syncAmbientFromMovie(latest.movie, latest.frontCanvas);
          }, AMBIENT_DEBOUNCE_MS);
        },
        setScrollOffset(scrollOffset) {
          applyScrollTransform(scrollOffset);
        },
      }),
      [applyScrollTransform, syncAmbientFromMovie]
    );

    // 纯色背景模式直接由 WebGL 场景负责清屏，零多余 DOM 与合成层开销
    if (styleType === 'solid') {
      return null;
    }

    return (
      <div
        ref={rootRef}
        aria-hidden="true"
        className="coverflow-bg"
        data-style={styleType}
        data-theme={themeMode}
        data-focused={isFocused ? 'true' : 'false'}
        data-paused={isPaused ? 'true' : 'false'}
      >
        {/* 流动极光（主题联动） */}
        {styleType === 'aurora' && (
          <div className="coverflow-bg-layer">
            <div className="cf-orb cf-orb-1" />
            <div className="cf-orb cf-orb-2" />
            <div className="cf-orb cf-orb-3" />
            <div className="cf-aurora-vignette" />
            <div className="coverflow-bg-grain" />
          </div>
        )}

        {/* 封面流光（列表跟随主题色，放大详情跟随当前封面主色） */}
        {styleType === 'ambient' && (
          <div className="coverflow-bg-layer">
            <div className="cf-orb cf-orb-1" />
            <div className="cf-orb cf-orb-2" />
            <div className="cf-orb cf-orb-3" />
            <div className="cf-ambient-core" />
            <div className="cf-aurora-vignette" />
            <div className="coverflow-bg-grain" />
          </div>
        )}

        {/* 视差点阵（极简几何点阵 + 滚动无缝视差） */}
        {styleType === 'dot-grid' && (
          <div className="coverflow-bg-layer">
            <div className="cf-dotgrid-glow" />
            <div className="cf-dotgrid-mask">
              <div ref={dotTilesRef} className="cf-dotgrid-tiles" />
            </div>
          </div>
        )}
      </div>
    );
  })
);
