/**
 * @file bookTransitionManager.ts
 * @description 3D Coverflow 书本翻开展开与实体光盘飞行动画子系统
 * 负责装配体构建、实体封面铰链展开/居中舒展/停留、窄屏平滑惯性滑出、鼠标悬浮 3D 抬升与微倾斜动力学模拟、
 * 点击播放飞出推进、反向平滑收合、倒影无缝淡入淡出、贴图缓存预热及动态资源生命周期安全卸载。
 */

import * as THREE from 'three';
import i18n from '@/i18n';
import { Clip } from '@/types/clip';
import {
  CoverflowCardMetrics,
  DEFAULT_COVER_ASPECT_RATIO,
  getCoverflowCardMetrics,
} from '@/utils/coverAspectRatio';
import { CoverflowMovie } from '../types';
import {
  BookPageLayout,
  createClipHoverCanvas,
  createDiscCanvas,
  createDiscShadowCanvas,
  createDiscSheenCanvas,
  createLeftInsideCanvas,
  createRightInsideCanvas,
  getLeftInsideClipHitRegions,
  LeftInsideClipHitRegion,
  resolveBookPageLayout,
} from './bookCanvasGenerators';
import { BOOK_ANIM_CONFIG, REFLECTION_CONFIG } from './config';
import {
  BookThemePalette,
  createBookThemePalette,
  extractCoverColorProfile,
} from './coverThemePalette';
import { DiscHoverEffect } from './discHoverEffect';
import {
  clamp,
  easeInOutCubic,
  easeNaturalClose,
  easeNaturalOpen,
  easeSmoothOvershoot,
  normalizeAngle,
  smoothInertiaPulse,
} from './mathUtils';
import { BookOpenTransitionOptions, CardMesh, ThemeMode } from './types';

/** 书本装配体过渡生命周期状态 */
export type BookTransitionState =
  'idle' | 'pre_flipping' | 'opening' | 'opened' | 'closing' | 'flying_out';

/** 展开态点击测试命中结果 */
export type BookClickResult =
  | { type: 'disc' }
  | { type: 'clip'; clip: Clip }
  | { type: 'cover' }
  | { type: 'outside' };

/** 展开态指针悬浮检测结果 */
export interface BookPointerMoveResult {
  isOverDisc: boolean;
  isOverClip: boolean;
  hoverChanged: boolean;
}

/** 展开态目标三维位姿 */
interface OpenTargetPose {
  position: THREE.Vector3;
  scale: number;
}

/**
 * 3D 书本翻开展开、实体光盘飞出与交互动力学管理器
 */
export class BookTransitionManager {
  private transitionState: BookTransitionState = 'idle';
  private hoverEffect = new DiscHoverEffect();
  private cardMetrics: CoverflowCardMetrics = getCoverflowCardMetrics(DEFAULT_COVER_ASPECT_RATIO);

  // 播放前翻转回正面
  private preFlipStartTime = 0;
  private preFlipDuration = 280;
  private preFlipStartRotY = 0;
  private preFlipStartRotX = 0;
  private preFlipOptions: BookOpenTransitionOptions | null = null;
  private preFlipSelectedMesh: CardMesh | null = null;

  // 3D 装配体总成
  private bookAssembly: THREE.Group | null = null;
  private bookCoverGroup: THREE.Group | null = null;
  private bookCoverMaterials: THREE.Material[] = [];
  private bookEdgeMat: THREE.MeshBasicMaterial | null = null;
  private bookLeftInsideMat: THREE.MeshBasicMaterial | null = null;
  private bookRightInsideMat: THREE.MeshBasicMaterial | null = null;
  private bookFrontCoverPivot: THREE.Group | null = null;
  private bookFrontCoverMesh: THREE.Mesh | null = null;
  private clipHoverMesh: THREE.Mesh | null = null;
  private clipHoverMat: THREE.MeshBasicMaterial | null = null;
  private bookDiscMesh: THREE.Mesh | null = null;
  private bookDiscSheenMesh: THREE.Mesh | null = null;
  private bookDiscShadowMesh: THREE.Mesh | null = null;
  private bookDiscRestPos = new THREE.Vector3();
  private bookStartPos = new THREE.Vector3();

  // 当前展开的上下文信息（用于窗口跨断点缩放时按需补全内页纹理与左页片段热区命中）
  private activeMovie: CoverflowMovie | null = null;
  private activeFrontImage?: HTMLCanvasElement | HTMLImageElement;
  private activeThemeMode: ThemeMode = 'dark';
  private activeClipHitRegions: LeftInsideClipHitRegion[] = [];
  private hoveredClipId: string | null = null;

  // 展开与收合的整体位姿插值状态（支持双页自动居中与任意时刻无缝打断）
  private openStartPos = new THREE.Vector3();
  private openStartScale = 1.0;
  private openStartRotX = 0;
  private openStartRotY = 0;
  private openTargetPos = new THREE.Vector3();
  private openTargetScale = 1.0;
  private isOpenTargetResolved = false;

  // 动画插值与计时
  private isOpeningToPlay = false;
  private openStartTime = 0;
  private closeStartTime = 0;
  private closeStartAssemblyPos = new THREE.Vector3();
  private closeStartAssemblyScale = 1.0;
  private closeStartAssemblyRotX = 0;
  private closeStartAssemblyRotY = 0;
  private closeEndPos = new THREE.Vector3();
  private closeEndScale = 1.0;
  private closeStartCoverAngle = 0;
  private closeStartInsideBrightness = 1.0;
  private closeStartDiscRotZ = 0;
  private closeStartDiscRotX = 0;
  private closeStartDiscRotY = 0;
  private closeStartDiscPos = new THREE.Vector3();
  private closeStartShadowOpacity = 0.22;
  private closeStartShadowScale = 1.0;
  private closeStartSheenRotZ = 0;
  private closeStartSheenOpacity = 0.85;
  private flyoutStartTime = 0;
  private flyoutStartCoverAngle = -Math.PI;
  private flyoutStartAssemblyRotX = 0;
  private flyoutStartAssemblyRotY = 0;
  private flyoutStartDiscPos = new THREE.Vector3();
  private flyoutStartDiscRotX = 0;
  private flyoutStartDiscRotY = 0;
  private flyoutStartDiscRotZ = 0;
  private flyoutStartShadowOpacity = 0.22;
  private bookOpenOnComplete?: () => void;

  // 倒影平滑淡出/淡入衔接引用
  private fadingReflectionMesh: THREE.Mesh | null = null;
  private fadingReflectionParent: CardMesh | null = null;
  private fadingReflectionBaseOpacity = 0.22;
  private fadingReflectionCurrentOpacity = 0;
  private closeStartReflectionOpacity = 0;

  // 窄屏光盘边缘惯性位移动力学
  private narrowOpenInertiaStartTime = 0;
  private narrowCloseInertiaStartTime = 0;
  private closeStartCoverY = 0;

  // 持久复用的静态几何体与共享程序化贴图（仅在 destroy 时释放）
  private sharedTrayGeo: THREE.BoxGeometry | null = null;
  private sharedCoverGeo: THREE.BoxGeometry | null = null;
  private sharedDiscGeo: THREE.PlaneGeometry | null = null;
  private sharedShadowGeo: THREE.PlaneGeometry | null = null;
  private sharedClipHoverGeo: THREE.PlaneGeometry | null = null;
  private sharedDiscSheenTex: THREE.CanvasTexture | null = null;
  private sharedDiscShadowTex: THREE.CanvasTexture | null = null;
  private sharedClipHoverTex: THREE.CanvasTexture | null = null;

  // 最近一次展开/预热的影片动态贴图缓存（重复展开零重绘、零 GPU 上传卡顿）
  private cachedTexturesKey: string | null = null;
  private cachedLeftTex: THREE.CanvasTexture | null = null;
  private cachedRightTex: THREE.CanvasTexture | null = null;
  private cachedDiscTex: THREE.CanvasTexture | null = null;

  // 零垃圾回收复用三维向量缓存
  private readonly tempNarrowRestPos = new THREE.Vector3();
  private readonly tempTargetLocal = new THREE.Vector3();
  private readonly tempPosePos = new THREE.Vector3();

  // 每次展开动态创建的材质集合，用于在 reset 时安全释放
  private bookCreatedMaterials: THREE.Material[] = [];

  // 封面展开/收起状态变更通知
  public onCoverStateChange?: (isOpen: boolean) => void;

  // 获取当前状态
  public get state(): BookTransitionState {
    return this.transitionState;
  }

  // 判断当前书本装配体或光盘是否需要继续渲染下一帧
  public needsAnimationFrame(): boolean {
    if (this.transitionState === 'idle') return false;
    if (this.transitionState === 'opened') {
      return this.hoverEffect.needsAnimationFrame();
    }
    return true;
  }

  // 获取当前过渡是否处于进行中（阻止切卡等冲突交互）
  public get isTransitioning(): boolean {
    return (
      this.transitionState === 'opening' ||
      this.transitionState === 'closing' ||
      this.transitionState === 'flying_out' ||
      this.transitionState === 'pre_flipping'
    );
  }

  // 获取封面当前是否处于展开显示状态（用于控制按钮隐藏与场景交互）
  public get isCoverOpen(): boolean {
    return (
      this.transitionState === 'opening' ||
      this.transitionState === 'opened' ||
      this.transitionState === 'closing'
    );
  }

  // 获取封面当前是否处于完全就绪展开状态
  public get isOpened(): boolean {
    return this.transitionState === 'opened';
  }

  // 获取当前是否处于播放前背面翻转回正面状态
  public get isPreFlipping(): boolean {
    return this.transitionState === 'pre_flipping';
  }

  // 获取鼠标是否悬浮在光盘上
  public get isHoveringDisc(): boolean {
    return this.hoverEffect.hovered;
  }

  // 获取当前 3D 单页封面的实际宽高比
  private getPageAspect(): number {
    return this.cardMetrics.cardWidth / Math.max(this.cardMetrics.cardHeight, 0.001);
  }

  // 获取与当前 3D 封面比例严格匹配的内页逻辑画布布局参数
  private getPageLayout(): BookPageLayout {
    return resolveBookPageLayout(this.getPageAspect());
  }

  // 计算实体光盘在 3D 空间中的世界半径（与自适应内页画布圆盘凹槽 1:1 等比对齐）
  private getDiscRadius(): number {
    const pageLayout = this.getPageLayout();
    const radiusByWidth = (pageLayout.discOuterRadius / pageLayout.width) * this.cardMetrics.cardWidth;
    const radiusByHeight =
      (pageLayout.discOuterRadius / pageLayout.height) * this.cardMetrics.cardHeight;
    return Math.min(radiusByWidth, radiusByHeight);
  }

  // 计算窄屏模式下光盘完整滑出的目标 Y 坐标
  private getNarrowExitY(): number {
    const { narrow } = BOOK_ANIM_CONFIG;
    return -this.cardMetrics.cardHeight / 2 - this.getDiscRadius() - narrow.exitMargin;
  }

  // 计算窄屏模式下光盘完全脱离封面底边时的中心 Y 坐标阈值
  private getNarrowClearY(): number {
    return -this.cardMetrics.cardHeight / 2 - this.getDiscRadius();
  }

  /**
   * 更新书本装配体使用的卡片比例尺寸，重置进行中的展开并释放旧尺寸缓存几何体
   * @param metrics 新的卡片尺寸配置
   * @param selectedMesh 当前选中的卡片网格
   * @param scene Three.js 场景对象
   */
  public setCardMetrics(
    metrics: CoverflowCardMetrics,
    selectedMesh: CardMesh | undefined,
    scene: THREE.Scene
  ): void {
    this.reset(selectedMesh, scene);
    this.invalidateTextureCache();
    this.sharedTrayGeo?.dispose();
    this.sharedTrayGeo = null;
    this.sharedCoverGeo?.dispose();
    this.sharedCoverGeo = null;
    this.sharedDiscGeo?.dispose();
    this.sharedDiscGeo = null;
    this.sharedShadowGeo?.dispose();
    this.sharedShadowGeo = null;
    this.cardMetrics = metrics;
  }

  // 从选中卡片网格提取正面封面原始图像引用
  private extractFrontImage(
    selectedMesh: CardMesh | undefined
  ): HTMLCanvasElement | HTMLImageElement | undefined {
    if (!selectedMesh) return undefined;
    const materials = selectedMesh.material as THREE.Material[];
    const frontMat = materials?.[4];
    if (frontMat instanceof THREE.MeshBasicMaterial && frontMat.map?.image) {
      return frontMat.map.image as HTMLCanvasElement | HTMLImageElement;
    }
    return undefined;
  }

  // 生成用于标识当前影片内页与光盘贴图缓存的唯一键值
  private buildTextureCacheKey(
    movie: CoverflowMovie,
    themeMode: ThemeMode,
    hasFrontImage: boolean
  ): string {
    const lang = i18n.language || 'zh';
    const desc = movie.description ?? movie.video?.description ?? '';
    const actor = movie.actor ?? movie.video?.actor ?? '';
    const category = movie.category ?? movie.video?.category ?? '';
    const duration = Math.floor(movie.video?.duration ?? 0);
    const clipsCount = movie.clips?.length ?? movie.video?.clipsCount ?? 0;
    const clipsSig = Array.isArray(movie.clips)
      ? movie.clips
          .slice(0, 8)
          .map(
            (c) =>
              `${c.id}:${Math.floor(c.startTime)}-${Math.floor(c.endTime)}:${(c.tags || []).join(',')}`
          )
          .join(';')
      : '';
    return [
      movie.id,
      themeMode,
      lang,
      movie.title,
      actor,
      category,
      desc,
      duration,
      clipsCount,
      clipsSig,
      movie.textureUrl,
      this.getPageAspect().toFixed(4),
      hasFrontImage ? '1' : '0',
    ].join('|');
  }

  // 解析当前封面图像在目标主题模式下的动态内页配色板（优先从正面封面采样）
  private resolvePalette(
    frontImage: HTMLCanvasElement | HTMLImageElement | undefined,
    themeMode: ThemeMode
  ): BookThemePalette {
    const profile = frontImage
      ? extractCoverColorProfile(frontImage, 'front-right', this.cardMetrics.aspectRatio)
      : null;
    return createBookThemePalette(profile, themeMode === 'dark');
  }

  // 确保静态共享贴图（光盘光斑与投影）已创建并预上传至 GPU
  private ensureSharedTextures(renderer?: THREE.WebGLRenderer): void {
    if (!this.sharedDiscSheenTex) {
      const discSheenCanvas = createDiscSheenCanvas();
      const discSheenTex = new THREE.CanvasTexture(discSheenCanvas);
      discSheenTex.colorSpace = THREE.SRGBColorSpace;
      renderer?.initTexture(discSheenTex);
      this.sharedDiscSheenTex = discSheenTex;
    }

    if (!this.sharedDiscShadowTex) {
      const shadowCanvas = createDiscShadowCanvas();
      const shadowTex = new THREE.CanvasTexture(shadowCanvas);
      shadowTex.colorSpace = THREE.SRGBColorSpace;
      renderer?.initTexture(shadowTex);
      this.sharedDiscShadowTex = shadowTex;
    }

    if (!this.sharedClipHoverTex) {
      const hoverCanvas = createClipHoverCanvas();
      const hoverTex = new THREE.CanvasTexture(hoverCanvas);
      hoverTex.colorSpace = THREE.SRGBColorSpace;
      hoverTex.generateMipmaps = false;
      hoverTex.minFilter = THREE.LinearFilter;
      hoverTex.magFilter = THREE.LinearFilter;
      renderer?.initTexture(hoverTex);
      this.sharedClipHoverTex = hoverTex;
    }
  }

  // 释放缓存的影片动态内页与光盘贴图
  public invalidateTextureCache(): void {
    this.cachedLeftTex?.dispose();
    this.cachedLeftTex = null;
    this.cachedRightTex?.dispose();
    this.cachedRightTex = null;
    this.cachedDiscTex?.dispose();
    this.cachedDiscTex = null;
    this.cachedTexturesKey = null;
  }

  /**
   * 响应深浅主题切换：清空缓存，若当前正处于封面展开态则实时热更新内页、光盘与盒体边框主题色
   * @param themeMode 目标主题模式
   * @param isNarrow 当前是否为窄屏布局
   * @param renderer 可选 WebGLRenderer 实例
   */
  public setTheme(
    themeMode: ThemeMode,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    this.activeThemeMode = themeMode;
    this.invalidateTextureCache();

    if (!this.bookAssembly || !this.activeMovie) return;

    const palette = this.resolvePalette(this.activeFrontImage, themeMode);
    const { leftTex, rightTex, discTex } = this.ensureBookTextures(
      this.activeMovie,
      this.activeFrontImage,
      themeMode,
      !isNarrow,
      renderer,
      palette
    );

    if (this.bookEdgeMat) {
      this.bookEdgeMat.color.set(palette.caseEdge);
    }

    if (this.clipHoverMat) {
      this.clipHoverMat.color.set(palette.accent);
      this.clipHoverMat.opacity = palette.isDarkSurface ? 0.14 : 0.11;
    }

    if (this.bookLeftInsideMat) {
      this.bookLeftInsideMat.map = leftTex;
      if (!leftTex) {
        this.bookLeftInsideMat.color.set(palette.pageBg);
      }
      this.bookLeftInsideMat.needsUpdate = true;
    }

    if (this.bookRightInsideMat) {
      this.bookRightInsideMat.map = rightTex;
      if (!rightTex) {
        this.bookRightInsideMat.color.set(palette.pageBg);
      }
      this.bookRightInsideMat.needsUpdate = true;
    }

    if (this.bookDiscMesh) {
      const discMat = this.bookDiscMesh.material as THREE.MeshBasicMaterial;
      if (discMat) {
        discMat.map = discTex;
        discMat.needsUpdate = true;
      }
    }
  }

  /**
   * 获取或按需生成当前影片的缓存贴图（支持窄屏跳过无用内页绘制与宽屏懒加载补齐）
   * @param movie 电影数据
   * @param frontImage 封面正面原始图像
   * @param themeMode 主题模式
   * @param needInsidePages 是否需要生成左右内页贴图（宽屏需要，窄屏可跳过）
   * @param renderer 可选 WebGLRenderer，用于预上传纹理
   * @param paletteOverride 可选外部已解析的主题配色板
   */
  private ensureBookTextures(
    movie: CoverflowMovie,
    frontImage: HTMLCanvasElement | HTMLImageElement | undefined,
    themeMode: ThemeMode,
    needInsidePages: boolean,
    renderer?: THREE.WebGLRenderer,
    paletteOverride?: BookThemePalette
  ): {
    leftTex: THREE.CanvasTexture | null;
    rightTex: THREE.CanvasTexture | null;
    discTex: THREE.CanvasTexture;
    palette: BookThemePalette;
  } {
    const palette = paletteOverride ?? this.resolvePalette(frontImage, themeMode);
    const key = this.buildTextureCacheKey(movie, themeMode, Boolean(frontImage));
    if (this.cachedTexturesKey !== key) {
      this.invalidateTextureCache();
      this.cachedTexturesKey = key;
    }

    if (!this.cachedDiscTex) {
      const discCanvas = createDiscCanvas(themeMode, frontImage, palette);
      const discTex = new THREE.CanvasTexture(discCanvas);
      discTex.colorSpace = THREE.SRGBColorSpace;
      renderer?.initTexture(discTex);
      this.cachedDiscTex = discTex;
    }

    if (needInsidePages) {
      const pageAspect = this.getPageAspect();
      if (!this.cachedRightTex) {
        const rightInsideCanvas = createRightInsideCanvas(
          movie,
          themeMode,
          frontImage,
          palette,
          pageAspect
        );
        const rightInsideTex = new THREE.CanvasTexture(rightInsideCanvas);
        rightInsideTex.colorSpace = THREE.SRGBColorSpace;
        rightInsideTex.generateMipmaps = false;
        rightInsideTex.minFilter = THREE.LinearFilter;
        rightInsideTex.magFilter = THREE.LinearFilter;
        rightInsideTex.needsUpdate = true;
        renderer?.initTexture(rightInsideTex);
        this.cachedRightTex = rightInsideTex;
      }

      if (!this.cachedLeftTex) {
        const leftInsideCanvas = createLeftInsideCanvas(
          movie,
          themeMode,
          frontImage,
          palette,
          pageAspect
        );
        const leftInsideTex = new THREE.CanvasTexture(leftInsideCanvas);
        leftInsideTex.colorSpace = THREE.SRGBColorSpace;
        leftInsideTex.generateMipmaps = false;
        leftInsideTex.minFilter = THREE.LinearFilter;
        leftInsideTex.magFilter = THREE.LinearFilter;
        leftInsideTex.needsUpdate = true;
        renderer?.initTexture(leftInsideTex);
        this.cachedLeftTex = leftInsideTex;
      }
    }

    return {
      leftTex: this.cachedLeftTex,
      rightTex: this.cachedRightTex,
      discTex: this.cachedDiscTex,
      palette,
    };
  }

  /**
   * 增量单步预热展开贴图：每次空闲回调最多生成并上传 1 张贴图，杜绝阻塞渲染主线程
   * @param movie 当前聚焦影片
   * @param selectedMesh 当前卡片网格
   * @param themeMode 当前主题模式
   * @param isNarrow 是否为窄屏布局
   * @param renderer WebGLRenderer 实例
   * @returns 是否仍有后续贴图需要继续预热
   */
  public prewarmStep(
    movie: CoverflowMovie | undefined,
    selectedMesh: CardMesh | undefined,
    themeMode: ThemeMode,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): boolean {
    if (this.transitionState !== 'idle' || !movie || !selectedMesh) return false;

    // 步骤 1：静态共享光斑、柔和阴影与片段行圆角悬停贴图
    if (!this.sharedDiscSheenTex || !this.sharedDiscShadowTex || !this.sharedClipHoverTex) {
      this.ensureSharedTextures(renderer);
      return true;
    }

    const frontImage = this.extractFrontImage(selectedMesh);
    const palette = this.resolvePalette(frontImage, themeMode);
    const key = this.buildTextureCacheKey(movie, themeMode, Boolean(frontImage));
    if (this.cachedTexturesKey !== key) {
      this.invalidateTextureCache();
      this.cachedTexturesKey = key;
    }

    // 步骤 2：独立 3D 实体光盘贴图
    if (!this.cachedDiscTex) {
      const discCanvas = createDiscCanvas(themeMode, frontImage, palette);
      const discTex = new THREE.CanvasTexture(discCanvas);
      discTex.colorSpace = THREE.SRGBColorSpace;
      renderer?.initTexture(discTex);
      this.cachedDiscTex = discTex;
      return !isNarrow;
    }

    if (isNarrow) return false;

    // 步骤 3：宽屏右侧内页托盘贴图
    const pageAspect = this.getPageAspect();
    if (!this.cachedRightTex) {
      const rightInsideCanvas = createRightInsideCanvas(
        movie,
        themeMode,
        frontImage,
        palette,
        pageAspect
      );
      const rightInsideTex = new THREE.CanvasTexture(rightInsideCanvas);
      rightInsideTex.colorSpace = THREE.SRGBColorSpace;
      rightInsideTex.generateMipmaps = false;
      rightInsideTex.minFilter = THREE.LinearFilter;
      rightInsideTex.magFilter = THREE.LinearFilter;
      rightInsideTex.needsUpdate = true;
      renderer?.initTexture(rightInsideTex);
      this.cachedRightTex = rightInsideTex;
      return true;
    }

    // 步骤 4：宽屏左侧内页衬纸贴图
    if (!this.cachedLeftTex) {
      const leftInsideCanvas = createLeftInsideCanvas(
        movie,
        themeMode,
        frontImage,
        palette,
        pageAspect
      );
      const leftInsideTex = new THREE.CanvasTexture(leftInsideCanvas);
      leftInsideTex.colorSpace = THREE.SRGBColorSpace;
      leftInsideTex.generateMipmaps = false;
      leftInsideTex.minFilter = THREE.LinearFilter;
      leftInsideTex.magFilter = THREE.LinearFilter;
      leftInsideTex.needsUpdate = true;
      renderer?.initTexture(leftInsideTex);
      this.cachedLeftTex = leftInsideTex;
    }

    return false;
  }

  /**
   * 计算展开态下的最佳三维居中位姿与防裁切自适应缩放
   * @param camera 透视相机
   * @param selectedMesh 当前卡片网格
   * @param isNarrow 是否为窄屏模式
   */
  private computeOpenTargetPose(
    camera: THREE.PerspectiveCamera,
    selectedMesh: CardMesh | undefined,
    isNarrow: boolean
  ): OpenTargetPose {
    const basePos =
      selectedMesh &&
      (selectedMesh.targetPosition.lengthSq() > 0 || selectedMesh.position.lengthSq() === 0)
        ? selectedMesh.targetPosition
        : selectedMesh
          ? selectedMesh.position
          : this.bookStartPos;
    const baseScale =
      selectedMesh && selectedMesh.targetScale > 0
        ? selectedMesh.targetScale
        : selectedMesh
          ? selectedMesh.scale.x
          : this.openStartScale;

    const camZ = Math.max(camera.position.z, basePos.z + 1.0);
    const dist = Math.max(camZ - basePos.z, 1.0);
    const fovRad = (camera.fov * Math.PI) / 180;
    const visibleHeight = 2 * dist * Math.tan(fovRad / 2);
    const visibleWidth = visibleHeight * camera.aspect;

    if (isNarrow) {
      // 窄屏：计算封面顶部至滑出光盘底部的整体跨度，使组合体在视口内舒适居中且不超出底边
      const exitY = this.getNarrowExitY();
      const discRadius = this.getDiscRadius();
      const topLocalY = this.cardMetrics.cardHeight / 2;
      const bottomLocalY = exitY - discRadius;
      const totalLocalHeight = topLocalY - bottomLocalY;
      const localCenterY = (topLocalY + bottomLocalY) / 2;

      const maxScaleByHeight = (visibleHeight * 0.84) / Math.max(totalLocalHeight, 1);
      const maxScaleByWidth = (visibleWidth * 0.86) / this.cardMetrics.cardWidth;
      const targetScale = Math.min(baseScale, maxScaleByHeight, maxScaleByWidth);
      const targetY = camera.position.y - localCenterY * targetScale;

      return {
        position: this.tempPosePos.set(0, targetY, basePos.z),
        scale: targetScale,
      };
    }

    // 宽屏：将双页展开后的整体视觉中心（局部 x = -0.5 * W）精准居中于屏幕中央 x = 0
    const maxRatio = BOOK_ANIM_CONFIG.wide.openMaxViewportRatio;
    const maxScaleByWidth = (visibleWidth * maxRatio) / (this.cardMetrics.cardWidth * 2);
    const maxScaleByHeight = (visibleHeight * maxRatio) / this.cardMetrics.cardHeight;
    const fitScale = Math.min(maxScaleByWidth, maxScaleByHeight);
    const targetScale = Math.min(baseScale * 1.02, fitScale);

    const targetX = 0.5 * this.cardMetrics.cardWidth * targetScale;
    const targetY = camera.position.y * 0.65;

    return {
      position: this.tempPosePos.set(targetX, targetY, basePos.z),
      scale: targetScale,
    };
  }

  /**
   * 同步更新内页环境光遮蔽（AO）明暗度，模拟封面开合时的自然受光层次
   * @param openFraction 展开比例 [0, 1]（0 为闭合，1 为完全 180° 展平）
   */
  private applyInsideBrightness(openFraction: number): void {
    const minBright = BOOK_ANIM_CONFIG.wide.insideClosedBrightness;
    const bright = THREE.MathUtils.lerp(
      minBright,
      1.0,
      Math.pow(clamp(openFraction, 0, 1), 0.72)
    );
    if (this.bookLeftInsideMat) {
      this.bookLeftInsideMat.color.setScalar(bright);
    }
    if (this.bookRightInsideMat) {
      this.bookRightInsideMat.color.setScalar(bright);
    }
  }

  // 设置淡出/淡入过渡期间倒影网格的全部材质不透明度
  private setFadingReflectionOpacity(opacity: number): void {
    this.fadingReflectionCurrentOpacity = opacity;
    const refMesh = this.fadingReflectionMesh;
    if (!refMesh || !Array.isArray(refMesh.material)) return;
    const mats = refMesh.material as THREE.MeshBasicMaterial[];
    for (let i = 0; i < mats.length; i++) {
      mats[i].opacity = opacity;
    }
  }

  // 将临时分离淡出的倒影网格无条件安全归还给原卡片网格
  private restoreReflection(scene: THREE.Scene): void {
    const refMesh = this.fadingReflectionMesh;
    const parent = this.fadingReflectionParent;
    if (!refMesh) return;

    this.setFadingReflectionOpacity(this.fadingReflectionBaseOpacity);
    if (refMesh.parent === scene) {
      scene.remove(refMesh);
    }

    if (parent) {
      refMesh.position.set(0, -this.cardMetrics.cardHeight - REFLECTION_CONFIG.gap, 0);
      refMesh.rotation.set(0, 0, 0);
      refMesh.scale.set(1, 1, 1);
      refMesh.matrixAutoUpdate = false;
      refMesh.updateMatrix();
      if (refMesh.parent !== parent) {
        parent.add(refMesh);
      }
      parent.lastReflectionOpacity = this.fadingReflectionBaseOpacity;
    }

    this.fadingReflectionMesh = null;
    this.fadingReflectionParent = null;
  }

  /**
   * 同步更新光盘网格与柔和立体投影的位置
   * @param x X 轴坐标
   * @param y Y 轴坐标
   * @param z Z 轴坐标
   */
  private setDiscAndShadowPosition(x: number, y: number, z: number): void {
    if (this.bookDiscMesh) {
      this.bookDiscMesh.position.set(x, y, z);
    }
    if (this.bookDiscShadowMesh) {
      this.bookDiscShadowMesh.position.set(x, y, z - 0.0015);
    }
  }

  /**
   * 注册并托管封面部件材质生命周期
   * @param mat 待托管的材质对象
   */
  private registerCoverMaterial<T extends THREE.Material>(mat: T): T {
    this.bookCreatedMaterials.push(mat);
    this.bookCoverMaterials.push(mat);
    return mat;
  }

  /**
   * 克隆封面材质并配置透明度与生命周期托管
   * @param sourceMat 源材质
   */
  private createManagedCoverMaterial(sourceMat: THREE.Material): THREE.Material {
    const mat = sourceMat.clone();
    mat.transparent = true;
    mat.opacity = 1.0;
    return this.registerCoverMaterial(mat);
  }

  /**
   * 创建独立的 3D 实体光盘网格模型
   * @param discTex 预生成或缓存的光盘贴图
   * @param renderer 可选 WebGLRenderer，用于提前预上传纹理
   */
  private createDiscMesh(
    discTex: THREE.CanvasTexture,
    renderer?: THREE.WebGLRenderer
  ): THREE.Mesh {
    const discDiameterWorld = this.getDiscRadius() * 2;
    if (!this.sharedDiscGeo) {
      this.sharedDiscGeo = new THREE.PlaneGeometry(discDiameterWorld, discDiameterWorld);
    }
    const discGeo = this.sharedDiscGeo;

    const discMat = new THREE.MeshBasicMaterial({
      map: discTex,
      transparent: true,
      depthWrite: true,
      alphaTest: 0.005,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.bookCreatedMaterials.push(discMat);

    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.rotation.order = 'ZYX';

    // 创建或复用光盘各向异性彩虹激光反射光斑贴图
    this.ensureSharedTextures(renderer);

    const discSheenMat = new THREE.MeshBasicMaterial({
      map: this.sharedDiscSheenTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.bookCreatedMaterials.push(discSheenMat);

    const discSheenMesh = new THREE.Mesh(discGeo, discSheenMat);
    discSheenMesh.position.set(0, 0, 0.0006);
    discSheenMesh.renderOrder = 12;
    discSheenMesh.raycast = () => {};
    discMesh.add(discSheenMesh);
    this.bookDiscSheenMesh = discSheenMesh;

    return discMesh;
  }

  /**
   * 为指定视频构建 3D 书本展开装配体模型（底盒内页 + 实体厚度封面铰链 + 实体光盘 + 柔和投影）
   * @param movie 电影数据
   * @param selectedMesh 当前选中的卡片网格
   * @param plasticEdgeMat 默认塑料边框材质
   * @param themeMode 主题模式
   * @param needInsidePages 是否立即生成内页贴图（窄屏可跳过加速首帧）
   * @param renderer 可选 WebGLRenderer，用于提前预上传纹理
   */
  private createBookAssembly(
    movie: CoverflowMovie,
    selectedMesh: CardMesh,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    needInsidePages: boolean,
    renderer?: THREE.WebGLRenderer
  ): THREE.Group {
    const group = new THREE.Group();
    const W = this.cardMetrics.cardWidth;
    const H = this.cardMetrics.cardHeight;
    const D = this.cardMetrics.cardDepth;
    const coverThickness = BOOK_ANIM_CONFIG.thickness;

    const materials = selectedMesh ? (selectedMesh.material as THREE.Material[]) : [];
    const spineMat = materials[1] || plasticEdgeMat;
    const frontMat = materials[4] || plasticEdgeMat;
    const backMat = materials[5] || plasticEdgeMat;

    this.bookCoverMaterials = [];
    this.bookEdgeMat = null;
    this.bookLeftInsideMat = null;
    this.bookRightInsideMat = null;

    const frontImage = this.extractFrontImage(selectedMesh);
    const pageAspect = this.getPageAspect();
    const pageLayout = resolveBookPageLayout(pageAspect);
    this.activeMovie = movie;
    this.activeFrontImage = frontImage;
    this.activeThemeMode = themeMode;
    this.activeClipHitRegions = getLeftInsideClipHitRegions(movie, pageAspect);
    this.hoveredClipId = null;

    this.ensureSharedTextures(renderer);
    const { leftTex, rightTex, discTex, palette } = this.ensureBookTextures(
      movie,
      frontImage,
      themeMode,
      needInsidePages,
      renderer
    );

    // 1. 书本托盘底盒总成 (Tray Assembly)
    const coverGroup = new THREE.Group();
    const baseDepth = D - coverThickness;
    if (!this.sharedTrayGeo) {
      this.sharedTrayGeo = new THREE.BoxGeometry(W, H, baseDepth);
    }

    const fallbackPageColor = palette.pageBg;

    const rightInsideMat = this.registerCoverMaterial(
      new THREE.MeshBasicMaterial({
        map: rightTex,
        color: rightTex ? 0xffffff : fallbackPageColor,
        transparent: true,
        opacity: 1.0,
      })
    );
    this.bookRightInsideMat = rightInsideMat;

    // 克隆塑料边框并同步染色为封面主题边框色，避免展开斜视时侧边与内页割裂
    const edgeMat = this.createManagedCoverMaterial(plasticEdgeMat);
    if (edgeMat instanceof THREE.MeshBasicMaterial) {
      edgeMat.color.set(palette.caseEdge);
      this.bookEdgeMat = edgeMat;
    }
    const spineMatClone = this.createManagedCoverMaterial(spineMat);
    const backMatClone = this.createManagedCoverMaterial(backMat);

    const trayMesh = new THREE.Mesh(this.sharedTrayGeo, [
      edgeMat, // +X 右侧边
      spineMatClone, // -X 左侧书脊
      edgeMat, // +Y 顶部边
      edgeMat, // -Y 底部边
      rightInsideMat, // +Z 右侧内页托盘表面
      backMatClone, // -Z 封底背板
    ]);
    trayMesh.position.set(0, 0, -coverThickness / 2);
    coverGroup.add(trayMesh);

    // 2. 实体厚度封面铰链总成 (Front Cover Pivot Group，闭合与翻过 90° 侧视均具真实厚度)
    const pivot = new THREE.Group();
    pivot.position.set(-W / 2, 0, D / 2 - coverThickness);

    const insideLeftMat = this.registerCoverMaterial(
      new THREE.MeshBasicMaterial({
        map: leftTex,
        color: leftTex ? 0xffffff : fallbackPageColor,
        side: THREE.FrontSide,
        transparent: true,
        opacity: 1.0,
      })
    );
    this.bookLeftInsideMat = insideLeftMat;

    if (!this.sharedCoverGeo) {
      this.sharedCoverGeo = new THREE.BoxGeometry(W, H, coverThickness);
    }

    const frontPlateMat =
      frontMat instanceof THREE.MeshBasicMaterial
        ? new THREE.MeshBasicMaterial({
            map: frontMat.map,
            color: frontMat.color,
            side: THREE.FrontSide,
            transparent: true,
            opacity: 1.0,
          })
        : frontMat.clone();
    frontPlateMat.transparent = true;
    frontPlateMat.opacity = 1.0;
    this.registerCoverMaterial(frontPlateMat);

    // 6 面实体封面盒：+Z 为正面封面，-Z 为左内页（绕铰链翻开 -180° 后正面朝向相机且 UV 完全正向）
    const frontCoverMesh = new THREE.Mesh(this.sharedCoverGeo, [
      edgeMat, // +X 封面右缘
      edgeMat, // -X 书脊铰链侧缘
      edgeMat, // +Y 封面顶缘
      edgeMat, // -Y 封面底缘
      frontPlateMat, // +Z 封面正面
      insideLeftMat, // -Z 展开后左侧内页
    ]);
    frontCoverMesh.position.set(W / 2, 0, coverThickness / 2);
    this.bookFrontCoverMesh = frontCoverMesh;

    // 左内页精选片段行悬停圆角高亮层（纯 3D 半透明圆角贴片，零画布重绘开销）
    if (!this.sharedClipHoverGeo) {
      this.sharedClipHoverGeo = new THREE.PlaneGeometry(1, 1);
    }
    const clipHoverMat = new THREE.MeshBasicMaterial({
      color: palette.accent,
      map: this.sharedClipHoverTex,
      transparent: true,
      opacity: palette.isDarkSurface ? 0.14 : 0.11,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.bookCreatedMaterials.push(clipHoverMat);
    this.clipHoverMat = clipHoverMat;

    const clipHoverMesh = new THREE.Mesh(this.sharedClipHoverGeo, clipHoverMat);
    clipHoverMesh.visible = false;
    clipHoverMesh.renderOrder = 11;
    clipHoverMesh.raycast = () => {};
    frontCoverMesh.add(clipHoverMesh);
    this.clipHoverMesh = clipHoverMesh;

    pivot.add(frontCoverMesh);

    coverGroup.add(pivot);
    this.bookFrontCoverPivot = pivot;
    this.bookCoverGroup = coverGroup;
    group.add(coverGroup);

    // 3. 独立 3D 实体光盘网格与柔和立体投影
    const discMesh = this.createDiscMesh(discTex, renderer);
    discMesh.renderOrder = 10;
    const restY = (0.5 - pageLayout.discCenterY / pageLayout.height) * H;
    const restZ = D / 2 - coverThickness + 0.003;
    this.bookDiscRestPos.set(0, restY, restZ);
    discMesh.position.copy(this.bookDiscRestPos);

    // 复用静态柔和投影几何体与径向渐变纹理
    if (!this.sharedShadowGeo) {
      const discDiameterWorld = this.getDiscRadius() * 2;
      this.sharedShadowGeo = new THREE.PlaneGeometry(
        discDiameterWorld * 1.06,
        discDiameterWorld * 1.06
      );
    }

    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.sharedDiscShadowTex,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.bookCreatedMaterials.push(shadowMat);

    const shadowMesh = new THREE.Mesh(this.sharedShadowGeo, shadowMat);
    shadowMesh.renderOrder = 9;
    shadowMesh.position.set(0, restY, restZ - 0.0015);
    group.add(shadowMesh);
    this.bookDiscShadowMesh = shadowMesh;

    group.add(discMesh);
    this.bookDiscMesh = discMesh;

    return group;
  }

  // 组装并启动展开装配体
  private startAssemblyAndOpen(
    options: BookOpenTransitionOptions,
    selectedMesh: CardMesh,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    scene: THREE.Scene,
    onHideOtherCards: () => void,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    this.transitionState = 'opening';
    this.bookOpenOnComplete = options.onComplete;
    this.narrowOpenInertiaStartTime = 0;
    this.narrowCloseInertiaStartTime = 0;
    this.closeStartCoverY = 0;
    this.isOpenTargetResolved = false;

    // 捕获启动瞬间的真实位置、缩放与微小残余倾角，避免点击瞬间硬切归零导致视觉跳动
    this.openStartPos.copy(selectedMesh.position);
    this.openStartScale = selectedMesh.scale.x || 1.0;
    this.openStartRotX = selectedMesh.rotation.x;
    this.openStartRotY = normalizeAngle(selectedMesh.rotation.y);
    this.bookStartPos.copy(selectedMesh.position);

    // 若原卡片当前带有可见倒影，将其临时分离留在原位平滑淡出，消除瞬间闪消
    if (selectedMesh.reflectionMesh && selectedMesh.reflectionMesh.visible) {
      selectedMesh.updateMatrixWorld(true);
      this.fadingReflectionMesh = selectedMesh.reflectionMesh;
      this.fadingReflectionParent = selectedMesh;
      this.fadingReflectionBaseOpacity = selectedMesh.lastReflectionOpacity ?? 0.22;
      this.fadingReflectionCurrentOpacity = this.fadingReflectionBaseOpacity;
      this.fadingReflectionMesh.matrixAutoUpdate = true;
      scene.attach(this.fadingReflectionMesh);
    }

    selectedMesh.rotation.set(0, 0, 0);
    selectedMesh.targetRotationY = 0;
    selectedMesh.targetRotationX = 0;

    onHideOtherCards();

    if (this.fadingReflectionMesh) {
      this.fadingReflectionMesh.visible = true;
    }

    this.bookAssembly = this.createBookAssembly(
      options.movie,
      selectedMesh,
      plasticEdgeMat,
      themeMode,
      !isNarrow,
      renderer
    );
    this.bookAssembly.position.copy(this.openStartPos);
    this.bookAssembly.rotation.set(this.openStartRotX, this.openStartRotY, 0);
    this.bookAssembly.scale.setScalar(this.openStartScale);

    // 宽屏展开初始将内页环境光置为闭合阴影态、高光置为扫光起点
    if (!isNarrow) {
      this.applyInsideBrightness(0);
      if (this.bookDiscSheenMesh) {
        this.bookDiscSheenMesh.rotation.z = BOOK_ANIM_CONFIG.wide.discSheenSweepAngle;
        const sheenMat = this.bookDiscSheenMesh.material as THREE.MeshBasicMaterial;
        if (sheenMat) {
          sheenMat.opacity = 0.45;
        }
      }
    }

    scene.add(this.bookAssembly);

    // 延迟至首帧动画更新再锁定展开起始时间，避免贴图绘制与 GPU 上传耗时导致跳帧
    this.openStartTime = 0;

    this.onCoverStateChange?.(true);
  }

  /**
   * 准备并启动书本装配体展开流程（支持单纯展开停留或展开后连贯播放）
   * @param options 过渡选项
   * @param selectedMesh 当前卡片网格
   * @param plasticEdgeMat 塑料边框材质
   * @param themeMode 主题模式
   * @param scene Three.js 场景对象
   * @param onHideOtherCards 隐藏背景卡片回调
   * @param toPlay 是否在展开完成后连贯过渡到视频播放
   * @param isNarrow 是否为窄屏模式
   * @param renderer 可选 WebGLRenderer，用于预上传贴图
   */
  private prepareCoverTransition(
    options: BookOpenTransitionOptions,
    selectedMesh: CardMesh,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    scene: THREE.Scene,
    onHideOtherCards: () => void,
    toPlay: boolean,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    this.isOpeningToPlay = toPlay;

    const currentRotY = normalizeAngle(selectedMesh.rotation.y);
    const isBackFacing = Math.abs(currentRotY) > 0.12;

    if (isBackFacing) {
      this.transitionState = 'pre_flipping';
      this.preFlipStartTime = performance.now();
      const angleSpan = Math.max(Math.abs(currentRotY), Math.abs(selectedMesh.rotation.x));
      this.preFlipDuration = clamp(150 + (angleSpan / Math.PI) * 170, 150, 320);
      this.preFlipStartRotY = currentRotY;
      this.preFlipStartRotX = selectedMesh.rotation.x;
      this.preFlipOptions = options;
      this.preFlipSelectedMesh = selectedMesh;
      selectedMesh.targetRotationY = 0;
      selectedMesh.targetRotationX = 0;
      this.onCoverStateChange?.(true);
      return;
    }

    this.startAssemblyAndOpen(
      options,
      selectedMesh,
      plasticEdgeMat,
      themeMode,
      scene,
      onHideOtherCards,
      isNarrow,
      renderer
    );
  }

  /**
   * 打开封面展开并停留在 180°（宽屏）/ 底部滑出（窄屏）
   * @param options 过渡选项
   * @param selectedMesh 当前卡片网格
   * @param plasticEdgeMat 塑料边框材质
   * @param themeMode 主题模式
   * @param scene Three.js 场景对象
   * @param onHideOtherCards 隐藏背景卡片回调
   * @param isNarrow 是否为窄屏模式
   * @param renderer 可选 WebGLRenderer，用于预上传贴图
   */
  public openCover(
    options: BookOpenTransitionOptions,
    selectedMesh: CardMesh | undefined,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    scene: THREE.Scene,
    onHideOtherCards: () => void,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    if (this.isCoverOpen || !selectedMesh) return;
    this.prepareCoverTransition(
      options,
      selectedMesh,
      plasticEdgeMat,
      themeMode,
      scene,
      onHideOtherCards,
      false,
      isNarrow,
      renderer
    );
  }

  /**
   * 执行完整的书本展开并过渡到视频播放
   * 若当前已在 180° 展开停留状态，则平滑执行后续飞出
   * @param options 过渡选项
   * @param selectedMesh 当前卡片网格
   * @param plasticEdgeMat 塑料边框材质
   * @param themeMode 主题模式
   * @param scene Three.js 场景对象
   * @param onHideOtherCards 隐藏背景卡片回调
   * @param isNarrow 是否为窄屏模式
   * @param renderer 可选 WebGLRenderer，用于预上传贴图
   */
  public play(
    options: BookOpenTransitionOptions,
    selectedMesh: CardMesh | undefined,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    scene: THREE.Scene,
    onHideOtherCards: () => void,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    if (this.transitionState === 'opened') {
      this.playFromOpened(options.onComplete);
      return;
    }

    if (this.isTransitioning || !selectedMesh) {
      options.onComplete?.();
      return;
    }

    this.prepareCoverTransition(
      options,
      selectedMesh,
      plasticEdgeMat,
      themeMode,
      scene,
      onHideOtherCards,
      true,
      isNarrow,
      renderer
    );
  }

  /**
   * 平滑收起已展开的封面（支持展开动画中途任意时刻无缝反向收合）
   * @param selectedMesh 可选当前选中卡片网格（用于同步归位目标坐标与缩放）
   */
  public closeCover(selectedMesh?: CardMesh): void {
    if (this.transitionState !== 'opened' && this.transitionState !== 'opening') return;

    this.closeStartTime = performance.now();
    this.closeStartAssemblyPos.copy(this.bookAssembly?.position ?? this.bookStartPos);
    this.closeStartAssemblyScale = this.bookAssembly?.scale.x ?? this.openStartScale;
    this.closeStartAssemblyRotX = this.bookAssembly?.rotation.x ?? 0;
    this.closeStartAssemblyRotY = this.bookAssembly?.rotation.y ?? 0;

    // 优先归位到选中卡片最新的 DETAIL 目标位姿，确保窗口缩放后收合依然精准衔接
    if (selectedMesh && selectedMesh.targetPosition.lengthSq() > 0) {
      this.closeEndPos.copy(selectedMesh.targetPosition);
      this.closeEndScale = selectedMesh.targetScale || selectedMesh.scale.x || 1.0;
    } else {
      this.closeEndPos.copy(this.openStartPos);
      this.closeEndScale = this.openStartScale;
    }

    this.closeStartCoverAngle = this.bookFrontCoverPivot?.rotation.y ?? -Math.PI;
    this.closeStartCoverY = this.bookCoverGroup?.position.y ?? 0;
    this.closeStartInsideBrightness = this.bookRightInsideMat?.color.r ?? 1.0;
    this.closeStartReflectionOpacity =
      this.fadingReflectionMesh && this.fadingReflectionMesh.visible
        ? this.fadingReflectionCurrentOpacity
        : 0;
    this.narrowCloseInertiaStartTime = 0;

    // 规范化当前光盘 Z 轴旋转弧度至 (-π, π]，确保恢复动画以最短路径平滑旋回 0
    this.closeStartDiscRotZ = normalizeAngle(this.bookDiscMesh?.rotation.z ?? 0);
    this.closeStartDiscRotX = this.bookDiscMesh?.rotation.x ?? 0;
    this.closeStartDiscRotY = this.bookDiscMesh?.rotation.y ?? 0;
    this.closeStartDiscPos.copy(this.bookDiscMesh?.position ?? this.bookDiscRestPos);

    if (this.bookDiscShadowMesh) {
      const mat = this.bookDiscShadowMesh.material as THREE.MeshBasicMaterial;
      this.closeStartShadowOpacity = mat?.opacity ?? 0.22;
      this.closeStartShadowScale = this.bookDiscShadowMesh.scale.x;
    }

    if (this.bookDiscSheenMesh) {
      this.closeStartSheenRotZ = this.bookDiscSheenMesh.rotation.z;
      const sheenMat = this.bookDiscSheenMesh.material as THREE.MeshBasicMaterial;
      this.closeStartSheenOpacity = sheenMat?.opacity ?? 0.85;
    }

    this.clearClipHover();
    this.hoverEffect.stopHover();
    this.transitionState = 'closing';
  }

  // 捕获当前光盘与封面实时状态，无跳变切换进入飞向镜头的起飞阶段
  private enterFlyoutState(now: number, onComplete?: () => void): void {
    this.flyoutStartTime = now;
    this.flyoutStartCoverAngle = this.bookFrontCoverPivot?.rotation.y ?? -Math.PI;
    this.flyoutStartAssemblyRotX = this.bookAssembly?.rotation.x ?? 0;
    this.flyoutStartAssemblyRotY = this.bookAssembly?.rotation.y ?? 0;
    this.flyoutStartDiscPos.copy(this.bookDiscMesh?.position ?? this.bookDiscRestPos);
    this.flyoutStartDiscRotX = this.bookDiscMesh?.rotation.x ?? 0;
    this.flyoutStartDiscRotY = this.bookDiscMesh?.rotation.y ?? 0;
    this.flyoutStartDiscRotZ = this.bookDiscMesh?.rotation.z ?? this.hoverEffect.discRotation;

    if (this.bookDiscShadowMesh) {
      const shadowMat = this.bookDiscShadowMesh.material as THREE.MeshBasicMaterial;
      this.flyoutStartShadowOpacity = shadowMat?.opacity ?? 0.22;
    } else {
      this.flyoutStartShadowOpacity = 0.22;
    }

    if (onComplete) {
      this.bookOpenOnComplete = onComplete;
    }

    // 仅停止悬停逻辑而不重置网格，确保从实时悬停微倾抬升姿态无缝起飞
    this.clearClipHover();
    this.hoverEffect.stopHover();
    this.transitionState = 'flying_out';
  }

  /**
   * 从已展开停顿状态启动飞向镜头的后半段飞行动画并播放视频
   * @param onComplete 播放跳转回调
   */
  public playFromOpened(onComplete?: () => void): void {
    if (this.transitionState !== 'opened') {
      onComplete?.();
      return;
    }

    this.enterFlyoutState(performance.now(), onComplete);
  }

  // 获取当前是否正处于光盘拖拽旋转状态
  public get isDraggingDisc(): boolean {
    return this.hoverEffect.isDraggingDisc;
  }

  // 消耗拖拽旋转事件（防止触发点击播放）
  public consumeDiscDrag(): boolean {
    return this.hoverEffect.consumeDrag();
  }

  /**
   * 拖拽按下处理
   * @param raycaster Three.js 射线对象
   * @param camera 相机对象
   * @param clientX 屏幕 X 坐标
   * @param clientY 屏幕 Y 坐标
   * @param canvasRect 画布视口边界矩形
   */
  public handlePointerDown(
    raycaster: THREE.Raycaster,
    camera: THREE.Camera,
    clientX: number,
    clientY: number,
    canvasRect: DOMRect
  ): boolean {
    if (this.transitionState !== 'opened') return false;
    return this.hoverEffect.handlePointerDown(
      raycaster,
      camera,
      this.bookDiscMesh,
      clientX,
      clientY,
      canvasRect
    );
  }

  /**
   * 拖拽移动处理
   * @param raycaster Three.js 射线对象
   * @param camera 相机对象
   * @param clientX 屏幕 X 坐标
   * @param clientY 屏幕 Y 坐标
   * @param canvasRect 画布视口边界矩形
   */
  public handlePointerMoveDrag(
    raycaster: THREE.Raycaster,
    camera: THREE.Camera,
    clientX: number,
    clientY: number,
    canvasRect: DOMRect
  ): void {
    if (this.transitionState !== 'opened') return;
    this.hoverEffect.handlePointerMoveDrag(
      raycaster,
      camera,
      this.bookDiscMesh,
      clientX,
      clientY,
      canvasRect
    );
  }

  // 释放光盘拖拽
  public handlePointerUp(): void {
    this.hoverEffect.handlePointerUp();
  }

  // 清除左内页精选片段行悬停高亮状态
  public clearClipHover(): boolean {
    const hadHover = this.hoveredClipId !== null;
    this.hoveredClipId = null;
    if (this.clipHoverMesh) {
      this.clipHoverMesh.visible = false;
    }
    return hadHover;
  }

  /**
   * 检测射线是否命中左内页某一条精选片段的可点击热区
   * @param raycaster Three.js 射线对象
   */
  private hitTestLeftInsideClip(raycaster: THREE.Raycaster): LeftInsideClipHitRegion | null {
    if (
      this.transitionState !== 'opened' ||
      !this.bookFrontCoverMesh ||
      !this.bookFrontCoverPivot ||
      this.activeClipHitRegions.length === 0
    ) {
      return null;
    }

    // 仅在宽屏封面已翻开露出左内页时响应左页热区
    if (Math.abs(this.bookFrontCoverPivot.rotation.y) < Math.PI * 0.8) {
      return null;
    }

    const hits = raycaster.intersectObject(this.bookFrontCoverMesh, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    // 材质索引 5 为 BoxGeometry 的 -Z 面（翻开 -180° 后正面朝向相机的左内页）
    if (hit.face?.materialIndex !== 5 || !hit.uv) {
      return null;
    }

    const { width, height } = this.getPageLayout();
    const canvasX = hit.uv.x * width;
    const canvasY = (1 - hit.uv.y) * height;

    for (const region of this.activeClipHitRegions) {
      if (
        canvasX >= region.x &&
        canvasX <= region.x + region.width &&
        canvasY >= region.y &&
        canvasY <= region.y + region.height
      ) {
        return region;
      }
    }
    return null;
  }

  /**
   * 同步左内页片段行悬停高亮条的 3D 位置与显隐状态
   * @param region 当前命中的片段热区（未命中为 null）
   * @returns 悬停状态是否发生变化
   */
  private updateClipHoverHighlight(region: LeftInsideClipHitRegion | null): boolean {
    const nextId = region ? region.clip.id : null;
    const changed = nextId !== this.hoveredClipId;
    this.hoveredClipId = nextId;

    if (!this.clipHoverMesh) return changed;

    if (!region) {
      this.clipHoverMesh.visible = false;
      return changed;
    }

    const { width: canvasW, height: canvasH } = this.getPageLayout();
    const W = this.cardMetrics.cardWidth;
    const H = this.cardMetrics.cardHeight;
    const coverThickness = BOOK_ANIM_CONFIG.thickness;

    const centerX = region.x + region.width / 2;
    const centerY = region.y + region.height / 2;
    const localX = (0.5 - centerX / canvasW) * W;
    const localY = (0.5 - centerY / canvasH) * H;
    const localW = (region.width / canvasW) * W;
    const localH = (region.height / canvasH) * H;

    this.clipHoverMesh.position.set(localX, localY, -coverThickness / 2 - 0.0015);
    this.clipHoverMesh.scale.set(localW, localH, 1);
    this.clipHoverMesh.visible = true;
    return changed;
  }

  /**
   * 处理鼠标悬浮射线检测（同时检测光盘悬浮与左内页精选片段行悬浮）
   * @param raycaster Three.js 射线对象
   */
  public handlePointerMove(raycaster: THREE.Raycaster): BookPointerMoveResult {
    if (this.transitionState !== 'opened') {
      const clipChanged = this.clearClipHover();
      return { isOverDisc: false, isOverClip: false, hoverChanged: clipChanged };
    }

    const prevDiscHover = this.hoverEffect.hovered;
    const isOverDisc = this.hoverEffect.handlePointer(raycaster, this.bookDiscMesh);
    const clipRegion = isOverDisc ? null : this.hitTestLeftInsideClip(raycaster);
    const clipChanged = this.updateClipHoverHighlight(clipRegion);

    return {
      isOverDisc,
      isOverClip: Boolean(clipRegion),
      hoverChanged: prevDiscHover !== isOverDisc || clipChanged,
    };
  }

  /**
   * 处理点击测试交互分发（光盘 -> 播放影片，左页精选片段 -> 跳转片段流，其余封面区不关闭，外部空白 -> 合上封面）
   * @param raycaster Three.js 射线对象
   */
  public handleClick(raycaster: THREE.Raycaster): BookClickResult {
    if (this.transitionState !== 'opened') return { type: 'outside' };

    if (this.bookDiscMesh && this.bookDiscMesh.visible) {
      const discHits = raycaster.intersectObject(this.bookDiscMesh, false);
      if (discHits.length > 0) return { type: 'disc' };
    }

    const clipRegion = this.hitTestLeftInsideClip(raycaster);
    if (clipRegion) {
      return { type: 'clip', clip: clipRegion.clip };
    }

    if (this.bookAssembly) {
      const coverHits = raycaster.intersectObject(this.bookAssembly, true);
      if (coverHits.length > 0) return { type: 'cover' };
    }

    return { type: 'outside' };
  }

  /**
   * 逐帧更新 3D 书本翻开与飞碟飞行动画
   * @param now 当前时间戳
   * @param camera 相机对象
   * @param isNarrow 是否为窄屏模式
   * @param cardLerpSpeed 插值速度
   * @param selectedMesh 当前选中的卡片网格
   * @param scene Three.js 场景对象
   * @param frameScale 当前帧相对 60FPS 基准帧的倍率 (dt * 60)
   */
  private updateBookTransition(
    now: number,
    camera: THREE.PerspectiveCamera,
    isNarrow: boolean,
    cardLerpSpeed: number,
    selectedMesh: CardMesh | undefined,
    scene: THREE.Scene,
    frameScale = 1
  ): void {
    if (!this.bookAssembly || !this.bookFrontCoverPivot) return;

    const { wide, narrow, retreat } = BOOK_ANIM_CONFIG;
    const exitY = this.getNarrowExitY();
    const clearY = this.getNarrowClearY();
    const narrowOpenedZ = this.bookDiscRestPos.z + narrow.openedDiscLiftZ;

    // 1. 展开过程 (Phase 1)
    if (this.transitionState === 'opening') {
      if (this.openStartTime === 0) {
        this.openStartTime = now;
      }
      if (!this.isOpenTargetResolved) {
        const pose = this.computeOpenTargetPose(camera, selectedMesh, isNarrow);
        this.openTargetPos.copy(pose.position);
        this.openTargetScale = pose.scale;
        this.isOpenTargetResolved = true;
      }

      const openDuration = isNarrow
        ? this.isOpeningToPlay
          ? narrow.duration * narrow.slideOutRatio
          : narrow.openDuration
        : this.isOpeningToPlay
          ? wide.duration * wide.coverOpenRatio
          : wide.openDuration;
      const elapsed = now - this.openStartTime;
      const t = clamp(elapsed / openDuration, 0, 1);

      // 展开前 220ms 平滑淡出原卡片的地面倒影，消除瞬间闪消
      if (this.fadingReflectionMesh && this.fadingReflectionMesh.visible) {
        const fadeT = clamp(elapsed / 220, 0, 1);
        const fadeEase = easeNaturalOpen(fadeT);
        this.setFadingReflectionOpacity(this.fadingReflectionBaseOpacity * (1 - fadeEase));
        if (fadeT >= 1) {
          this.fadingReflectionMesh.visible = false;
        }
      }

      // 整体位姿（居中 + 自适应缩放）略早于翻页完全落定，形成「顺势托起 → 舒展落页」的层次感
      const poseEase = easeNaturalOpen(clamp(t * 1.12, 0, 1));
      const basePosX = THREE.MathUtils.lerp(this.openStartPos.x, this.openTargetPos.x, poseEase);
      const basePosY = THREE.MathUtils.lerp(this.openStartPos.y, this.openTargetPos.y, poseEase);
      const basePosZ = THREE.MathUtils.lerp(this.openStartPos.z, this.openTargetPos.z, poseEase);
      const currentScale = THREE.MathUtils.lerp(this.openStartScale, this.openTargetScale, poseEase);
      this.bookAssembly.scale.setScalar(currentScale);

      if (isNarrow) {
        this.bookFrontCoverPivot.rotation.y = 0;

        // 窄屏向下滑出：采用零初速柔和微过冲曲线（替代生硬弹射），直接播放时保持无回弹丝滑抽出
        const easeSlide = this.isOpeningToPlay
          ? easeInOutCubic(t)
          : easeSmoothOvershoot(t, narrow.slideOvershoot);
        const targetDiscY = THREE.MathUtils.lerp(this.bookDiscRestPos.y, exitY, easeSlide);

        // 仅在光盘上边缘完全离开封面底边后再柔和前浮，杜绝穿模
        let targetDiscZ = this.bookDiscRestPos.z;
        if (targetDiscY < clearY) {
          const clearRatio = clamp((clearY - targetDiscY) / Math.max(clearY - exitY, 0.1), 0, 1);
          targetDiscZ =
            this.bookDiscRestPos.z + easeNaturalOpen(clearRatio) * narrow.openedDiscLiftZ;
        }

        this.setDiscAndShadowPosition(this.bookDiscRestPos.x, targetDiscY, targetDiscZ);

        // 光盘抽出伴随自然手指微自旋与彩虹反光联动
        const discSpin = narrow.slideSpinAngle * easeSlide;
        if (this.bookDiscMesh) {
          this.bookDiscMesh.rotation.set(0, 0, discSpin);
        }
        if (this.bookDiscSheenMesh) {
          this.bookDiscSheenMesh.rotation.z = -discSpin;
        }

        // 整体轻微居中与抽出中段微小前倾呼应
        const poseWave = Math.sin(t * Math.PI);
        this.bookAssembly.position.set(basePosX, basePosY, basePosZ);
        this.bookAssembly.rotation.set(
          THREE.MathUtils.lerp(this.openStartRotX, 0, poseEase) + poseWave * narrow.openPoseTiltX,
          THREE.MathUtils.lerp(this.openStartRotY, 0, poseEase),
          0
        );

        // 光盘向下滑动到封面边缘时，给封面一个轻微向下的惯性位移然后平滑恢复
        const coverBottomEdge = -this.cardMetrics.cardHeight / 2;
        const discEdgeContactY = coverBottomEdge + this.getDiscRadius();
        if (this.narrowOpenInertiaStartTime === 0 && targetDiscY <= discEdgeContactY) {
          this.narrowOpenInertiaStartTime = now;
        }

        if (this.bookCoverGroup) {
          if (this.narrowOpenInertiaStartTime > 0) {
            const elapsedInertia = now - this.narrowOpenInertiaStartTime;
            const uInertia = clamp(elapsedInertia / narrow.openInertiaDuration, 0, 1);
            const pulse = smoothInertiaPulse(uInertia, 0.35);
            this.bookCoverGroup.position.y = -pulse * narrow.edgeInertiaOffset;
          } else {
            this.bookCoverGroup.position.y = 0;
          }
        }
      } else {
        if (this.bookCoverGroup) {
          this.bookCoverGroup.position.y = 0;
        }

        // 宽屏舒展翻开至 -180° (-π)，并同步驱动双页居中、3D 迎合微姿态、内页受光与光盘扫光
        const easeCover = easeNaturalOpen(t);
        const liftWave = Math.sin(Math.PI * easeCover);

        this.bookFrontCoverPivot.rotation.y = wide.coverOpenMaxAngle * easeCover;
        this.applyInsideBrightness(easeCover);

        this.bookAssembly.position.set(
          basePosX,
          basePosY,
          basePosZ + liftWave * wide.openLiftZ
        );
        this.bookAssembly.rotation.set(
          THREE.MathUtils.lerp(this.openStartRotX, 0, poseEase) + liftWave * wide.openPoseTiltX,
          THREE.MathUtils.lerp(this.openStartRotY, 0, poseEase) + liftWave * wide.openPoseTiltY,
          0
        );

        this.setDiscAndShadowPosition(
          this.bookDiscRestPos.x,
          this.bookDiscRestPos.y,
          this.bookDiscRestPos.z
        );

        // 封面掀开露出光盘时，一束柔和彩虹光斑随角度自然扫过盘面并精准落定至悬停基准态
        if (this.bookDiscSheenMesh) {
          const sheenProgress = easeNaturalOpen(clamp((easeCover - 0.22) / 0.78, 0, 1));
          this.bookDiscSheenMesh.rotation.z = THREE.MathUtils.lerp(
            wide.discSheenSweepAngle,
            0,
            sheenProgress
          );
          const sheenMat = this.bookDiscSheenMesh.material as THREE.MeshBasicMaterial;
          if (sheenMat) {
            sheenMat.opacity = THREE.MathUtils.lerp(0.45, 0.85, sheenProgress);
          }
        }
      }

      // 直接播放模式在宽屏翻开至 ~86% 时即顺势交接起飞，消除停顿感
      const readyToPlayOverlap =
        this.isOpeningToPlay && !isNarrow && t >= wide.playOverlapRatio;

      if (readyToPlayOverlap) {
        this.enterFlyoutState(now);
        return;
      }

      if (t >= 1) {
        if (this.bookCoverGroup) {
          this.bookCoverGroup.position.y = 0;
        }
        this.bookAssembly.position.copy(this.openTargetPos);
        this.bookAssembly.scale.setScalar(this.openTargetScale);
        this.bookAssembly.rotation.set(0, 0, 0);

        if (this.isOpeningToPlay) {
          this.enterFlyoutState(now);
        } else {
          if (isNarrow) {
            this.setDiscAndShadowPosition(this.bookDiscRestPos.x, exitY, narrowOpenedZ);
            if (this.bookDiscMesh) {
              this.bookDiscMesh.rotation.set(0, 0, narrow.slideSpinAngle);
            }
            if (this.bookDiscSheenMesh) {
              this.bookDiscSheenMesh.rotation.z = -narrow.slideSpinAngle;
            }
            this.hoverEffect.syncInitialRotation(narrow.slideSpinAngle);
          } else {
            this.bookFrontCoverPivot.rotation.y = wide.coverOpenMaxAngle;
            this.applyInsideBrightness(1);
            if (this.bookDiscSheenMesh) {
              this.bookDiscSheenMesh.rotation.z = 0;
              const sheenMat = this.bookDiscSheenMesh.material as THREE.MeshBasicMaterial;
              if (sheenMat) {
                sheenMat.opacity = 0.85;
              }
            }
            this.hoverEffect.syncInitialRotation(0);
          }
          this.transitionState = 'opened';
        }
      }
      return;
    }

    // 2. 停留在 180° 展开或窄屏滑出状态，执行鼠标悬浮 3D 抬起与微倾斜物理插值
    if (this.transitionState === 'opened') {
      if (this.bookCoverGroup) {
        this.bookCoverGroup.position.y = 0;
      }
      const restPos = isNarrow
        ? this.tempNarrowRestPos.set(this.bookDiscRestPos.x, exitY, narrowOpenedZ)
        : this.bookDiscRestPos;

      this.hoverEffect.update(
        this.bookDiscMesh,
        this.bookDiscShadowMesh,
        restPos,
        cardLerpSpeed * 1.2,
        this.bookDiscSheenMesh,
        frameScale
      );
      return;
    }

    // 3. 点击外部区域或 Esc 触发的反向收起动画
    if (this.transitionState === 'closing') {
      const closeDuration = isNarrow ? narrow.closeDuration : wide.closeDuration;
      const elapsed = now - this.closeStartTime;
      const t = clamp(elapsed / closeDuration, 0, 1);
      const ease = easeNaturalClose(t);

      // 装配体整体位置与缩放同步滑回 DETAIL 卡片原位
      const closePosX = THREE.MathUtils.lerp(
        this.closeStartAssemblyPos.x,
        this.closeEndPos.x,
        ease
      );
      const closePosY = THREE.MathUtils.lerp(
        this.closeStartAssemblyPos.y,
        this.closeEndPos.y,
        ease
      );
      const closePosZ = THREE.MathUtils.lerp(
        this.closeStartAssemblyPos.z,
        this.closeEndPos.z,
        ease
      );
      const closeScale = THREE.MathUtils.lerp(
        this.closeStartAssemblyScale,
        this.closeEndScale,
        ease
      );
      this.bookAssembly.scale.setScalar(closeScale);

      // 光盘自旋与微倾斜平滑复位到 0
      if (this.bookDiscMesh) {
        const targetRotZ = THREE.MathUtils.lerp(this.closeStartDiscRotZ, 0, ease);
        const targetRotX = THREE.MathUtils.lerp(this.closeStartDiscRotX, 0, ease);
        const targetRotY = THREE.MathUtils.lerp(this.closeStartDiscRotY, 0, ease);
        this.bookDiscMesh.rotation.set(targetRotX, targetRotY, targetRotZ);
        if (this.bookDiscSheenMesh) {
          this.bookDiscSheenMesh.rotation.z = THREE.MathUtils.lerp(
            this.closeStartSheenRotZ,
            isNarrow ? 0 : wide.discSheenSweepAngle,
            ease
          );
          const sheenMat = this.bookDiscSheenMesh.material as THREE.MeshBasicMaterial;
          if (sheenMat) {
            sheenMat.opacity = THREE.MathUtils.lerp(
              this.closeStartSheenOpacity,
              isNarrow ? 0.85 : 0.45,
              ease
            );
          }
        }
      }

      if (isNarrow) {
        const targetDiscY = THREE.MathUtils.lerp(
          this.closeStartDiscPos.y,
          this.bookDiscRestPos.y,
          ease
        );
        // 率先把光盘 Z 轴降回夹层平面，确保滑回封面内部时绝不穿模
        const zRetractEase = easeNaturalOpen(clamp(t / 0.35, 0, 1));
        const targetDiscZ = THREE.MathUtils.lerp(
          this.closeStartDiscPos.z,
          this.bookDiscRestPos.z,
          zRetractEase
        );

        this.setDiscAndShadowPosition(this.bookDiscRestPos.x, targetDiscY, targetDiscZ);
        this.bookAssembly.position.set(closePosX, closePosY, closePosZ);
        this.bookAssembly.rotation.set(
          THREE.MathUtils.lerp(this.closeStartAssemblyRotX, 0, ease),
          THREE.MathUtils.lerp(this.closeStartAssemblyRotY, 0, ease),
          0
        );

        // 光盘向上滑动接触封面边缘时，给封面一个轻微向上的位移然后平滑恢复
        const coverBottomEdge = -this.cardMetrics.cardHeight / 2;
        const discTouchEdgeY = coverBottomEdge - this.getDiscRadius();
        if (
          this.narrowCloseInertiaStartTime === 0 &&
          this.closeStartDiscPos.y < discTouchEdgeY + 0.1 &&
          targetDiscY >= discTouchEdgeY
        ) {
          this.narrowCloseInertiaStartTime = now;
        }

        if (this.bookCoverGroup) {
          let coverY = 0;
          if (this.narrowCloseInertiaStartTime > 0) {
            const elapsedInertia = now - this.narrowCloseInertiaStartTime;
            const uInertia = clamp(elapsedInertia / narrow.closeInertiaDuration, 0, 1);
            const pulse = smoothInertiaPulse(uInertia, 0.35);
            coverY = pulse * narrow.edgeInertiaOffset;
          }
          // 若收合前封面有残余位移（如展开中途被打断），平滑衰减并叠加冲量
          if (this.closeStartCoverY !== 0) {
            coverY += THREE.MathUtils.lerp(this.closeStartCoverY, 0, ease);
          }
          this.bookCoverGroup.position.y = coverY;
        }
      } else {
        if (this.bookCoverGroup) {
          this.bookCoverGroup.position.y = 0;
        }
        const targetAngle = THREE.MathUtils.lerp(this.closeStartCoverAngle, 0, ease);
        this.bookFrontCoverPivot.rotation.y = targetAngle;

        // 内页随合拢夹角平滑转暗，营造真实合盖阴影感
        const bright = THREE.MathUtils.lerp(
          this.closeStartInsideBrightness,
          wide.insideClosedBrightness,
          ease
        );
        if (this.bookLeftInsideMat) this.bookLeftInsideMat.color.setScalar(bright);
        if (this.bookRightInsideMat) this.bookRightInsideMat.color.setScalar(bright);

        // 收合中段叠加轻微柔和微姿并平滑归零
        const closeWave = Math.sin(Math.PI * t);
        this.bookAssembly.position.set(
          closePosX,
          closePosY,
          closePosZ + closeWave * wide.openLiftZ * 0.45
        );
        this.bookAssembly.rotation.set(
          THREE.MathUtils.lerp(this.closeStartAssemblyRotX, 0, ease) +
            closeWave * wide.openPoseTiltX * 0.45,
          THREE.MathUtils.lerp(this.closeStartAssemblyRotY, 0, ease) -
            closeWave * wide.openPoseTiltY * 0.45,
          0
        );

        const targetDiscZ = THREE.MathUtils.lerp(
          this.closeStartDiscPos.z,
          this.bookDiscRestPos.z,
          ease
        );
        this.setDiscAndShadowPosition(
          this.bookDiscRestPos.x,
          this.bookDiscRestPos.y,
          targetDiscZ
        );
      }

      // 收合尾声温柔淡入倒影（若展开初期即被打断则从残余不透明度直接平滑复原），无缝交接原卡片
      if (this.fadingReflectionMesh) {
        if (this.closeStartReflectionOpacity > 0.001) {
          this.fadingReflectionMesh.visible = true;
          this.fadingReflectionMesh.position.set(
            this.closeEndPos.x,
            this.closeEndPos.y -
              (this.cardMetrics.cardHeight + REFLECTION_CONFIG.gap) * this.closeEndScale,
            this.closeEndPos.z
          );
          this.fadingReflectionMesh.rotation.set(0, 0, 0);
          this.fadingReflectionMesh.scale.setScalar(this.closeEndScale);
          this.setFadingReflectionOpacity(
            THREE.MathUtils.lerp(
              this.closeStartReflectionOpacity,
              this.fadingReflectionBaseOpacity,
              ease
            )
          );
        } else if (t > 0.65) {
          const fadeInT = clamp((t - 0.65) / 0.35, 0, 1);
          this.fadingReflectionMesh.visible = true;
          this.fadingReflectionMesh.position.set(
            this.closeEndPos.x,
            this.closeEndPos.y -
              (this.cardMetrics.cardHeight + REFLECTION_CONFIG.gap) * this.closeEndScale,
            this.closeEndPos.z
          );
          this.fadingReflectionMesh.rotation.set(0, 0, 0);
          this.fadingReflectionMesh.scale.setScalar(this.closeEndScale);
          this.setFadingReflectionOpacity(
            this.fadingReflectionBaseOpacity * easeNaturalOpen(fadeInT)
          );
        }
      }

      // 柔和投影网格不透明度与缩放平滑复原
      if (this.bookDiscShadowMesh) {
        const shadowMat = this.bookDiscShadowMesh.material as THREE.MeshBasicMaterial;
        if (shadowMat) {
          shadowMat.opacity = THREE.MathUtils.lerp(this.closeStartShadowOpacity, 0.22, ease);
        }
        const s = THREE.MathUtils.lerp(this.closeStartShadowScale, 1.0, ease);
        this.bookDiscShadowMesh.scale.set(s, s, 1);
      }

      if (t >= 1) {
        if (this.bookCoverGroup) {
          this.bookCoverGroup.position.y = 0;
        }
        if (selectedMesh) {
          selectedMesh.position.copy(this.closeEndPos);
          selectedMesh.scale.setScalar(this.closeEndScale);
        }
        this.reset(selectedMesh, scene);
      }
      return;
    }

    // 4. 点击光盘或直接播放触发的 Phase 2：光盘从实时姿态旋转、放大飞向镜头，封面后撤渐隐
    if (this.transitionState === 'flying_out') {
      const flyoutZOffset = isNarrow ? narrow.discFlyoutZOffset : wide.discFlyoutZOffset;
      const targetWorldZ = this.bookAssembly.position.z + flyoutZOffset;
      const targetLocal = this.bookAssembly.worldToLocal(
        this.tempTargetLocal.set(0, camera.position.y, targetWorldZ)
      );

      const flyDuration = isNarrow
        ? narrow.duration * (1 - narrow.slideOutRatio)
        : wide.duration * (1 - wide.coverOpenRatio);
      const elapsed = now - this.flyoutStartTime;
      const p = clamp(elapsed / flyDuration, 0, 1);
      const easeFly = easeInOutCubic(p);

      // 若由直接播放连贯交接而来，在起飞前 22% 进度内把封面余角与书身微姿平滑补完归正
      const settleT = easeNaturalOpen(clamp(p / 0.22, 0, 1));
      this.bookAssembly.rotation.set(
        THREE.MathUtils.lerp(this.flyoutStartAssemblyRotX, 0, settleT),
        THREE.MathUtils.lerp(this.flyoutStartAssemblyRotY, 0, settleT),
        0
      );

      if (this.bookDiscShadowMesh) {
        const shadowMat = this.bookDiscShadowMesh.material as THREE.MeshBasicMaterial;
        if (shadowMat) {
          shadowMat.opacity = THREE.MathUtils.lerp(this.flyoutStartShadowOpacity, 0, p);
        }
      }

      if (isNarrow) {
        this.bookFrontCoverPivot.rotation.y = 0;
        if (this.bookDiscMesh) {
          const targetDiscX = THREE.MathUtils.lerp(
            this.flyoutStartDiscPos.x,
            targetLocal.x,
            easeFly
          );
          const targetDiscY = THREE.MathUtils.lerp(
            this.flyoutStartDiscPos.y,
            targetLocal.y,
            easeFly
          );
          const targetDiscZ = THREE.MathUtils.lerp(
            this.flyoutStartDiscPos.z,
            targetLocal.z,
            easeFly
          );

          const flightTilt = Math.sin(p * Math.PI);
          const targetDiscRotX =
            THREE.MathUtils.lerp(this.flyoutStartDiscRotX, 0, settleT) +
            flightTilt * narrow.flightTiltX;
          const targetDiscRotY =
            THREE.MathUtils.lerp(this.flyoutStartDiscRotY, 0, settleT) +
            flightTilt * narrow.flightTiltY;

          const targetDiscScale = THREE.MathUtils.lerp(1.0, narrow.discFlyoutScale, easeFly);
          const targetDiscRotZ = this.flyoutStartDiscRotZ - narrow.discSpinAngle * easeFly;

          this.bookDiscMesh.position.set(targetDiscX, targetDiscY, targetDiscZ);
          this.bookDiscMesh.rotation.set(targetDiscRotX, targetDiscRotY, targetDiscRotZ);
          this.bookDiscMesh.scale.set(targetDiscScale, targetDiscScale, targetDiscScale);
          if (this.bookDiscSheenMesh) {
            this.bookDiscSheenMesh.rotation.z = -targetDiscRotZ;
          }
        }
      } else {
        this.bookFrontCoverPivot.rotation.y = THREE.MathUtils.lerp(
          this.flyoutStartCoverAngle,
          wide.coverOpenMaxAngle,
          settleT
        );
        this.applyInsideBrightness(1);

        if (this.bookDiscMesh) {
          const detachCurve = 28.935 * p * p * (1 - p) * (1 - p) * (1 - p);
          const detachRight =
            (detachCurve * wide.discDetachRightOffset) / this.bookAssembly.scale.x;
          const targetDiscX =
            THREE.MathUtils.lerp(this.flyoutStartDiscPos.x, targetLocal.x, easeFly) + detachRight;
          const targetDiscY = THREE.MathUtils.lerp(
            this.flyoutStartDiscPos.y,
            targetLocal.y,
            easeFly
          );

          const liftZ =
            Math.sin(Math.min(1, p * 2) * Math.PI * 0.5) *
            (wide.discDetachLiftZ / this.bookAssembly.scale.z);
          const targetDiscZ =
            THREE.MathUtils.lerp(this.flyoutStartDiscPos.z, targetLocal.z, easeFly) + liftZ;

          const targetDiscScale = THREE.MathUtils.lerp(1.0, wide.discFlyoutScale, easeFly);
          const targetDiscRotZ = this.flyoutStartDiscRotZ - wide.discSpinAngle * easeFly;

          const flightTilt = Math.sin(p * Math.PI);
          const targetDiscRotX =
            THREE.MathUtils.lerp(this.flyoutStartDiscRotX, 0, settleT) +
            flightTilt * wide.flightTiltX;
          const targetDiscRotY =
            THREE.MathUtils.lerp(this.flyoutStartDiscRotY, 0, settleT) +
            flightTilt * wide.flightTiltY;

          this.bookDiscMesh.position.set(targetDiscX, targetDiscY, targetDiscZ);
          this.bookDiscMesh.rotation.set(targetDiscRotX, targetDiscRotY, targetDiscRotZ);
          this.bookDiscMesh.scale.set(targetDiscScale, targetDiscScale, targetDiscScale);
          if (this.bookDiscSheenMesh) {
            this.bookDiscSheenMesh.rotation.z = -targetDiscRotZ;
          }
        }
      }

      // 封面后撤与渐隐
      if (this.bookCoverGroup) {
        let retreatZ = 0;
        if (p > retreat.startRatio) {
          const pRetreat = clamp((p - retreat.startRatio) / (1 - retreat.startRatio), 0, 1);
          retreatZ = (retreat.distance / this.bookAssembly.scale.z) * easeInOutCubic(pRetreat);
        }
        this.bookCoverGroup.position.z = -retreatZ;

        let coverOpacity = 1.0;
        if (p > retreat.fadeStartRatio) {
          const pFade = clamp((p - retreat.fadeStartRatio) / (1 - retreat.fadeStartRatio), 0, 1);
          coverOpacity = THREE.MathUtils.lerp(1.0, retreat.minOpacity, easeInOutCubic(pFade));
        }
        this.bookCoverMaterials.forEach((mat) => {
          mat.opacity = coverOpacity;
        });
      }

      // 达到 98% 进度触发外部播放交接
      if (p >= 0.98 && this.bookOpenOnComplete) {
        const cb = this.bookOpenOnComplete;
        this.bookOpenOnComplete = undefined;
        cb();
      }
    }
  }

  /**
   * 逐帧更新播放前封面从背面翻转回正面的过渡动画
   * @param now 当前时间戳
   * @param cardLerpSpeed 插值速度
   * @param plasticEdgeMat 塑料材质
   * @param themeMode 主题模式
   * @param scene 场景
   * @param onHideOtherCards 隐藏背景卡片回调
   * @param isNarrow 是否为窄屏模式
   * @param renderer 可选 WebGLRenderer，用于预上传贴图
   */
  private updatePreFlipTransition(
    now: number,
    cardLerpSpeed: number,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    scene: THREE.Scene,
    onHideOtherCards: () => void,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    const selectedMesh = this.preFlipSelectedMesh;
    if (!selectedMesh) {
      this.transitionState = 'idle';
      this.preFlipOptions = null;
      return;
    }

    const elapsed = now - this.preFlipStartTime;
    const t = clamp(elapsed / this.preFlipDuration, 0, 1);
    const ease = easeNaturalOpen(t);

    selectedMesh.rotation.y = THREE.MathUtils.lerp(this.preFlipStartRotY, 0, ease);
    selectedMesh.rotation.x = THREE.MathUtils.lerp(this.preFlipStartRotX, 0, ease);

    selectedMesh.position.x +=
      (selectedMesh.targetPosition.x - selectedMesh.position.x) * cardLerpSpeed;
    selectedMesh.position.y +=
      (selectedMesh.targetPosition.y - selectedMesh.position.y) * cardLerpSpeed;
    selectedMesh.position.z +=
      (selectedMesh.targetPosition.z - selectedMesh.position.z) * cardLerpSpeed;

    const nextScale =
      selectedMesh.scale.x + (selectedMesh.targetScale - selectedMesh.scale.x) * cardLerpSpeed;
    selectedMesh.scale.setScalar(nextScale);

    if (t >= 1) {
      selectedMesh.rotation.set(0, 0, 0);
      selectedMesh.targetRotationY = 0;
      selectedMesh.targetRotationX = 0;

      const opts = this.preFlipOptions;
      this.preFlipOptions = null;
      this.preFlipSelectedMesh = null;
      if (opts) {
        this.startAssemblyAndOpen(
          opts,
          selectedMesh,
          plasticEdgeMat,
          themeMode,
          scene,
          onHideOtherCards,
          isNarrow,
          renderer
        );
      }
    }
  }

  /**
   * 逐帧动画更新驱动
   * @param now 当前时间戳
   * @param camera 透视相机
   * @param isNarrow 是否为窄屏
   * @param cardLerpSpeed 卡片插值速度
   * @param plasticEdgeMat 塑料材质
   * @param themeMode 主题模式
   * @param scene 场景对象
   * @param selectedMesh 当前选中的卡片网格
   * @param onHideOtherCards 隐藏背景卡片回调
   * @param renderer 可选 WebGLRenderer，用于预上传贴图
   * @param frameScale 当前帧相对 60FPS 基准帧的倍率 (dt * 60)
   */
  public update(
    now: number,
    camera: THREE.PerspectiveCamera,
    isNarrow: boolean,
    cardLerpSpeed: number,
    plasticEdgeMat: THREE.Material,
    themeMode: ThemeMode,
    scene: THREE.Scene,
    selectedMesh: CardMesh | undefined,
    onHideOtherCards: () => void,
    renderer?: THREE.WebGLRenderer,
    frameScale = 1
  ): void {
    if (this.transitionState === 'idle') return;

    if (this.transitionState === 'pre_flipping') {
      this.updatePreFlipTransition(
        now,
        cardLerpSpeed,
        plasticEdgeMat,
        themeMode,
        scene,
        onHideOtherCards,
        isNarrow,
        renderer
      );
    } else {
      this.updateBookTransition(
        now,
        camera,
        isNarrow,
        cardLerpSpeed,
        selectedMesh,
        scene,
        frameScale
      );
    }
  }

  /**
   * 响应视口或容器尺寸变化，同步装配体居中位姿、比例、断点内页懒加载与对齐
   * @param camera 透视相机
   * @param selectedMesh 当前选中的卡片网格
   * @param isNarrow 是否为窄屏模式
   * @param renderer 可选 WebGLRenderer，用于窄屏切宽屏时懒加载内页贴图
   */
  public onResize(
    camera: THREE.PerspectiveCamera,
    selectedMesh: CardMesh | undefined,
    isNarrow: boolean,
    renderer?: THREE.WebGLRenderer
  ): void {
    if (!this.bookAssembly || !selectedMesh) return;

    // 若从窄屏展开态拖拽至宽屏，按需补全左右内页贴图
    if (
      !isNarrow &&
      this.activeMovie &&
      (!this.bookLeftInsideMat?.map || !this.bookRightInsideMat?.map)
    ) {
      const { leftTex, rightTex } = this.ensureBookTextures(
        this.activeMovie,
        this.activeFrontImage,
        this.activeThemeMode,
        true,
        renderer
      );
      if (this.bookLeftInsideMat && leftTex) {
        this.bookLeftInsideMat.map = leftTex;
        this.bookLeftInsideMat.color.setHex(0xffffff);
        this.bookLeftInsideMat.needsUpdate = true;
      }
      if (this.bookRightInsideMat && rightTex) {
        this.bookRightInsideMat.map = rightTex;
        this.bookRightInsideMat.color.setHex(0xffffff);
        this.bookRightInsideMat.needsUpdate = true;
      }
    }

    const pose = this.computeOpenTargetPose(camera, selectedMesh, isNarrow);
    this.openTargetPos.copy(pose.position);
    this.openTargetScale = pose.scale;
    this.isOpenTargetResolved = true;

    if (this.transitionState === 'closing') {
      this.closeEndPos.copy(selectedMesh.targetPosition);
      this.closeEndScale = selectedMesh.targetScale || selectedMesh.scale.x || 1.0;
    }

    if (this.bookCoverGroup) {
      this.bookCoverGroup.position.y = 0;
    }

    if (this.transitionState === 'opened') {
      this.bookAssembly.position.copy(pose.position);
      this.bookAssembly.scale.setScalar(pose.scale);
      this.bookAssembly.rotation.set(0, 0, 0);

      const exitY = this.getNarrowExitY();
      const narrowOpenedZ = this.bookDiscRestPos.z + BOOK_ANIM_CONFIG.narrow.openedDiscLiftZ;
      if (isNarrow) {
        if (this.bookFrontCoverPivot) {
          this.bookFrontCoverPivot.rotation.y = 0;
        }
        this.setDiscAndShadowPosition(0, exitY, narrowOpenedZ);
      } else {
        if (this.bookFrontCoverPivot) {
          this.bookFrontCoverPivot.rotation.y = BOOK_ANIM_CONFIG.wide.coverOpenMaxAngle;
        }
        this.applyInsideBrightness(1);
        this.setDiscAndShadowPosition(
          this.bookDiscRestPos.x,
          this.bookDiscRestPos.y,
          this.bookDiscRestPos.z
        );
      }
    }
  }

  /**
   * 重置书本翻开展开状态，安全卸载 3D 装配体并深度释放动态材质资源（保留影片贴图缓存复用）
   * @param selectedMesh 当前选中的卡片
   * @param scene Three.js 场景对象
   */
  public reset(selectedMesh: CardMesh | undefined, scene: THREE.Scene): void {
    const wasActive = this.transitionState !== 'idle';
    this.transitionState = 'idle';
    this.isOpeningToPlay = false;
    this.isOpenTargetResolved = false;
    this.flyoutStartDiscRotZ = 0;
    this.flyoutStartDiscRotX = 0;
    this.flyoutStartDiscRotY = 0;
    this.narrowOpenInertiaStartTime = 0;
    this.narrowCloseInertiaStartTime = 0;
    this.closeStartCoverY = 0;
    this.preFlipOptions = null;
    this.preFlipSelectedMesh = null;
    this.bookOpenOnComplete = undefined;
    this.activeMovie = null;
    this.activeFrontImage = undefined;
    this.activeClipHitRegions = [];
    this.hoveredClipId = null;

    this.restoreReflection(scene);

    this.hoverEffect.reset(
      this.bookDiscMesh,
      this.bookDiscShadowMesh,
      this.bookDiscRestPos,
      this.bookDiscSheenMesh
    );

    if (this.bookAssembly) {
      scene.remove(this.bookAssembly);
      this.bookAssembly = null;
      this.bookFrontCoverPivot = null;
      this.bookFrontCoverMesh = null;
      this.clipHoverMesh = null;
      this.clipHoverMat = null;
      this.bookCoverGroup = null;
      this.bookEdgeMat = null;
      this.bookLeftInsideMat = null;
      this.bookRightInsideMat = null;
      this.bookDiscMesh = null;
      this.bookDiscSheenMesh = null;
      this.bookDiscShadowMesh = null;
    }
    this.bookCoverMaterials = [];

    this.bookCreatedMaterials.forEach((m) => m.dispose());
    this.bookCreatedMaterials = [];

    if (selectedMesh) {
      selectedMesh.visible = true;
      if (selectedMesh.reflectionMesh) {
        selectedMesh.reflectionMesh.visible = true;
      }
    }

    if (wasActive) {
      this.onCoverStateChange?.(false);
    }
  }

  /**
   * 完全销毁管理器并释放持久化缓存的静态几何体与全部贴图
   * @param scene Three.js 场景对象
   */
  public destroy(scene: THREE.Scene): void {
    this.reset(undefined, scene);
    this.invalidateTextureCache();
    this.onCoverStateChange = undefined;

    this.sharedTrayGeo?.dispose();
    this.sharedTrayGeo = null;
    this.sharedCoverGeo?.dispose();
    this.sharedCoverGeo = null;
    this.sharedDiscGeo?.dispose();
    this.sharedDiscGeo = null;
    this.sharedShadowGeo?.dispose();
    this.sharedShadowGeo = null;
    this.sharedClipHoverGeo?.dispose();
    this.sharedClipHoverGeo = null;
    this.sharedDiscSheenTex?.dispose();
    this.sharedDiscSheenTex = null;
    this.sharedDiscShadowTex?.dispose();
    this.sharedDiscShadowTex = null;
    this.sharedClipHoverTex?.dispose();
    this.sharedClipHoverTex = null;
  }
}
