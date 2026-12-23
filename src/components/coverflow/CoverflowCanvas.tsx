import React, { memo, useEffect, useRef } from 'react';
import { Clip } from '@/types/clip';
import { CoverAspectRatio } from '@/types/settings';
import { CoverflowScene } from './three/coverflowScene';
import { CoverflowMovie, ViewMode, ViewState } from './types';

interface CoverflowCanvasProps {
  onSceneReady?: (scene: CoverflowScene) => void;
  onMovieChange?: (movie: CoverflowMovie | null, index: number, total: number) => void;
  onStateChange?: (state: ViewState) => void;
  onPlayVideo?: (videoId: string) => void;
  onPlayClip?: (videoId: string, clip: Clip) => void;
  onCoverOpenChange?: (isOpen: boolean) => void;
  onScrollProgress?: (scrollOffset: number) => void;
  showPreview?: boolean;
  loopScroll?: boolean;
  transparentBackground?: boolean;
  viewMode?: ViewMode;
  coverAspectRatio?: CoverAspectRatio;
  blurCovers?: boolean;
  className?: string;
}

/**
 * 3D Coverflow 画布容器组件
 * 封装 WebGL Canvas 节点，自动适配容器尺寸变化，并提供生命周期安全释放机制
 */
export const CoverflowCanvas: React.FC<CoverflowCanvasProps> = memo(
  ({
    onSceneReady,
    onMovieChange,
    onStateChange,
    onPlayVideo,
    onPlayClip,
    onCoverOpenChange,
    onScrollProgress,
    showPreview,
    loopScroll,
    transparentBackground,
    viewMode,
    coverAspectRatio,
    blurCovers,
    className = '',
  }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<CoverflowScene | null>(null);

  const onMovieChangeRef = useRef(onMovieChange);
  const onStateChangeRef = useRef(onStateChange);
  const onSceneReadyRef = useRef(onSceneReady);
  const onPlayVideoRef = useRef(onPlayVideo);
  const onPlayClipRef = useRef(onPlayClip);
  const onCoverOpenChangeRef = useRef(onCoverOpenChange);
  const onScrollProgressRef = useRef(onScrollProgress);
  const showPreviewRef = useRef(showPreview);
  const loopScrollRef = useRef(loopScroll);
  const transparentBackgroundRef = useRef(transparentBackground);
  const viewModeRef = useRef(viewMode);
  const coverAspectRatioRef = useRef(coverAspectRatio);
  const blurCoversRef = useRef(blurCovers);

  useEffect(() => {
    onMovieChangeRef.current = onMovieChange;
    onStateChangeRef.current = onStateChange;
    onSceneReadyRef.current = onSceneReady;
    onPlayVideoRef.current = onPlayVideo;
    onPlayClipRef.current = onPlayClip;
    onCoverOpenChangeRef.current = onCoverOpenChange;
    onScrollProgressRef.current = onScrollProgress;
    showPreviewRef.current = showPreview;
    loopScrollRef.current = loopScroll;
    transparentBackgroundRef.current = transparentBackground;
    viewModeRef.current = viewMode;
    coverAspectRatioRef.current = coverAspectRatio;
    blurCoversRef.current = blurCovers;
  });

  useEffect(() => {
    if (sceneRef.current && showPreview !== undefined) {
      sceneRef.current.setShowPreview(showPreview);
    }
  }, [showPreview]);

  useEffect(() => {
    if (sceneRef.current && loopScroll !== undefined) {
      sceneRef.current.setLoopScroll(loopScroll);
    }
  }, [loopScroll]);

  useEffect(() => {
    if (sceneRef.current && transparentBackground !== undefined) {
      sceneRef.current.setTransparentBackground(transparentBackground);
    }
  }, [transparentBackground]);

  useEffect(() => {
    if (sceneRef.current && viewMode) {
      sceneRef.current.setListViewMode(viewMode);
    }
  }, [viewMode]);

  useEffect(() => {
    if (sceneRef.current && coverAspectRatio) {
      sceneRef.current.setCoverAspectRatio(coverAspectRatio);
    }
  }, [coverAspectRatio]);

  useEffect(() => {
    if (sceneRef.current && blurCovers !== undefined) {
      sceneRef.current.setBlurCovers(blurCovers);
    }
  }, [blurCovers]);

  useEffect(() => {
    if (!canvasRef.current || !containerRef.current) return;

    // 实例化 Three.js 场景引擎
    const scene = new CoverflowScene(
      canvasRef.current,
      (movie, index, total) => {
        onMovieChangeRef.current?.(movie, index, total);
      },
      (state) => {
        onStateChangeRef.current?.(state);
      },
      (videoId) => {
        onPlayVideoRef.current?.(videoId);
      },
      (isOpen) => {
        onCoverOpenChangeRef.current?.(isOpen);
      },
      (videoId, clip) => {
        onPlayClipRef.current?.(videoId, clip);
      },
      (scrollOffset) => {
        onScrollProgressRef.current?.(scrollOffset);
      }
    );

    if (showPreviewRef.current !== undefined) {
      scene.setShowPreview(showPreviewRef.current);
    }

    if (loopScrollRef.current !== undefined) {
      scene.setLoopScroll(loopScrollRef.current);
    }

    if (transparentBackgroundRef.current !== undefined) {
      scene.setTransparentBackground(transparentBackgroundRef.current);
    }

    if (viewModeRef.current) {
      scene.setListViewMode(viewModeRef.current);
    }

    if (coverAspectRatioRef.current) {
      scene.setCoverAspectRatio(coverAspectRatioRef.current);
    }

    if (blurCoversRef.current !== undefined) {
      scene.setBlurCovers(blurCoversRef.current);
    }

    sceneRef.current = scene;
    onSceneReadyRef.current?.(scene);
    // 挂载时立即同步场景初始状态至外部
    onStateChangeRef.current?.(scene.getState());

    // 监听父容器大小变动，通过 requestAnimationFrame 节流，自适应 Three.js 相机与视口
    let resizeRafId: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
      }
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        scene.onResize(false);
      });
    });

    resizeObserver.observe(containerRef.current);

    return () => {
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
      }
      resizeObserver.disconnect();
      scene.destroy();
      sceneRef.current = null;
    };
  }, []);

    return (
      <div ref={containerRef} className={`relative w-full h-full overflow-hidden ${className}`}>
        <canvas
          ref={canvasRef}
          id="coverflow-webgl-canvas"
          className="absolute inset-0 w-full h-full outline-none block touch-none"
        />
      </div>
    );
  }
);
