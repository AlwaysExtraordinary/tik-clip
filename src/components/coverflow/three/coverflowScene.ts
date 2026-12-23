/**
 * @file coverflowScene.ts
 * @description 3D Coverflow 渲染引擎核心调度器
 * 负责 WebGL 渲染管线生命周期、透视相机动态推拉与自适应、卡片三维流式布局算法（正面/斜角/侧面/单张聚焦）、
 * 统一触控与鼠标拖拽/滚轮切卡事件分发、边界弹性回弹模拟及 60FPS 渲染循环总协调。
 */

import * as THREE from 'three';
import { Clip } from '@/types/clip';
import { CoverAspectRatio } from '@/types/settings';
import { Video } from '@/types/video';
import {
  CoverflowCardMetrics,
  DEFAULT_COVER_ASPECT_RATIO,
  getCoverflowCardMetrics,
  isSameCoverAspectRatio,
  normalizeCoverAspectRatio,
} from '@/utils/coverAspectRatio';
import { CoverflowMovie, VIEW_STATES, ViewMode, ViewState } from '../types';
import { BookTransitionManager } from './bookTransitionManager';
import { CardManager } from './cardManager';
import {
  BOUNCE_CONFIG,
  CAMERA_CONFIG,
  LERP_CONFIG,
  SCROLL_CONFIG,
  THEME_CONFIG,
  WHEEL_CONFIG,
} from './config';
import { getFrameLerpFactor } from './mathUtils';
import {
  BookOpenTransitionOptions,
  CardMesh,
  CoverflowThemeColors,
  ThemeMode,
  TransitionDirection,
} from './types';

// 导出供外部组件引用的选项接口与卡片类型
export type { BookOpenTransitionOptions, CardMesh };

/**
 * 3D Coverflow 渲染引擎核心调度器
 * 负责 Three.js 场景构建、相机视角、卡片流式布局、惯性滚动与状态流转
 */
export class CoverflowScene {
  private canvas: HTMLCanvasElement;
  private onMovieChange?: (movie: CoverflowMovie | null, index: number, total: number) => void;
  private onStateChange?: (state: ViewState) => void;
  private onPlayVideo?: (videoId: string) => void;
  private onPlayClip?: (videoId: string, clip: Clip) => void;
  private onCoverOpenChange?: (isOpen: boolean) => void;
  private onScrollProgress?: (scrollOffset: number) => void;
  private currentLoadSession = 0;

  // Three.js 核心对象
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private renderer!: THREE.WebGLRenderer;
  private raycaster!: THREE.Raycaster;
  private mouse!: THREE.Vector2;

  // 子系统管理器
  private cardManager: CardManager;
  private bookTransitionManager: BookTransitionManager;
  private cardMetrics: CoverflowCardMetrics = getCoverflowCardMetrics(DEFAULT_COVER_ASPECT_RATIO);

  // 主题与场景背景色
  private bgColorDark = new THREE.Color(THEME_CONFIG.bgColorDark);
  private bgColorLight = new THREE.Color(THEME_CONFIG.bgColorLight);
  private currentBgColor = new THREE.Color(THEME_CONFIG.bgColorDark);
  private isTransparentBackground = false;
  private currentThemeMode: ThemeMode = 'dark';
  private continuousScrollOffset = 0;
  private lastEmittedScrollOffset = Number.NaN;

  // 状态与布局
  private state: ViewState = VIEW_STATES.LIST;
  private selectedIndex = 0;
  private scrollIndex = 0;
  private targetScrollIndex = 0;
  private scrollVelocity = 0;
  private isFlipped = false;
  private listViewMode: ViewMode = 'front';
  private transitionDirection: TransitionDirection = null;
  private showPreview = true;
  private loopScroll = false;
  private blurCovers = false;
  private latestRequestedMovies: CoverflowMovie[] = [];
  // 循环自动滚动速度缓动系数 (0 为完全静止，1 为全速滚动)
  private autoScrollSpeedFactor = 0;
  // 无预览模式下记录进入 DETAIL 前的列表滚动位置与初始卡片索引
  private savedListScrollIndex: number | null = null;
  private initialDetailIndex: number | null = null;
  // 循环滚动无缝跨界判定状态
  private lastLayoutState: ViewState = VIEW_STATES.LIST;
  private wasLoopScrollActive = false;
  private lastLoopWorldWidth = 0;
  private lastLoopPeriod = 0;
  private lastLoopReference = 0;

  // 边界弹性回弹状态 (物理弹簧阻尼模型)
  private boundaryBounceOffset = 0;
  private boundaryBounceVelocity = 0;

  // 交互控制量
  private isDragging = false;
  private startX = 0;
  private dragStartScroll = 0;
  private listDragDistance = 0;
  private activePointerId: number | null = null;
  private isPointerOnCanvas = false;
  private isHoveringCover = false;
  private lastPointerClientX = 0;
  private lastPointerClientY = 0;

  private isZoomDragging = false;
  private zoomDragStartX = 0;
  private zoomDragStartY = 0;
  private zoomDragStartRotY = 0;
  private zoomDragStartRotX = 0;
  private zoomDragDistance = 0;

  // 鼠标滚轮与触控板分流状态
  private wheelAccumulator = 0;
  private lastWheelTime = 0;
  private lastWheelStepTime = 0;
  private lastWheelEventTime = 0;
  private wheelGestureAxis: 'x' | 'y' | null = null;
  private lastTrackpadScrollTime = 0;
  private trackpadStepAccumulator = 0;
  private lastTrackpadStepTime = 0;
  private lastTrackpadStepTriggerTime = 0;
  private trackpadStepLocked = false;
  private trackpadStepDirection = 0;
  private trackpadMinTailDelta = Infinity;

  // 动画与生命周期
  private animId: number | null = null;
  private prewarmTimerId: number | null = null;
  private prewarmIdleId: number | null = null;
  private lastFrameTime: number | null = null;
  private needsRender = true;
  private isDestroyed = false;
  private isPaused = false;
  private isMobile = false;
  private cameraTargetZ: number = CAMERA_CONFIG.baseZ;
  private currentDetailTargetX = 0.9;

  // 布局尺寸与零分配复用缓存
  private cachedCanvasRect: DOMRect | null = null;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private currentCursor = 'default';
  private visibleMeshesScratch: CardMesh[] = [];

  // 事件解绑句柄
  private boundAnimate: () => void;
  private boundOnResize: () => void;
  private boundOnWheel: (e: WheelEvent) => void;
  private boundOnPointerDown: (e: PointerEvent) => void;
  private boundOnPointerMove: (e: PointerEvent) => void;
  private boundOnPointerUp: (e: PointerEvent) => void;
  private boundOnPointerLeave: () => void;
  private boundOnClick: (e: MouseEvent) => void;

  /**
   * 构造函数：初始化场景、相机、子系统与事件监听
   * @param canvasElement WebGL Canvas 元素
   * @param onMovieChange 选中视频变更回调
   * @param onStateChange 视图状态变更回调
   * @param onPlayVideo 播放视频回调
   * @param onCoverOpenChange 封面展开状态变更回调
   * @param onPlayClip 播放精选片段回调
   * @param onScrollProgress 连续滚动位移变更回调（用于驱动背景视差，休眠期零触发）
   */
  constructor(
    canvasElement: HTMLCanvasElement,
    onMovieChange?: (movie: CoverflowMovie | null, index: number, total: number) => void,
    onStateChange?: (state: ViewState) => void,
    onPlayVideo?: (videoId: string) => void,
    onCoverOpenChange?: (isOpen: boolean) => void,
    onPlayClip?: (videoId: string, clip: Clip) => void,
    onScrollProgress?: (scrollOffset: number) => void
  ) {
    this.canvas = canvasElement;
    this.onMovieChange = onMovieChange;
    this.onStateChange = onStateChange;
    this.onPlayVideo = onPlayVideo;
    this.onCoverOpenChange = onCoverOpenChange;
    this.onPlayClip = onPlayClip;
    this.onScrollProgress = onScrollProgress;

    this.cardManager = new CardManager(this.cardMetrics);
    this.bookTransitionManager = new BookTransitionManager();
    this.bookTransitionManager.onCoverStateChange = (isOpen) => {
      this.onCoverOpenChange?.(isOpen);
    };

    this.boundAnimate = this.animate.bind(this);
    this.boundOnResize = this.onResize.bind(this);
    this.boundOnWheel = this.onWheel.bind(this);
    this.boundOnPointerDown = this.onPointerDown.bind(this);
    this.boundOnPointerMove = this.onPointerMove.bind(this);
    this.boundOnPointerUp = this.onPointerRelease.bind(this);
    this.boundOnPointerLeave = this.onPointerLeave.bind(this);
    this.boundOnClick = this.onClick.bind(this);

    this.initThree();
    this.initEvents();
    this.requestRender();

    this.onStateChange?.(this.state);
  }

  // 请求渲染下一帧（若当前处于休眠状态则立即唤醒 rAF 循环，同时中止后台空闲预热以避免抢占动画帧）
  private requestRender(): void {
    this.cancelBookPrewarm();
    this.needsRender = true;
    if (!this.isDestroyed && !this.isPaused && this.animId === null) {
      this.lastFrameTime = null;
      this.animId = requestAnimationFrame(this.boundAnimate);
    }
  }

  // 刷新并缓存画布与父容器尺寸矩形，避免动画/交互热路径重复触发布局重排
  private refreshCanvasRect(): DOMRect {
    const rect = this.canvas.getBoundingClientRect();
    this.cachedCanvasRect = rect;
    const parent = this.canvas.parentElement;
    const parentRect = parent ? parent.getBoundingClientRect() : rect;
    this.viewportWidth = parentRect.width || rect.width || window.innerWidth;
    this.viewportHeight = parentRect.height || rect.height || window.innerHeight;
    return rect;
  }

  // 节流更新画布鼠标光标样式，跳过无变化的 DOM 属性写入
  private setCanvasCursor(cursor: string): void {
    if (this.currentCursor !== cursor) {
      this.currentCursor = cursor;
      this.canvas.style.cursor = cursor;
    }
  }

  // 复用临时数组收集当前可见卡片网格，避免每次射线检测分配新数组
  private collectVisibleMeshes(): CardMesh[] {
    const meshes = this.cardManager.getCardMeshes();
    const visible = this.visibleMeshesScratch;
    visible.length = 0;
    for (let i = 0; i < meshes.length; i++) {
      if (meshes[i].visible) {
        visible.push(meshes[i]);
      }
    }
    return visible;
  }

  // 初始化 Three.js 场景、相机与渲染器
  private initThree(): void {
    this.scene = new THREE.Scene();
    this.scene.background = this.bgColorDark.clone();

    const rect = this.refreshCanvasRect();
    const width = rect.width || window.innerWidth;
    const height = rect.height || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(CAMERA_CONFIG.fov, width / height, 0.1, 100);
    this.camera.position.set(0, 0.2, CAMERA_CONFIG.baseZ);
    this.cameraTargetZ = CAMERA_CONFIG.baseZ;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.applySceneBackground();

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
  }

  // 应用场景背景模式（纯色模式写入不透明背景色；创意背景模式清空为透明画布以透出底层背景）
  private applySceneBackground(): void {
    if (!this.scene || !this.renderer) return;
    if (this.isTransparentBackground) {
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    } else {
      this.scene.background = this.currentBgColor;
      this.renderer.setClearColor(this.currentBgColor, 1);
    }
  }

  /**
   * 切换画布是否透明以透出下层创意背景
   * @param transparent 是否启用透明 WebGL 背景
   */
  public setTransparentBackground(transparent: boolean): void {
    if (this.isTransparentBackground === transparent) return;
    this.isTransparentBackground = transparent;
    this.applySceneBackground();
    this.requestRender();
  }

  /**
   * 获取指定影片已缓存的正面封面纹理画布（用于背景氛围取色，零额外网络/解码开销）
   * @param movieId 影片唯一标识
   */
  public getCardFrontImage(movieId: string): HTMLCanvasElement | undefined {
    const mesh = this.cardManager.getCachedMesh(movieId);
    if (!mesh || !Array.isArray(mesh.material)) return undefined;
    const frontMat = mesh.material[4] as THREE.MeshBasicMaterial | undefined;
    const image = frontMat?.map?.image;
    return image instanceof HTMLCanvasElement ? image : undefined;
  }

  // 仅当滚动偏移产生可见变化时通知外部背景视差层，静止休眠期间零开销
  private emitScrollProgress(): void {
    if (!this.onScrollProgress) return;
    if (
      Number.isNaN(this.lastEmittedScrollOffset) ||
      Math.abs(this.continuousScrollOffset - this.lastEmittedScrollOffset) > 0.0005
    ) {
      this.lastEmittedScrollOffset = this.continuousScrollOffset;
      this.onScrollProgress(this.continuousScrollOffset);
    }
  }

  /**
   * 切换亮色/暗色主题及色板配色，同步场景背景色与材质
   * @param themeMode 主题模式
   * @param customColors 可选的主题背景色与塑料边缘色
   */
  public setTheme(themeMode: ThemeMode, customColors?: CoverflowThemeColors): void {
    this.currentThemeMode = themeMode;
    const isDark = themeMode === 'dark';
    const targetBg = customColors?.background
      ? new THREE.Color(customColors.background)
      : isDark
        ? this.bgColorDark.clone()
        : this.bgColorLight.clone();

    this.currentBgColor = targetBg;
    this.applySceneBackground();
    this.cardManager.setTheme(themeMode, customColors?.plasticEdge);
    this.bookTransitionManager.setTheme(themeMode, this.isNarrowLayout(), this.renderer);
    this.requestRender();
  }

  /**
   * 设置列表视图模式：front（0° 正面）、angled（56° 斜角）或 vertical（90° 侧面）
   * @param mode 视图模式
   */
  public setListViewMode(mode: ViewMode): void {
    this.listViewMode = mode;
    this.lastTrackpadScrollTime = 0;
    if (this.state !== VIEW_STATES.LIST) {
      this.setState(VIEW_STATES.LIST);
    } else {
      this.updateCardPositions();
      this.requestRender();
    }
  }

  /**
   * 设置是否开启封面流展示预览模式
   * @param show 是否开启预览
   */
  public setShowPreview(show: boolean): void {
    this.showPreview = show;
  }

  /**
   * 更新自定义封面比例配置，重建 3D 卡片几何体与纹理并刷新布局
   * @param ratio 自定义封面比例配置
   */
  public setCoverAspectRatio(ratio: CoverAspectRatio): void {
    const normalized = normalizeCoverAspectRatio(ratio);
    if (isSameCoverAspectRatio(this.cardMetrics.aspectRatio, normalized)) {
      return;
    }

    const nextMetrics = getCoverflowCardMetrics(normalized);
    const existingMovies =
      this.cardManager.getMovies().length > 0
        ? [...this.cardManager.getMovies()]
        : [...this.latestRequestedMovies];
    const preservedIndex = this.selectedIndex;
    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];

    this.cancelBookPrewarm();
    this.cardMetrics = nextMetrics;
    this.bookTransitionManager.setCardMetrics(nextMetrics, selectedMesh, this.scene);
    this.cardManager.setCardMetrics(nextMetrics);

    if (existingMovies.length > 0) {
      void this.rebuildMovies(existingMovies, preservedIndex);
    } else {
      this.requestRender();
    }
  }

  /**
   * 切换封面模糊模式，清空已有贴图缓存并重建全部 3D 卡片纹理
   * @param enabled 是否开启模糊封面
   */
  public setBlurCovers(enabled: boolean): void {
    if (this.blurCovers === enabled) return;
    this.blurCovers = enabled;

    const existingMovies =
      this.cardManager.getMovies().length > 0
        ? [...this.cardManager.getMovies()]
        : [...this.latestRequestedMovies];
    const preservedIndex = this.selectedIndex;
    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];

    this.cancelBookPrewarm();
    if (this.bookTransitionManager.isCoverOpen || this.bookTransitionManager.isTransitioning) {
      this.bookTransitionManager.reset(selectedMesh, this.scene);
    }
    this.bookTransitionManager.invalidateTextureCache();
    this.cardManager.setBlurCovers(enabled);

    if (existingMovies.length > 0) {
      void this.rebuildMovies(existingMovies, preservedIndex);
    } else {
      this.requestRender();
    }
  }

  /**
   * 按最新卡片比例或模糊配置重建当前已加载电影列表的 3D 网格与纹理，并尽量保持当前选中项与视图状态
   * @param movieList 当前电影数据列表
   * @param preservedIndex 需保持的选中索引
   */
  private async rebuildMovies(
    movieList: CoverflowMovie[],
    preservedIndex: number
  ): Promise<void> {
    const sessionId = ++this.currentLoadSession;
    const meshes: (CardMesh | null)[] = new Array(movieList.length);
    const newlyCreatedMeshes: CardMesh[] = [];
    const BATCH_SIZE = 6;

    for (let i = 0; i < movieList.length; i += BATCH_SIZE) {
      if (this.isDestroyed || this.currentLoadSession !== sessionId) {
        this.cardManager.disposeMeshList(newlyCreatedMeshes);
        return;
      }

      const batch = movieList.slice(i, i + BATCH_SIZE);
      const batchMeshes = await Promise.all(
        batch.map((movie, batchOffset) =>
          this.cardManager.createAndCacheCardMesh(movie, i + batchOffset)
        )
      );

      if (this.isDestroyed || this.currentLoadSession !== sessionId) {
        this.cardManager.disposeMeshList(newlyCreatedMeshes);
        this.cardManager.disposeMeshList(batchMeshes.filter(Boolean) as CardMesh[]);
        return;
      }

      batchMeshes.forEach((mesh, batchIdx) => {
        if (mesh) {
          meshes[i + batchIdx] = mesh;
          newlyCreatedMeshes.push(mesh);
        }
      });
    }

    if (this.isDestroyed || this.currentLoadSession !== sessionId) {
      this.cardManager.disposeMeshList(newlyCreatedMeshes);
      return;
    }

    const finalMeshes: CardMesh[] = [];
    const finalMovies: CoverflowMovie[] = [];
    meshes.forEach((mesh, idx) => {
      if (mesh) {
        finalMeshes.push(mesh);
        finalMovies.push(movieList[idx]);
      }
    });

    this.cardManager.mountCards(finalMovies, finalMeshes, this.scene);

    const safeIdx =
      finalMeshes.length > 0 ? Math.max(0, Math.min(finalMeshes.length - 1, preservedIndex)) : 0;
    this.selectedIndex = safeIdx;
    if (this.state === VIEW_STATES.LIST) {
      this.scrollIndex = safeIdx;
      this.targetScrollIndex = safeIdx;
      this.scrollVelocity = 0;
    }

    this.updateCardPositions(true);
    this.emitCurrentMovieChange();
    this.requestRender();
  }

  /**
   * 设置是否开启封面流循环滚动模式
   * @param enabled 是否开启循环滚动
   */
  public setLoopScroll(enabled: boolean): void {
    if (this.loopScroll === enabled) return;
    this.loopScroll = enabled;
    this.autoScrollSpeedFactor = 0;
    this.lastTrackpadScrollTime = 0;
    this.lastFrameTime = null;

    const count = this.cardManager.getMovies().length;
    if (count > 0 && (this.state === VIEW_STATES.LIST || this.state === VIEW_STATES.EXPANDED)) {
      if (!enabled && this.state === VIEW_STATES.LIST) {
        // 关闭循环滚动时，将可能越界或处于虚拟间距的滚动位置归位到合法卡片范围内
        const clampedScroll =
          this.scrollIndex >= 0 && this.scrollIndex <= count - 1
            ? this.scrollIndex
            : Math.max(0, Math.min(count - 1, this.selectedIndex));
        this.scrollIndex = clampedScroll;
        this.targetScrollIndex = clampedScroll;
        this.selectedIndex = Math.max(0, Math.min(count - 1, Math.round(clampedScroll)));
        this.scrollVelocity = 0;
        this.emitCurrentMovieChange();
      }
      // 立即同步位置，避免切换循环模式时边缘卡片跨屏飞越
      this.updateCardPositions(true);
    }
    this.requestRender();
  }

  // 获取当前列表视图模式下的卡片间距
  private getCurrentListSpacing(): number {
    if (this.listViewMode === 'front') {
      return this.isMobile ? this.cardMetrics.spacingFront - 0.3 : this.cardMetrics.spacingFront;
    }
    if (this.listViewMode === 'vertical') {
      return this.isMobile
        ? this.cardMetrics.spacingVertical * 0.85
        : this.cardMetrics.spacingVertical;
    }
    return this.isMobile ? this.cardMetrics.spacingAngled * 0.85 : this.cardMetrics.spacingAngled;
  }

  /**
   * 计算相机视锥体在指定 Z 平面上的可视半宽
   * @param z 目标平面 Z 坐标
   */
  private getVisibleHalfWidthAtZ(z: number): number {
    const camZ = Math.max(this.cameraTargetZ, this.camera.position.z, 1.0);
    const dist = Math.max(camZ - z, 1.0);
    const fovRad = (this.camera.fov * Math.PI) / 180;
    return dist * Math.tan(fovRad / 2) * this.camera.aspect;
  }

  /**
   * 计算循环滚动周期（以卡片索引为单位）
   * 当封面数量较少不足以铺满视口时自动扩展至视口外，避免卡片在画面内闪现回绕
   * @param count 当前封面总数
   * @param spacing 当前列表卡片间距
   */
  private getLoopPeriod(count: number, spacing: number): number {
    const visibleWidth = this.getVisibleHalfWidthAtZ(0) * 2;
    const minWorldSpan = visibleWidth + this.cardMetrics.cardWidth * 2;
    return Math.max(count, minWorldSpan / Math.max(spacing, 0.1));
  }

  /**
   * 计算环形坐标下卡片相对参考位置的最短有符号偏移
   * @param index 卡片索引
   * @param reference 参考滚动位置
   * @param period 循环周期
   */
  private getCircularDelta(index: number, reference: number, period: number): number {
    let dx = (((index - reference) % period) + period) % period;
    if (dx > period / 2) {
      dx -= period;
    }
    return dx;
  }

  /**
   * 计算循环滚动模式下距离视口中心最近的合法卡片索引
   * @param scrollPos 当前滚动位置
   * @param count 封面总数
   * @param loopPeriod 循环周期
   */
  private resolveNearestCardIndex(scrollPos: number, count: number, loopPeriod: number): number {
    if (count <= 1) return 0;
    let bestIndex = 0;
    let minAbsDx = Infinity;
    for (let i = 0; i < count; i++) {
      const absDx = Math.abs(this.getCircularDelta(i, scrollPos, loopPeriod));
      if (absDx < minAbsDx) {
        minAbsDx = absDx;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  // 获取当前选中的电影数据
  public getSelectedMovie(): CoverflowMovie | null {
    const movies = this.cardManager.getMovies();
    if (this.selectedIndex >= 0 && this.selectedIndex < movies.length) {
      return movies[this.selectedIndex];
    }
    return null;
  }

  // 获取当前场景的视图状态
  public getState(): ViewState {
    return this.state;
  }

  // 取消待执行的封面展开贴图空闲预热任务
  private cancelBookPrewarm(): void {
    if (this.prewarmTimerId !== null) {
      window.clearTimeout(this.prewarmTimerId);
      this.prewarmTimerId = null;
    }
    if (this.prewarmIdleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(this.prewarmIdleId);
      this.prewarmIdleId = null;
    }
  }

  // 在详情聚焦态动画完全静止休眠后，按空闲时间片分步预上传相邻卡片纹理与当前影片展开贴图
  private scheduleBookPrewarm(): void {
    this.cancelBookPrewarm();
    if (
      this.isDestroyed ||
      this.isPaused ||
      this.animId !== null ||
      this.state !== VIEW_STATES.DETAIL ||
      this.bookTransitionManager.isCoverOpen ||
      this.bookTransitionManager.isTransitioning
    ) {
      return;
    }

    const scheduleNextSlice = (task: () => void) => {
      if (typeof window.requestIdleCallback === 'function') {
        this.prewarmIdleId = window.requestIdleCallback(task, { timeout: 500 });
      } else {
        this.prewarmTimerId = window.setTimeout(task, 32);
      }
    };

    const runStep = () => {
      this.prewarmIdleId = null;
      this.prewarmTimerId = null;
      if (
        this.isDestroyed ||
        this.isPaused ||
        this.animId !== null ||
        this.state !== VIEW_STATES.DETAIL ||
        this.bookTransitionManager.isCoverOpen ||
        this.bookTransitionManager.isTransitioning
      ) {
        return;
      }

      const meshes = this.cardManager.getCardMeshes();
      const movies = this.cardManager.getMovies();

      // 优先步骤：提前将相邻下一张/上一张卡片的封面与倒影纹理上传至 GPU，彻底消除切卡首帧卡顿
      const nextMesh = meshes[this.selectedIndex + 1];
      if (this.cardManager.preuploadMeshTextures(nextMesh, this.renderer)) {
        scheduleNextSlice(runStep);
        return;
      }
      const prevMesh = meshes[this.selectedIndex - 1];
      if (this.cardManager.preuploadMeshTextures(prevMesh, this.renderer)) {
        scheduleNextSlice(runStep);
        return;
      }

      // 后续步骤：每次空闲最多生成并上传 1 张当前影片的展开贴图
      const currentMovie = movies[this.selectedIndex];
      const selectedMesh = meshes[this.selectedIndex];
      const hasMore = this.bookTransitionManager.prewarmStep(
        currentMovie,
        selectedMesh,
        this.currentThemeMode,
        this.isNarrowLayout(),
        this.renderer
      );
      if (hasMore) {
        scheduleNextSlice(runStep);
      }
    };

    // 动画进入休眠后稍作缓冲再启动增量预热，确保连续切卡期间零后台抢占
    this.prewarmTimerId = window.setTimeout(() => {
      this.prewarmTimerId = null;
      scheduleNextSlice(runStep);
    }, 120);
  }

  // 暂停动画渲染循环
  public pause(): void {
    this.isPaused = true;
    this.needsRender = false;
    this.cancelBookPrewarm();
    this.autoScrollSpeedFactor = 0;
    this.lastTrackpadScrollTime = 0;
    this.activePointerId = null;
    this.isDragging = false;
    this.isZoomDragging = false;
    this.resetWheelGestureState();
    this.lastFrameTime = null;
    if (this.animId !== null) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  // 恢复动画渲染循环
  public resume(): void {
    if (!this.isPaused && this.animId !== null) return;
    this.isPaused = false;
    this.lastFrameTime = null;
    this.onResize();
    this.requestRender();
  }

  // 通知外部选中电影变更
  private emitCurrentMovieChange(): void {
    if (!this.onMovieChange) return;
    const movies = this.cardManager.getMovies();
    if (!movies.length || this.selectedIndex < 0) {
      this.onMovieChange(null, 0, 0);
      return;
    }
    const safeIndex = Math.max(0, Math.min(movies.length - 1, this.selectedIndex));
    this.selectedIndex = safeIndex;
    this.onMovieChange(movies[safeIndex], safeIndex, movies.length);
  }

  /**
   * 更新指定视频的元数据信息并通知外部变更
   * @param updatedVideo 更新后的视频对象
   */
  public updateMovie(updatedVideo: Video): void {
    this.cardManager.updateMovie(updatedVideo);
    this.bookTransitionManager.invalidateTextureCache();
    this.emitCurrentMovieChange();
    this.requestRender();
  }

  // 清空所有卡片网格缓存
  public clearCache(): void {
    this.cancelBookPrewarm();
    this.bookTransitionManager.invalidateTextureCache();
    this.cardManager.clearCache();
    this.latestRequestedMovies = [];
  }

  /**
   * 载入电影列表并生成 3D 实体模型与倒影
   * 采用后台异步并发批处理与网格缓存极速复用机制
   * @param movieList 视频封面数据数组
   * @param targetIndex 可选的指定目标索引
   */
  public async setMovies(movieList: CoverflowMovie[], targetIndex?: number): Promise<void> {
    this.latestRequestedMovies = [...movieList];
    const currentMovies = this.cardManager.getMovies();
    const prevSelectedId = currentMovies[this.selectedIndex]?.id;
    const foundIdx = prevSelectedId ? movieList.findIndex((m) => m.id === prevSelectedId) : -1;

    // 仅在当前选中的影片在新列表中不再存在、列表为空或明确指定了 targetIndex 时，才强制退回列表模式
    const shouldResetToList =
      this.state !== VIEW_STATES.LIST &&
      (foundIdx === -1 || movieList.length === 0 || targetIndex !== undefined);

    if (shouldResetToList) {
      this.cancelBookPrewarm();
      if (this.bookTransitionManager.isCoverOpen || this.bookTransitionManager.isTransitioning) {
        const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
        this.bookTransitionManager.reset(selectedMesh, this.scene);
      }
      this.state = VIEW_STATES.LIST;
      this.savedListScrollIndex = null;
      this.initialDetailIndex = null;
      this.resetCardRotations();
      this.boundaryBounceOffset = 0;
      this.boundaryBounceVelocity = 0;
      this.updateCameraTargetZ(true);
      this.onStateChange?.(VIEW_STATES.LIST);
    } else if (foundIdx !== -1) {
      // 保持当前聚焦或展开状态，并同步更新 initialDetailIndex（若有）
      if (this.initialDetailIndex !== null) {
        this.initialDetailIndex = foundIdx;
      }
    }

    if (movieList.length === 0) {
      this.cardManager.mountCards([], [], this.scene);
      this.selectedIndex = 0;
      this.scrollIndex = 0;
      this.targetScrollIndex = 0;
      this.emitCurrentMovieChange();
      this.requestRender();
      return;
    }

    const isSame =
      currentMovies.length === movieList.length &&
      currentMovies.every(
        (m, idx) =>
          m.id === movieList[idx].id &&
          m.textureUrl === movieList[idx].textureUrl &&
          m.title === movieList[idx].title
      );

    if (isSame) {
      this.cardManager.setMoviesList(movieList);
      this.cardManager.getCardMeshes().forEach((mesh, idx) => {
        if (mesh && movieList[idx]) {
          mesh.userData.movie = movieList[idx];
        }
      });
      const safeIdx =
        targetIndex !== undefined
          ? Math.max(0, Math.min(movieList.length - 1, targetIndex))
          : foundIdx !== -1
            ? foundIdx
            : this.selectedIndex;
      this.selectedIndex = safeIdx;
      if (this.state === VIEW_STATES.LIST) {
        this.scrollIndex = safeIdx;
        this.targetScrollIndex = safeIdx;
        this.scrollVelocity = 0;
      }
      this.updateCardPositions(true);
      this.emitCurrentMovieChange();
      this.requestRender();
      return;
    }

    const sessionId = ++this.currentLoadSession;

    // 检查缓存状态
    const uncachedMovies: { movie: CoverflowMovie; index: number }[] = [];
    const meshes: (CardMesh | null)[] = new Array(movieList.length);

    movieList.forEach((movie, idx) => {
      const cached = this.cardManager.getCachedMesh(movie.id);
      if (cached && cached.userData?.movie?.textureUrl === movie.textureUrl) {
        meshes[idx] = cached;
      } else {
        uncachedMovies.push({ movie, index: idx });
      }
    });

    // 快速路径：所有影片均已缓存（切换演员筛选时的核心路径，毫秒级无感知切换）
    if (uncachedMovies.length === 0) {
      const validMeshes = meshes.filter(Boolean) as CardMesh[];
      this.cardManager.mountCards(movieList, validMeshes, this.scene);

      let finalTargetIndex = 0;
      if (targetIndex !== undefined) {
        finalTargetIndex = Math.max(0, Math.min(validMeshes.length - 1, targetIndex));
      } else if (prevSelectedId) {
        const foundIdxInNew = movieList.findIndex((m) => m.id === prevSelectedId);
        if (foundIdxInNew !== -1) {
          finalTargetIndex = foundIdxInNew;
        }
      }

      this.selectedIndex = finalTargetIndex;
      if (this.state === VIEW_STATES.LIST) {
        this.scrollIndex = finalTargetIndex;
        this.targetScrollIndex = finalTargetIndex;
        this.scrollVelocity = 0;
      }

      this.updateCardPositions(true);
      this.emitCurrentMovieChange();
      this.requestRender();
      return;
    }

    // 存在未缓存的封面时，分批异步并发加载生成网格
    const newlyCreatedMeshes: CardMesh[] = [];
    const BATCH_SIZE = 6;

    for (let i = 0; i < uncachedMovies.length; i += BATCH_SIZE) {
      if (this.isDestroyed || this.currentLoadSession !== sessionId) {
        this.cardManager.disposeMeshList(newlyCreatedMeshes);
        return;
      }

      const batch = uncachedMovies.slice(i, i + BATCH_SIZE);
      const batchMeshes = await Promise.all(
        batch.map(({ movie, index }) => this.cardManager.createAndCacheCardMesh(movie, index))
      );

      if (this.isDestroyed || this.currentLoadSession !== sessionId) {
        this.cardManager.disposeMeshList(newlyCreatedMeshes);
        this.cardManager.disposeMeshList(batchMeshes.filter(Boolean) as CardMesh[]);
        return;
      }

      batchMeshes.forEach((mesh, batchIdx) => {
        if (mesh) {
          const originalIdx = batch[batchIdx].index;
          meshes[originalIdx] = mesh;
          newlyCreatedMeshes.push(mesh);
        }
      });
    }

    if (this.isDestroyed || this.currentLoadSession !== sessionId) {
      this.cardManager.disposeMeshList(newlyCreatedMeshes);
      return;
    }

    const finalMeshes: CardMesh[] = [];
    const finalMovies: CoverflowMovie[] = [];
    meshes.forEach((mesh, idx) => {
      if (mesh) {
        finalMeshes.push(mesh);
        finalMovies.push(movieList[idx]);
      }
    });

    this.cardManager.mountCards(finalMovies, finalMeshes, this.scene);

    let finalTargetIndex = 0;
    if (targetIndex !== undefined) {
      finalTargetIndex = Math.max(0, Math.min(finalMeshes.length - 1, targetIndex));
    } else if (prevSelectedId) {
      const foundIdxInNew = finalMovies.findIndex((m) => m.id === prevSelectedId);
      if (foundIdxInNew !== -1) {
        finalTargetIndex = foundIdxInNew;
      }
    }

    this.selectedIndex = finalTargetIndex;
    if (this.state === VIEW_STATES.LIST) {
      this.scrollIndex = finalTargetIndex;
      this.targetScrollIndex = finalTargetIndex;
      this.scrollVelocity = 0;
    }

    this.updateCardPositions(true);
    this.emitCurrentMovieChange();
    this.requestRender();
  }

  // 绑定交互与窗口监听
  private initEvents(): void {
    window.addEventListener('resize', this.boundOnResize);
    this.canvas.addEventListener('wheel', this.boundOnWheel, { passive: false });

    this.canvas.addEventListener('pointerdown', this.boundOnPointerDown);
    window.addEventListener('pointermove', this.boundOnPointerMove);
    window.addEventListener('pointerup', this.boundOnPointerUp);
    window.addEventListener('pointercancel', this.boundOnPointerUp);
    this.canvas.addEventListener('pointerleave', this.boundOnPointerLeave);
    this.canvas.addEventListener('click', this.boundOnClick);
  }

  /**
   * 根据视口像素坐标更新归一化鼠标坐标与射线投射器
   * @param clientX 视口 X 坐标
   * @param clientY 视口 Y 坐标
   * @returns 画布视口边界矩形
   */
  private updateRaycasterFromPointer(clientX: number, clientY: number): DOMRect {
    const rect =
      this.cachedCanvasRect && this.cachedCanvasRect.width > 0
        ? this.cachedCanvasRect
        : this.refreshCanvasRect();
    this.mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    return rect;
  }

  // 隐藏背景卡片网格及其倒影，避免与 3D 书本翻开展开装配体穿模
  private hideCardsForTransition = (): void => {
    this.cardManager.getCardMeshes().forEach((mesh) => {
      mesh.visible = false;
      if (mesh.reflectionMesh) {
        mesh.reflectionMesh.visible = false;
      }
    });
  };

  // 重置滚轮与触控板手势累加/锁定状态
  private resetWheelGestureState(): void {
    this.wheelAccumulator = 0;
    this.wheelGestureAxis = null;
    this.trackpadStepAccumulator = 0;
    this.trackpadStepLocked = false;
    this.trackpadStepDirection = 0;
    this.trackpadMinTailDelta = Infinity;
  }

  /**
   * 将不同 deltaMode 下的滚轮增量归一化为 CSS 像素单位
   * @param rawDelta 原始滚轮增量
   * @param deltaMode WheelEvent.deltaMode 枚举值
   */
  private normalizeWheelDelta(rawDelta: number, deltaMode: number): number {
    if (deltaMode === 1) return rawDelta * WHEEL_CONFIG.lineDeltaPixels;
    if (deltaMode === 2) return rawDelta * WHEEL_CONFIG.pageDeltaPixels;
    return rawDelta;
  }

  /**
   * 判断当前滚轮事件是否为传统离散物理鼠标滚轮
   * @param e 原生滚轮事件
   * @param deltaX 归一化后的水平像素增量
   * @param deltaY 归一化后的垂直像素增量
   */
  private isDiscreteWheelEvent(e: WheelEvent, deltaX: number, deltaY: number): boolean {
    if (e.deltaMode !== 0) return true;
    const anyEvent = e as WheelEvent & {
      wheelDeltaX?: number;
      wheelDeltaY?: number;
      wheelDelta?: number;
    };
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);

    if (absY === 0 && absX >= 100 && (absX % 100 === 0 || absX % 120 === 0)) {
      const wdX = anyEvent.wheelDeltaX;
      if (wdX === undefined || (wdX !== 0 && Math.abs(wdX) % 120 === 0)) {
        return true;
      }
    }

    if (absX === 0 && absY >= 100 && (absY % 100 === 0 || absY % 120 === 0)) {
      const wdY = anyEvent.wheelDeltaY ?? anyEvent.wheelDelta;
      if (wdY === undefined || (wdY !== 0 && Math.abs(wdY) % 120 === 0)) {
        return true;
      }
    }

    return false;
  }

  // 计算列表卡片平面 (z = 0) 上每 1 CSS 像素对应的三维世界坐标宽度
  private getWorldUnitsPerPixel(): number {
    const camZ = Math.max(this.camera.position.z || this.cameraTargetZ, 1.0);
    const fovRad = (this.camera.fov * Math.PI) / 180;
    const visibleWidth = 2 * camZ * Math.tan(fovRad / 2) * this.camera.aspect;
    const canvasWidth =
      this.cachedCanvasRect?.width || this.canvas.clientWidth || window.innerWidth || 1;
    return visibleWidth / Math.max(canvasWidth, 1);
  }

  /**
   * 处理聚焦/详情模式下的触控板横向切卡手势（抑制系统惯性尾流连跳，支持反向零等待与同向二次快扫）
   * @param deltaX 归一化后的水平像素增量
   * @param now 当前高精度时间戳 (ms)
   */
  private handleTrackpadDetailStep(deltaX: number, now: number): void {
    const absDelta = Math.abs(deltaX);
    if (absDelta < 0.5) return;

    const direction = deltaX > 0 ? 1 : -1;
    const elapsedSinceLast = now - this.lastTrackpadStepTime;
    this.lastTrackpadStepTime = now;

    if (elapsedSinceLast > WHEEL_CONFIG.trackpadGestureEndMs) {
      this.trackpadStepLocked = false;
      this.trackpadStepAccumulator = 0;
      this.trackpadStepDirection = 0;
      this.trackpadMinTailDelta = Infinity;
    }

    if (this.trackpadStepLocked) {
      // 反向滑动超过微小抖动阈值时立即解锁，确保反向切卡零延迟
      if (direction !== this.trackpadStepDirection && absDelta >= 3) {
        this.trackpadStepLocked = false;
        this.trackpadStepAccumulator = 0;
        this.trackpadStepDirection = direction;
        this.trackpadMinTailDelta = Infinity;
      } else {
        // 惯性尾流持续衰减期间锁定不再连跳；若冷却后检测到新的二次发力脉冲则解锁
        const isNewImpulse =
          now - this.lastTrackpadStepTriggerTime >= WHEEL_CONFIG.trackpadReTriggerCooldown &&
          this.trackpadMinTailDelta < Infinity &&
          absDelta >=
            Math.max(
              this.trackpadMinTailDelta * WHEEL_CONFIG.trackpadReTriggerSpikeRatio,
              this.trackpadMinTailDelta + WHEEL_CONFIG.trackpadReTriggerSpikeDelta
            );

        if (isNewImpulse) {
          this.trackpadStepLocked = false;
          this.trackpadStepAccumulator = 0;
          this.trackpadMinTailDelta = Infinity;
        } else {
          this.trackpadMinTailDelta = Math.min(this.trackpadMinTailDelta, absDelta);
          return;
        }
      }
    }

    if (
      (deltaX > 0 && this.trackpadStepAccumulator < 0) ||
      (deltaX < 0 && this.trackpadStepAccumulator > 0)
    ) {
      this.trackpadStepAccumulator = 0;
    }

    this.trackpadStepAccumulator += deltaX;

    if (Math.abs(this.trackpadStepAccumulator) >= WHEEL_CONFIG.trackpadStepThreshold) {
      if (this.trackpadStepAccumulator > 0) {
        this.nextCard();
      } else {
        this.prevCard();
      }
      this.trackpadStepAccumulator = 0;
      this.trackpadStepLocked = true;
      this.trackpadStepDirection = direction;
      this.trackpadMinTailDelta = absDelta;
      this.lastTrackpadStepTriggerTime = now;
    }
  }

  /**
   * 统一指针/触摸拖拽起点处理
   * @param clientX 视口 X 坐标
   * @param clientY 视口 Y 坐标
   */
  private handleDragStart(clientX: number, clientY: number): void {
    this.startX = clientX;
    this.listDragDistance = 0;
    this.zoomDragDistance = 0;
    this.lastTrackpadScrollTime = 0;

    if (this.bookTransitionManager.isCoverOpen) {
      const rect = this.updateRaycasterFromPointer(clientX, clientY);

      const hitDisc = this.bookTransitionManager.handlePointerDown(
        this.raycaster,
        this.camera,
        clientX,
        clientY,
        rect
      );
      if (hitDisc) {
        this.setCanvasCursor('grabbing');
        return;
      }
    }

    if (this.state === VIEW_STATES.LIST) {
      this.isDragging = true;
      this.scrollVelocity = 0;
      this.targetScrollIndex = this.scrollIndex;
      this.dragStartScroll = this.targetScrollIndex;
    } else if (this.state === VIEW_STATES.EXPANDED || this.state === VIEW_STATES.DETAIL) {
      if (this.bookTransitionManager.isCoverOpen) return;
      const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
      if (selectedMesh) {
        this.isZoomDragging = true;
        this.zoomDragStartX = clientX;
        this.zoomDragStartY = clientY;
        this.zoomDragStartRotY = selectedMesh.targetRotationY;
        this.zoomDragStartRotX = selectedMesh.rotation.x;
      }
    }
  }

  /**
   * 统一指针/触摸拖拽移动处理
   * @param clientX 视口 X 坐标
   * @param clientY 视口 Y 坐标
   */
  private handleDragMove(clientX: number, clientY: number): void {
    if (this.bookTransitionManager.isCoverOpen && this.bookTransitionManager.isDraggingDisc) {
      const rect = this.updateRaycasterFromPointer(clientX, clientY);

      this.bookTransitionManager.handlePointerMoveDrag(
        this.raycaster,
        this.camera,
        clientX,
        clientY,
        rect
      );
      return;
    }

    const movies = this.cardManager.getMovies();
    if (this.state === VIEW_STATES.LIST && this.isDragging) {
      if (!movies.length) return;
      const dx = clientX - this.startX;
      this.listDragDistance = Math.max(this.listDragDistance, Math.abs(dx));
      const scrollDiff = -dx / SCROLL_CONFIG.dragFactor;
      if (this.loopScroll && movies.length > 1) {
        this.targetScrollIndex = this.dragStartScroll + scrollDiff;
        const loopPeriod = this.getLoopPeriod(movies.length, this.getCurrentListSpacing());
        this.selectedIndex = this.resolveNearestCardIndex(
          this.targetScrollIndex,
          movies.length,
          loopPeriod
        );
      } else {
        this.targetScrollIndex = Math.max(
          0,
          Math.min(movies.length - 1, this.dragStartScroll + scrollDiff)
        );
        this.selectedIndex = Math.round(this.targetScrollIndex);
      }
      this.emitCurrentMovieChange();
    } else if (
      (this.state === VIEW_STATES.EXPANDED || this.state === VIEW_STATES.DETAIL) &&
      this.isZoomDragging
    ) {
      const dx = clientX - this.zoomDragStartX;
      const dy = clientY - this.zoomDragStartY;
      this.zoomDragDistance = Math.hypot(dx, dy);

      const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
      if (selectedMesh) {
        const rect =
          this.cachedCanvasRect && this.cachedCanvasRect.width > 0
            ? this.cachedCanvasRect
            : this.refreshCanvasRect();
        const canvasWidth = rect.width || window.innerWidth;
        const canvasHeight = rect.height || window.innerHeight;

        const rotDeltaY = (dx / canvasWidth) * Math.PI * 2.0;
        const rawRotY = this.zoomDragStartRotY + rotDeltaY;
        const maxRotY = 1.5 * Math.PI;
        selectedMesh.targetRotationY = THREE.MathUtils.clamp(rawRotY, -maxRotY, maxRotY);

        const rotDeltaX = (dy / canvasHeight) * Math.PI * 1.2;
        const rawRotX = this.zoomDragStartRotX + rotDeltaX;
        selectedMesh.targetRotationX = THREE.MathUtils.clamp(
          rawRotX,
          -Math.PI / 2.5,
          Math.PI / 2.5
        );
      }
    }
  }

  // 滚轮与触控板滑动事件分流处理
  private onWheel(e: WheelEvent): void {
    // 放行触控板双指捏合缩放手势，避免误触发封面流滚动
    if (e.ctrlKey) return;

    e.preventDefault();
    if (this.bookTransitionManager.isTransitioning || this.bookTransitionManager.isCoverOpen) {
      this.resetWheelGestureState();
      return;
    }

    const now = performance.now();
    const deltaX = this.normalizeWheelDelta(e.deltaX, e.deltaMode);
    const deltaY = this.normalizeWheelDelta(e.deltaY, e.deltaMode);
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);
    if (absX === 0 && absY === 0) return;

    const isDiscrete = this.isDiscreteWheelEvent(e, deltaX, deltaY);
    if (isDiscrete || now - this.lastWheelEventTime > WHEEL_CONFIG.gestureAxisResetTime) {
      this.wheelGestureAxis = null;
    }
    this.lastWheelEventTime = now;

    // 手势开始时按明显主轴锁定方向，避免略带斜角轻滑在 X/Y 之间抖动切换
    if (this.wheelGestureAxis === null) {
      if (absX > absY * 1.15 && (absX >= 2 || absY === 0)) {
        this.wheelGestureAxis = 'x';
      } else if (absY > absX * 1.15 && (absY >= 2 || absX === 0)) {
        this.wheelGestureAxis = 'y';
      }
    }

    const activeAxis: 'x' | 'y' = this.wheelGestureAxis ?? (absX > absY ? 'x' : 'y');
    const isTrackpadHorizontal = activeAxis === 'x' && !e.shiftKey && !isDiscrete;

    if (this.state === VIEW_STATES.LIST) {
      if (isTrackpadHorizontal) {
        if (deltaX === 0) return;
        const count = this.cardManager.getMovies().length;
        if (count === 0) return;

        // 触控板横向直驱：无缝接管当前视觉位置并复用系统原生惯性，不叠加额外速度阻尼
        if (Math.abs(this.scrollVelocity) > 0.0001) {
          this.scrollVelocity = 0;
          this.targetScrollIndex = this.scrollIndex;
        }
        this.autoScrollSpeedFactor = 0;
        this.lastTrackpadScrollTime = now;

        const spacing = Math.max(this.getCurrentListSpacing(), 0.1);
        const indexDelta =
          (deltaX * this.getWorldUnitsPerPixel() * SCROLL_CONFIG.trackpadWorldGain) / spacing;
        const isLoopActive = this.loopScroll && count > 1;

        if (isLoopActive) {
          this.targetScrollIndex += indexDelta;
        } else {
          this.targetScrollIndex = Math.max(
            0,
            Math.min(Math.max(count - 1, 0), this.targetScrollIndex + indexDelta)
          );
        }
        this.requestRender();
        return;
      }

      // 传统鼠标滚轮 / 垂直滑动通道：完全保留原有惯性滑行手感
      const rawDelta = activeAxis === 'x' ? deltaX : deltaY;
      if (rawDelta === 0) return;
      this.lastTrackpadScrollTime = 0;
      this.scrollVelocity += rawDelta * SCROLL_CONFIG.sensitivity;
      this.requestRender();
      return;
    }

    if (this.state === VIEW_STATES.EXPANDED || this.state === VIEW_STATES.DETAIL) {
      if (isTrackpadHorizontal) {
        this.handleTrackpadDetailStep(deltaX, now);
        return;
      }

      const delta = activeAxis === 'x' ? deltaX : deltaY;
      if (delta === 0) return;

      if (now - this.lastWheelTime > WHEEL_CONFIG.accumulatorResetTime) {
        this.wheelAccumulator = 0;
      }
      this.lastWheelTime = now;

      if ((delta > 0 && this.wheelAccumulator < 0) || (delta < 0 && this.wheelAccumulator > 0)) {
        this.wheelAccumulator = 0;
      }

      this.wheelAccumulator += delta;

      if (now - this.lastWheelStepTime >= WHEEL_CONFIG.stepCooldown) {
        if (this.wheelAccumulator >= WHEEL_CONFIG.stepThreshold) {
          this.nextCard();
          this.wheelAccumulator = 0;
          this.lastWheelStepTime = now;
        } else if (this.wheelAccumulator <= -WHEEL_CONFIG.stepThreshold) {
          this.prevCard();
          this.wheelAccumulator = 0;
          this.lastWheelStepTime = now;
        }
      }
    }
  }

  // 指针按下监听（统一处理鼠标、触控笔与单指触摸，避免 touch + pointer 重复触发）
  private onPointerDown(e: PointerEvent): void {
    if (this.bookTransitionManager.isTransitioning) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.activePointerId !== null) return;

    this.refreshCanvasRect();
    this.activePointerId = e.pointerId;
    this.handleDragStart(e.clientX, e.clientY);
    this.requestRender();
  }

  // 在列表自动滚动期间按最后指针位置检测封面是否移入静止光标下方
  private refreshHoverStateAtLastPointer(): void {
    this.updateRaycasterFromPointer(this.lastPointerClientX, this.lastPointerClientY);
    const visibleMeshes = this.collectVisibleMeshes();
    const hovering = this.raycaster.intersectObjects(visibleMeshes, false).length > 0;
    this.isHoveringCover = hovering;
    this.setCanvasCursor(hovering ? 'pointer' : 'default');
  }

  // 指针离开画布监听
  private onPointerLeave(): void {
    const wasHovering = this.isHoveringCover;
    this.isPointerOnCanvas = false;
    this.isHoveringCover = false;
    const clipHoverCleared = this.bookTransitionManager.clearClipHover();
    if (!this.isDragging && !this.isZoomDragging) {
      this.setCanvasCursor('default');
    }
    if ((this.loopScroll && wasHovering) || this.bookTransitionManager.isCoverOpen || clipHoverCleared) {
      this.requestRender();
    }
  }

  // 指针移动监听
  private onPointerMove(e: PointerEvent): void {
    if (this.activePointerId === e.pointerId) {
      this.handleDragMove(e.clientX, e.clientY);
      this.requestRender();
    }

    const isDirectCanvasPointer = e.target === this.canvas && e.pointerType !== 'touch';
    const prevHoveringCover = this.isHoveringCover;
    if (isDirectCanvasPointer) {
      this.isPointerOnCanvas = true;
      this.lastPointerClientX = e.clientX;
      this.lastPointerClientY = e.clientY;
    } else {
      this.isPointerOnCanvas = false;
      this.isHoveringCover = false;
    }

    // 光标悬停交互
    if (this.isDragging || this.isZoomDragging) {
      this.setCanvasCursor('grabbing');
    } else if (!isDirectCanvasPointer) {
      this.setCanvasCursor('default');
      if (this.loopScroll && prevHoveringCover) {
        this.requestRender();
      }
    } else if (this.bookTransitionManager.isTransitioning) {
      this.setCanvasCursor('default');
    } else {
      this.updateRaycasterFromPointer(e.clientX, e.clientY);

      if (this.bookTransitionManager.isCoverOpen) {
        if (this.bookTransitionManager.isDraggingDisc) {
          this.setCanvasCursor('grabbing');
          this.requestRender();
          return;
        }
        const hover = this.bookTransitionManager.handlePointerMove(this.raycaster);
        this.setCanvasCursor(hover.isOverDisc || hover.isOverClip ? 'pointer' : 'default');
        if (hover.isOverDisc || hover.hoverChanged) {
          this.requestRender();
        }
        return;
      }

      const visibleMeshes = this.collectVisibleMeshes();
      const intersects = this.raycaster.intersectObjects(visibleMeshes, false);
      const hovering = intersects.length > 0;
      this.isHoveringCover = hovering;
      this.setCanvasCursor(hovering ? 'pointer' : 'default');
      if (this.loopScroll && prevHoveringCover !== hovering) {
        this.requestRender();
      }
    }
  }

  // 指针抬起或中断监听
  private onPointerRelease(e: PointerEvent): void {
    if (this.activePointerId === null || e.pointerId !== this.activePointerId) {
      return;
    }
    this.activePointerId = null;

    if (this.bookTransitionManager.isCoverOpen && this.bookTransitionManager.isDraggingDisc) {
      this.bookTransitionManager.handlePointerUp();
      this.setCanvasCursor('pointer');
      this.requestRender();
      return;
    }

    if (this.isDragging) {
      this.isDragging = false;
      const count = this.cardManager.getMovies().length;
      if (!this.loopScroll || count <= 1) {
        this.targetScrollIndex = Math.round(this.targetScrollIndex);
      }
      this.requestRender();
    }

    if (this.isZoomDragging) {
      this.isZoomDragging = false;
      const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
      if (selectedMesh) {
        selectedMesh.targetRotationX = 0;
        if (this.zoomDragDistance > 6) {
          const rotY = selectedMesh.targetRotationY;
          if (Math.abs(rotY) > Math.PI / 2) {
            selectedMesh.targetRotationY = rotY < 0 ? -Math.PI : Math.PI;
            this.isFlipped = true;
          } else {
            selectedMesh.targetRotationY = 0;
            this.isFlipped = false;
          }
        }
      }
      this.requestRender();
    }
  }

  // 点击事件监听
  private onClick(e: MouseEvent): void {
    if (this.bookTransitionManager.isTransitioning) return;

    this.refreshCanvasRect();

    // 展开状态下的点击分发：点击光盘播放视频，点击左页精选片段跳转片段流，点击封面其余区域不关闭，仅点击外部空白区域合上封面
    if (this.bookTransitionManager.isCoverOpen) {
      if (this.bookTransitionManager.consumeDiscDrag()) {
        return;
      }

      this.updateRaycasterFromPointer(e.clientX, e.clientY);

      const hitResult = this.bookTransitionManager.handleClick(this.raycaster);
      if (hitResult.type === 'disc') {
        const currentMovie = this.cardManager.getMovies()[this.selectedIndex];
        if (currentMovie && this.onPlayVideo) {
          this.onPlayVideo(currentMovie.id);
        } else {
          this.bookTransitionManager.playFromOpened();
          this.requestRender();
        }
      } else if (hitResult.type === 'clip') {
        const currentMovie = this.cardManager.getMovies()[this.selectedIndex];
        if (currentMovie && this.onPlayClip) {
          this.onPlayClip(currentMovie.id, hitResult.clip);
        }
      } else if (hitResult.type === 'outside') {
        this.closeCover();
      }
      return;
    }

    if (this.listDragDistance > 6) {
      this.listDragDistance = 0;
      return;
    }

    if (this.zoomDragDistance > 6) {
      this.zoomDragDistance = 0;
      return;
    }

    this.updateRaycasterFromPointer(e.clientX, e.clientY);

    const visibleMeshes = this.collectVisibleMeshes();
    const intersects = this.raycaster.intersectObjects(visibleMeshes, false);

    if (intersects.length > 0) {
      const hitObj = intersects[0].object;
      const clickedIndex =
        hitObj.userData?.index !== undefined
          ? hitObj.userData.index
          : (hitObj.parent as CardMesh)?.userData?.index;
      if (clickedIndex !== undefined) {
        this.handleCardInteraction(clickedIndex);
      }
    } else {
      if (this.state !== VIEW_STATES.LIST) {
        this.setState(VIEW_STATES.LIST);
      }
    }
  }

  /**
   * 点击卡片交互流转：LIST -> (EXPANDED) -> DETAIL -> 翻转
   * @param index 卡片索引
   */
  public handleCardInteraction(index: number): void {
    if (this.state === VIEW_STATES.LIST) {
      this.resetCardRotations();
      this.selectedIndex = index;
      if (this.showPreview) {
        this.targetScrollIndex = index;
        this.scrollIndex = index;
        this.setState(VIEW_STATES.EXPANDED);
      } else {
        this.scrollVelocity = 0;
        this.savedListScrollIndex = this.scrollIndex;
        this.initialDetailIndex = index;
        this.setState(VIEW_STATES.DETAIL);
      }
    } else if (this.state === VIEW_STATES.EXPANDED) {
      if (index === this.selectedIndex) {
        this.setState(VIEW_STATES.DETAIL);
      } else {
        this.resetCardRotations();
        this.selectedIndex = index;
        this.targetScrollIndex = index;
        this.scrollIndex = index;
        this.updateCardPositions();
        this.emitCurrentMovieChange();
        this.requestRender();
      }
    } else if (this.state === VIEW_STATES.DETAIL) {
      this.toggleFlipCard();
    }
  }

  // 重置卡片旋转
  private resetCardRotations(): void {
    this.isFlipped = false;
    this.cardManager.getCardMeshes().forEach((mesh) => {
      mesh.targetRotationX = 0;
    });
  }

  // 翻转选中的卡片 (DETAIL 模式下 180° 正反面切换)
  public toggleFlipCard(): void {
    if (
      this.state !== VIEW_STATES.DETAIL ||
      this.bookTransitionManager.isTransitioning ||
      this.bookTransitionManager.isCoverOpen
    ) {
      return;
    }
    this.isFlipped = !this.isFlipped;

    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
    if (selectedMesh) {
      selectedMesh.targetRotationY = this.isFlipped ? Math.PI : 0;
    }

    this.updateCardPositions();
    this.requestRender();
  }

  /**
   * 切换视图状态 (LIST / EXPANDED / DETAIL)
   * @param newState 目标状态
   */
  public setState(newState: ViewState): void {
    if (this.bookTransitionManager.isTransitioning) return;
    if (this.bookTransitionManager.isCoverOpen) {
      const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
      this.bookTransitionManager.reset(selectedMesh, this.scene);
    }
    if (this.state === VIEW_STATES.LIST && newState === VIEW_STATES.DETAIL) {
      if (!this.showPreview && this.savedListScrollIndex === null) {
        this.scrollVelocity = 0;
        this.savedListScrollIndex = this.scrollIndex;
        this.initialDetailIndex = this.selectedIndex;
      }
    }
    this.state = newState;
    this.scrollVelocity = 0;
    this.autoScrollSpeedFactor = 0;
    this.lastTrackpadScrollTime = 0;
    this.resetWheelGestureState();
    this.boundaryBounceOffset = 0;
    this.boundaryBounceVelocity = 0;
    if (newState === VIEW_STATES.LIST) {
      this.resetCardRotations();
      if (
        !this.showPreview &&
        this.savedListScrollIndex !== null &&
        this.selectedIndex === this.initialDetailIndex
      ) {
        this.scrollIndex = this.savedListScrollIndex;
        this.targetScrollIndex = this.savedListScrollIndex;
        const count = this.cardManager.getMovies().length;
        if (this.loopScroll && count > 1) {
          const loopPeriod = this.getLoopPeriod(count, this.getCurrentListSpacing());
          this.selectedIndex = this.resolveNearestCardIndex(
            this.savedListScrollIndex,
            count,
            loopPeriod
          );
        } else {
          this.selectedIndex = Math.round(this.savedListScrollIndex);
        }
      } else {
        this.scrollIndex = this.selectedIndex;
        this.targetScrollIndex = this.selectedIndex;
      }
      this.savedListScrollIndex = null;
      this.initialDetailIndex = null;
    }

    this.updateCameraTargetZ();
    this.updateCardPositions();
    this.onStateChange?.(newState);
    this.emitCurrentMovieChange();
    this.requestRender();
  }

  // 切换下一张卡片
  public nextCard(): void {
    if (this.bookTransitionManager.isTransitioning || this.bookTransitionManager.isCoverOpen)
      return;
    this.lastTrackpadScrollTime = 0;
    const count = this.cardManager.getMovies().length;
    if (
      this.loopScroll &&
      (this.state === VIEW_STATES.LIST || this.state === VIEW_STATES.EXPANDED) &&
      count > 1
    ) {
      this.resetCardRotations();
      this.selectedIndex = (this.selectedIndex + 1) % count;
      this.targetScrollIndex = this.selectedIndex;
      this.scrollIndex = this.selectedIndex;
      this.transitionDirection = 'next';
      this.updateCardPositions();
      this.emitCurrentMovieChange();
      this.requestRender();
    } else if (this.selectedIndex >= 0 && this.selectedIndex < count - 1) {
      this.resetCardRotations();
      this.selectedIndex += 1;
      this.targetScrollIndex = this.selectedIndex;
      this.scrollIndex = this.selectedIndex;
      this.transitionDirection = 'next';
      this.updateCardPositions();
      this.emitCurrentMovieChange();
      this.requestRender();
    } else if (this.state === VIEW_STATES.DETAIL && this.selectedIndex >= count - 1) {
      this.triggerBoundaryBounce('next');
    }
  }

  // 切换上一张卡片
  public prevCard(): void {
    if (this.bookTransitionManager.isTransitioning || this.bookTransitionManager.isCoverOpen)
      return;
    this.lastTrackpadScrollTime = 0;
    const count = this.cardManager.getMovies().length;
    if (
      this.loopScroll &&
      (this.state === VIEW_STATES.LIST || this.state === VIEW_STATES.EXPANDED) &&
      count > 1
    ) {
      this.resetCardRotations();
      this.selectedIndex = (this.selectedIndex - 1 + count) % count;
      this.targetScrollIndex = this.selectedIndex;
      this.scrollIndex = this.selectedIndex;
      this.transitionDirection = 'prev';
      this.updateCardPositions();
      this.emitCurrentMovieChange();
      this.requestRender();
    } else if (this.selectedIndex > 0) {
      this.resetCardRotations();
      this.selectedIndex -= 1;
      this.targetScrollIndex = this.selectedIndex;
      this.scrollIndex = this.selectedIndex;
      this.transitionDirection = 'prev';
      this.updateCardPositions();
      this.emitCurrentMovieChange();
      this.requestRender();
    } else if (this.state === VIEW_STATES.DETAIL && this.selectedIndex <= 0) {
      this.triggerBoundaryBounce('prev');
    }
  }

  // 触发详情聚焦模式下的边界弹性回弹
  private triggerBoundaryBounce(direction: 'prev' | 'next'): void {
    if (this.state !== VIEW_STATES.DETAIL || this.cardManager.getCardMeshes().length === 0) return;
    const impulse = direction === 'prev' ? BOUNCE_CONFIG.impulse : -BOUNCE_CONFIG.impulse;
    this.boundaryBounceVelocity = THREE.MathUtils.clamp(
      this.boundaryBounceVelocity + impulse,
      -BOUNCE_CONFIG.maxVelocity,
      BOUNCE_CONFIG.maxVelocity
    );
    this.requestRender();
  }

  /**
   * 滚动并聚焦到指定索引的卡片
   * @param index 目标卡片索引
   * @param immediate 是否立即跳转无过渡
   */
  public scrollToIndex(index: number, immediate = false): void {
    const movies = this.cardManager.getMovies();
    if (movies.length === 0) return;
    const safeIndex = Math.max(0, Math.min(movies.length - 1, index));
    this.lastTrackpadScrollTime = 0;
    this.resetCardRotations();
    this.selectedIndex = safeIndex;
    this.targetScrollIndex = safeIndex;
    this.scrollVelocity = 0;
    if (immediate) {
      this.scrollIndex = safeIndex;
      this.updateCardPositions(true);
      this.renderer.render(this.scene, this.camera);
    } else {
      this.updateCardPositions();
    }
    this.emitCurrentMovieChange();
    this.requestRender();
  }

  /**
   * 计算卡片目标位置、旋转角与缩放比例
   * @param immediate 是否立即应用无过渡
   */
  public updateCardPositions(immediate = false): void {
    const meshes = this.cardManager.getCardMeshes();
    const count = meshes.length;
    if (count === 0) return;

    const isLoopActive = this.loopScroll && count > 1;
    const currentSpacing = this.getCurrentListSpacing();
    const loopPeriod = isLoopActive ? this.getLoopPeriod(count, currentSpacing) : count;
    const loopWorldWidth = loopPeriod * currentSpacing;
    const isCircularState = this.state === VIEW_STATES.LIST || this.state === VIEW_STATES.EXPANDED;
    const currentLoopReference =
      this.state === VIEW_STATES.LIST ? this.scrollIndex : this.selectedIndex;
    const canSeamlessListWrap =
      !immediate &&
      this.state === VIEW_STATES.LIST &&
      isLoopActive &&
      this.lastLayoutState === VIEW_STATES.LIST &&
      this.wasLoopScrollActive;
    const isLoopSpanStable = Math.abs(loopWorldWidth - this.lastLoopWorldWidth) <= 0.01;
    const canSeamlessRingTransition =
      !immediate &&
      isCircularState &&
      isLoopActive &&
      this.wasLoopScrollActive &&
      this.lastLoopPeriod > 0;
    const deltaRef = canSeamlessRingTransition
      ? this.getCircularDelta(currentLoopReference, this.lastLoopReference, loopPeriod)
      : 0;

    // 循环外预先计算视图不变常量，消除每张卡片的重复三角函数与布局计算
    const listTargetRotY =
      this.listViewMode === 'vertical'
        ? Math.PI / 2
        : this.listViewMode === 'front'
          ? 0
          : Math.PI / 3.2;
    const expandedSpacing = this.isMobile
      ? this.cardMetrics.spacing * 0.85
      : this.cardMetrics.spacing;
    const visibleHalfWidthAt0 = this.getVisibleHalfWidthAtZ(0);
    const cullHalfWidth = this.getVisibleHalfWidthAtZ(-1.5) + this.cardMetrics.cardWidth * 1.5;

    let detailTargetX = 0;
    let detailTargetY = 0;
    let detailTargetZ = 0;
    let detailTargetScale = 1.0;

    if (this.state === VIEW_STATES.DETAIL) {
      detailTargetY = this.isMobile ? 1.3 : 0.15;
      detailTargetZ = this.isMobile ? 3.5 : 3.6;
      detailTargetScale = this.isMobile ? 0.76 : 0.92;

      if (this.canvas) {
        const width =
          this.viewportWidth || this.cachedCanvasRect?.width || window.innerWidth;
        const camZ = this.cameraTargetZ || this.camera.position.z;
        const dist = Math.max(camZ - detailTargetZ, 1.0);
        const fovRad = (this.camera.fov * Math.PI) / 180;
        const visibleHalfWidth = dist * Math.tan(fovRad / 2) * this.camera.aspect;

        if (this.isMobile) {
          const cardPixelWidth =
            ((this.cardMetrics.cardWidth * detailTargetScale) / (2 * visibleHalfWidth)) * width;
          const maxAllowedWidth = width * 0.82;
          if (cardPixelWidth > maxAllowedWidth && cardPixelWidth > 0) {
            detailTargetScale = detailTargetScale * (maxAllowedWidth / cardPixelWidth);
          }
        } else {
          const panelWidth = 344;
          const centerOffsetPx = panelWidth / 2;
          const ndcX = centerOffsetPx / (width / 2);
          detailTargetX = Math.max(0.6, Math.min(ndcX * visibleHalfWidth, 2.6));

          const baseDist = CAMERA_CONFIG.baseZ - 3.6;
          const zoomRatio = dist / baseDist;
          const compensatedScale = 0.92 * Math.min(Math.sqrt(zoomRatio), 1.25);

          const cardPixelWidth =
            ((this.cardMetrics.cardWidth * compensatedScale) / (2 * visibleHalfWidth)) * width;
          const maxAllowedWidth = (width - panelWidth) * 0.75;
          if (cardPixelWidth > maxAllowedWidth && cardPixelWidth > 0) {
            detailTargetScale = compensatedScale * (maxAllowedWidth / cardPixelWidth);
          } else {
            detailTargetScale = compensatedScale;
          }
        }
      }

      this.currentDetailTargetX = detailTargetX;
    }

    for (let i = 0; i < count; i++) {
      const mesh = meshes[i];
      const wasVisible = mesh.visible;
      let currentCircularRel: number | undefined;
      const dx =
        this.state === VIEW_STATES.LIST && isLoopActive
          ? this.getCircularDelta(i, this.scrollIndex, loopPeriod)
          : i - this.scrollIndex;

      let targetX = 0;
      let targetY = 0;
      let targetZ = 0;
      let targetRotY = 0;
      const targetRotX = 0;
      let targetScale = 1.0;

      if (this.state === VIEW_STATES.LIST) {
        mesh.visible = true;
        mesh.detailFadeMode = null;
        if ((mesh.cardOpacity ?? 1) < 1) {
          this.cardManager.setCardOpacity(mesh, 1);
        }
        currentCircularRel = isLoopActive ? dx : undefined;

        targetX = dx * currentSpacing;
        targetY = 0;
        targetZ = 0;
        targetRotY = listTargetRotY;
      } else if (this.state === VIEW_STATES.EXPANDED) {
        mesh.visible = true;
        mesh.detailFadeMode = null;
        if ((mesh.cardOpacity ?? 1) < 1) {
          this.cardManager.setCardOpacity(mesh, 1);
        }
        let expandedRel = isLoopActive
          ? this.getCircularDelta(i, this.selectedIndex, loopPeriod)
          : i - this.selectedIndex;

        if (
          isLoopActive &&
          i !== this.selectedIndex &&
          canSeamlessRingTransition &&
          mesh.lastCircularRel !== undefined &&
          Math.abs(expandedRel - loopPeriod / 2) < 1e-4 &&
          mesh.lastCircularRel - deltaRef < 0
        ) {
          expandedRel = -loopPeriod / 2;
        }
        currentCircularRel = isLoopActive ? expandedRel : undefined;

        if (i === this.selectedIndex) {
          targetX = 0;
          targetY = this.isMobile ? 0.2 : 0;
          targetZ = this.isMobile ? 1.0 : 1.2;
          targetScale = this.isMobile ? 1.0 : 1.15;
          targetRotY = !this.isZoomDragging ? (this.isFlipped ? Math.PI : 0) : mesh.targetRotationY;
        } else if (expandedRel < 0) {
          targetX = expandedRel * expandedSpacing - this.cardMetrics.expandedOffset;
          targetZ = -1.2;
          targetRotY = Math.PI / 2.8;
          targetScale = 0.9;
        } else {
          targetX = expandedRel * expandedSpacing + this.cardMetrics.expandedOffset;
          targetZ = -1.2;
          targetRotY = Math.PI / 3.5;
          targetScale = 0.9;
        }
      } else if (this.state === VIEW_STATES.DETAIL) {
        if (i === this.selectedIndex) {
          mesh.visible = true;
          targetX = detailTargetX;
          targetY = detailTargetY;
          targetZ = detailTargetZ;
          targetScale = detailTargetScale;
          targetRotY = !this.isZoomDragging ? (this.isFlipped ? Math.PI : 0) : mesh.targetRotationY;

          if (this.transitionDirection === 'next') {
            mesh.position.set(detailTargetX + 4.8, detailTargetY, detailTargetZ - 0.6);
            mesh.rotation.set(0, Math.PI / 10, 0);
            mesh.scale.set(
              detailTargetScale * 0.75,
              detailTargetScale * 0.75,
              detailTargetScale * 0.75
            );
            mesh.detailFadeMode = 'in';
            this.cardManager.setCardOpacity(mesh, 0);
          } else if (this.transitionDirection === 'prev') {
            mesh.position.set(detailTargetX - 4.8, detailTargetY, detailTargetZ - 0.6);
            mesh.rotation.set(0, -Math.PI / 10, 0);
            mesh.scale.set(
              detailTargetScale * 0.75,
              detailTargetScale * 0.75,
              detailTargetScale * 0.75
            );
            mesh.detailFadeMode = 'in';
            this.cardManager.setCardOpacity(mesh, 0);
          } else if (mesh.detailFadeMode !== 'in') {
            mesh.detailFadeMode = null;
            this.cardManager.setCardOpacity(mesh, 1);
          }
        } else {
          const isPrevExiting = this.transitionDirection === 'next' && i === this.selectedIndex - 1;
          const isNextExiting = this.transitionDirection === 'prev' && i === this.selectedIndex + 1;

          if (isPrevExiting) {
            mesh.visible = true;
            mesh.detailFadeMode = 'out';
            targetX = detailTargetX - 4.8;
            targetY = detailTargetY;
            targetZ = detailTargetZ - 0.6;
            targetRotY = -Math.PI / 10;
            targetScale = detailTargetScale * 0.75;
          } else if (isNextExiting) {
            mesh.visible = true;
            mesh.detailFadeMode = 'out';
            targetX = detailTargetX + 4.8;
            targetY = detailTargetY;
            targetZ = detailTargetZ - 0.6;
            targetRotY = Math.PI / 10;
            targetScale = detailTargetScale * 0.75;
          } else if (
            !immediate &&
            mesh.visible &&
            mesh.detailFadeMode === 'out' &&
            (mesh.cardOpacity ?? 1) > 0.02
          ) {
            // 连续快速切卡时，保留已在退场中的历史卡片继续滑出并平滑渐隐完，杜绝瞬间闪消
            const exitDir = mesh.position.x <= detailTargetX ? -1 : 1;
            targetX = detailTargetX + exitDir * 4.8;
            targetY = detailTargetY;
            targetZ = detailTargetZ - 0.6;
            targetRotY = exitDir * (Math.PI / 10);
            targetScale = detailTargetScale * 0.75;
          } else {
            const detailRel = isLoopActive
              ? this.getCircularDelta(i, this.selectedIndex, loopPeriod)
              : i - this.selectedIndex;
            mesh.visible = false;
            mesh.detailFadeMode = null;
            if ((mesh.cardOpacity ?? 1) < 1) {
              this.cardManager.setCardOpacity(mesh, 1);
            }
            targetX = detailRel * 8.0;
            targetY = 0;
            targetZ = -15;
            targetRotY = 0;
            targetScale = 0.5;
          }
        }
      }

      if (this.bookTransitionManager.isCoverOpen) {
        mesh.visible = false;
        if (mesh.reflectionMesh) {
          mesh.reflectionMesh.visible = false;
        }
      }

      const prevTargetX = mesh.targetPosition.x;
      if (canSeamlessListWrap && Math.abs(targetX - prevTargetX) > loopWorldWidth * 0.5) {
        // 卡片在视口外完成环形回绕时直接平移当前坐标，杜绝跨屏飞越闪影
        if (isLoopSpanStable) {
          mesh.position.x += targetX > prevTargetX ? loopWorldWidth : -loopWorldWidth;
        } else {
          mesh.position.x = targetX;
        }
      } else if (canSeamlessRingTransition && currentCircularRel !== undefined) {
        const isEligibleCard = this.state === VIEW_STATES.LIST || i !== this.selectedIndex;
        const expectedRel =
          mesh.lastCircularRel !== undefined ? mesh.lastCircularRel - deltaRef : undefined;
        const relWrapDiff = expectedRel !== undefined ? currentCircularRel - expectedRel : 0;
        const wrapThreshold = Math.min(loopPeriod, this.lastLoopPeriod) * 0.5;
        const hasWrapped =
          isEligibleCard && expectedRel !== undefined && Math.abs(relWrapDiff) > wrapThreshold;
        const isHiddenDetailCrossSide =
          this.lastLayoutState === VIEW_STATES.DETAIL &&
          this.state === VIEW_STATES.LIST &&
          !wasVisible &&
          mesh.position.x * targetX < 0 &&
          Math.abs(mesh.position.x) > visibleHalfWidthAt0;

        if (hasWrapped || isHiddenDetailCrossSide) {
          // 跨状态或环形对极回绕的卡片直接从对应侧视口外切入，避免后台跨屏飞越残影
          const offscreenEdgeX = this.getVisibleHalfWidthAtZ(targetZ) + this.cardMetrics.cardWidth;
          const enterFromRight = hasWrapped ? relWrapDiff > 0 : targetX > 0;
          mesh.position.x = enterFromRight
            ? Math.max(targetX, offscreenEdgeX)
            : Math.min(targetX, -offscreenEdgeX);
          mesh.position.y = targetY;
          mesh.position.z = targetZ;
          mesh.rotation.y = targetRotY;
          mesh.rotation.x = targetRotX;
          mesh.scale.set(targetScale, targetScale, targetScale);
        }
      }

      if (isCircularState) {
        mesh.lastCircularRel = isLoopActive ? currentCircularRel : undefined;
      }

      mesh.targetPosition.set(targetX, targetY, targetZ);
      if (!this.isZoomDragging || i !== this.selectedIndex) {
        mesh.targetRotationY = targetRotY;
        mesh.targetRotationX = targetRotX;
      }
      mesh.targetScale = targetScale;

      if (immediate || this.bookTransitionManager.isCoverOpen) {
        mesh.position.copy(mesh.targetPosition);
        mesh.rotation.y = mesh.targetRotationY;
        mesh.rotation.x = mesh.targetRotationX;
        mesh.scale.set(targetScale, targetScale, targetScale);
        mesh.detailFadeMode = null;
        if ((mesh.cardOpacity ?? 1) < 1) {
          this.cardManager.setCardOpacity(mesh, 1);
        }
        if (!this.bookTransitionManager.isCoverOpen && isCircularState) {
          mesh.visible = Math.abs(mesh.position.x) <= cullHalfWidth;
        }
      }
    }

    this.lastLayoutState = this.state;
    if (isCircularState) {
      this.wasLoopScrollActive = isLoopActive;
      this.lastLoopWorldWidth = loopWorldWidth;
      this.lastLoopPeriod = isLoopActive ? loopPeriod : 0;
      this.lastLoopReference = currentLoopReference;
    }
    this.transitionDirection = null;
  }

  // 帧率无关的动画主循环与惯性物理模拟（按需调度，静止自动休眠）
  private animate(): void {
    if (this.isDestroyed || this.isPaused) {
      this.animId = null;
      return;
    }
    this.animId = null;
    this.needsRender = false;

    const now = performance.now();
    const dt =
      this.lastFrameTime !== null
        ? Math.min(Math.max((now - this.lastFrameTime) / 1000, 0), 0.05)
        : 0;
    this.lastFrameTime = now;
    const frameScale = dt > 0 ? dt * 60 : 1;
    const cardLerpFactor = getFrameLerpFactor(LERP_CONFIG.cardSpeed, frameScale);
    const cameraLerpFactor = getFrameLerpFactor(LERP_CONFIG.cameraSpeed, frameScale);

    // 书本翻开与光盘飞行动画接管渲染
    if (this.bookTransitionManager.isCoverOpen || this.bookTransitionManager.isTransitioning) {
      const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
      this.bookTransitionManager.update(
        now,
        this.camera,
        this.isNarrowLayout(),
        cardLerpFactor,
        this.cardManager.getPlasticEdgeMat(),
        this.currentThemeMode,
        this.scene,
        selectedMesh,
        this.hideCardsForTransition,
        this.renderer,
        frameScale
      );
      this.renderer.render(this.scene, this.camera);
      if (
        (this.bookTransitionManager.needsAnimationFrame() ||
          this.bookTransitionManager.state === 'idle' ||
          this.needsRender) &&
        !this.isPaused &&
        !this.isDestroyed &&
        this.animId === null
      ) {
        this.animId = requestAnimationFrame(this.boundAnimate);
      }
      return;
    }

    let hasActiveMotion = false;
    let anyCardMoved = false;

    const isTrackpadDirect =
      this.state === VIEW_STATES.LIST &&
      !this.isDragging &&
      this.lastTrackpadScrollTime > 0 &&
      now - this.lastTrackpadScrollTime < SCROLL_CONFIG.trackpadDirectWindowMs;

    const count = this.cardManager.getMovies().length;
    const isLoopActive = this.loopScroll && count > 1;
    const isTrackpadAutoScrollCooling =
      this.lastTrackpadScrollTime > 0 &&
      now - this.lastTrackpadScrollTime < SCROLL_CONFIG.trackpadAutoScrollCooldownMs;

    // 1. 惯性物理模拟与循环自动滚动
    if (this.state === VIEW_STATES.LIST) {
      if (this.isDragging || isTrackpadDirect) {
        hasActiveMotion = true;
      }

      if (Math.abs(this.scrollVelocity) > 0.0001) {
        hasActiveMotion = true;
        this.autoScrollSpeedFactor = 0;
        const decay = Math.pow(SCROLL_CONFIG.friction, frameScale);
        const stepFactor = (1 - decay) / (1 - SCROLL_CONFIG.friction);
        this.targetScrollIndex += this.scrollVelocity * stepFactor;
        if (!isLoopActive) {
          const maxIndex = Math.max(count - 1, 0);
          if (this.targetScrollIndex <= 0) {
            this.targetScrollIndex = 0;
            if (this.scrollVelocity < 0) {
              this.scrollVelocity = 0;
            }
          } else if (this.targetScrollIndex >= maxIndex) {
            this.targetScrollIndex = maxIndex;
            if (this.scrollVelocity > 0) {
              this.scrollVelocity = 0;
            }
          }
        }
        this.scrollVelocity *= decay;
      } else {
        this.scrollVelocity = 0;
        if (isLoopActive && !this.isDragging && !isTrackpadAutoScrollCooling) {
          if (!this.isHoveringCover || this.autoScrollSpeedFactor > 0) {
            hasActiveMotion = true;
          }
          if (dt > 0) {
            const targetFactor = this.isHoveringCover ? 0 : 1;
            const easeRate =
              targetFactor < this.autoScrollSpeedFactor
                ? SCROLL_CONFIG.autoScrollEaseOutRate
                : SCROLL_CONFIG.autoScrollEaseInRate;
            this.autoScrollSpeedFactor +=
              (targetFactor - this.autoScrollSpeedFactor) * (1 - Math.exp(-easeRate * dt));
            if (targetFactor === 0 && this.autoScrollSpeedFactor < 0.002) {
              this.autoScrollSpeedFactor = 0;
            } else if (targetFactor === 1 && 1 - this.autoScrollSpeedFactor < 0.002) {
              this.autoScrollSpeedFactor = 1;
            }
            if (this.autoScrollSpeedFactor > 0) {
              const currentSpacing = this.getCurrentListSpacing();
              this.targetScrollIndex +=
                ((SCROLL_CONFIG.autoScrollWorldSpeed * this.autoScrollSpeedFactor) /
                  currentSpacing) *
                dt;
            }
          }
        } else {
          this.autoScrollSpeedFactor = 0;
          if (isLoopActive && !this.isDragging && isTrackpadAutoScrollCooling) {
            hasActiveMotion = true;
          }
        }
      }

      const diff = this.targetScrollIndex - this.scrollIndex;
      if (Math.abs(diff) > 0.0001) {
        hasActiveMotion = true;
        if (isTrackpadDirect) {
          // 触控板横向直驱阶段直接同步逻辑滚动位置，消除第一级 Lerp 滞后
          this.continuousScrollOffset += diff;
          this.scrollIndex = this.targetScrollIndex;
        } else {
          const step = diff * getFrameLerpFactor(SCROLL_CONFIG.followSpeed, frameScale);
          this.continuousScrollOffset += step;
          this.scrollIndex += step;
        }
        this.emitScrollProgress();

        let nextSelectedIndex: number;
        if (isLoopActive) {
          const loopPeriod = this.getLoopPeriod(count, this.getCurrentListSpacing());
          if (this.scrollIndex >= loopPeriod || this.scrollIndex < 0) {
            const shift = Math.floor(this.scrollIndex / loopPeriod) * loopPeriod;
            this.scrollIndex -= shift;
            this.targetScrollIndex -= shift;
            if (this.isDragging) {
              this.dragStartScroll -= shift;
            }
          }
          nextSelectedIndex = this.resolveNearestCardIndex(this.scrollIndex, count, loopPeriod);
        } else {
          nextSelectedIndex = Math.round(this.scrollIndex);
        }

        this.updateCardPositions();

        if (
          nextSelectedIndex !== this.selectedIndex &&
          nextSelectedIndex >= 0 &&
          nextSelectedIndex < count
        ) {
          this.selectedIndex = nextSelectedIndex;
          this.emitCurrentMovieChange();
        }
      } else if (diff !== 0 && !this.isDragging) {
        this.continuousScrollOffset += diff;
        this.scrollIndex = this.targetScrollIndex;
        this.emitScrollProgress();
        this.updateCardPositions();
      }
    }

    // 2. 顺滑 Lerp 运动插值（仅改变 camera.position.z 不影响视锥投影矩阵）
    const camZDiff = this.cameraTargetZ - this.camera.position.z;
    if (Math.abs(camZDiff) > 0.0005) {
      this.camera.position.z += camZDiff * cameraLerpFactor;
      hasActiveMotion = true;
    } else {
      this.camera.position.z = this.cameraTargetZ;
    }

    const cardPosXLerpFactor = isTrackpadDirect
      ? getFrameLerpFactor(SCROLL_CONFIG.trackpadCardSpeed, frameScale)
      : cardLerpFactor;

    const meshes = this.cardManager.getCardMeshes();
    const isDetailState = this.state === VIEW_STATES.DETAIL;
    const cullHalfWidth = isDetailState
      ? 0
      : this.getVisibleHalfWidthAtZ(-1.5) + this.cardMetrics.cardWidth * 1.5;

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      if (isDetailState && !mesh.visible) continue;

      const dx = mesh.targetPosition.x - mesh.position.x;
      const dy = mesh.targetPosition.y - mesh.position.y;
      const dz = mesh.targetPosition.z - mesh.position.z;
      const dRotY = mesh.targetRotationY - mesh.rotation.y;
      const dRotX = mesh.targetRotationX - mesh.rotation.x;
      const dScale = mesh.targetScale - mesh.scale.x;

      if (
        Math.abs(dx) > 0.0005 ||
        Math.abs(dy) > 0.0005 ||
        Math.abs(dz) > 0.0005 ||
        Math.abs(dRotY) > 0.0005 ||
        Math.abs(dRotX) > 0.0005 ||
        Math.abs(dScale) > 0.0005
      ) {
        mesh.position.x += dx * cardPosXLerpFactor;
        mesh.position.y += dy * cardLerpFactor;
        mesh.position.z += dz * cardLerpFactor;

        mesh.rotation.y += dRotY * cardLerpFactor;
        mesh.rotation.x += dRotX * cardLerpFactor;

        const nextScale = mesh.scale.x + dScale * cardLerpFactor;
        mesh.scale.set(nextScale, nextScale, nextScale);

        anyCardMoved = true;
        hasActiveMotion = true;
      } else {
        mesh.position.copy(mesh.targetPosition);
        mesh.rotation.y = mesh.targetRotationY;
        mesh.rotation.x = mesh.targetRotationX;
        mesh.scale.set(mesh.targetScale, mesh.targetScale, mesh.targetScale);
      }

      if (isDetailState) {
        const distFromCenter = Math.abs(mesh.position.x - this.currentDetailTargetX);
        if (mesh.userData.index === this.selectedIndex) {
          if (mesh.detailFadeMode === 'in') {
            if (distFromCenter <= 0.15) {
              mesh.detailFadeMode = null;
              this.cardManager.setCardOpacity(mesh, 1);
            } else {
              const inProgress = 1 - Math.min(Math.max((distFromCenter - 0.6) / 4.2, 0), 1);
              this.cardManager.setCardOpacity(mesh, Math.pow(inProgress, 0.75));
              hasActiveMotion = true;
            }
          }
        } else {
          // 退场卡片随向左/右滑出距离平滑渐隐至完全透明后再隐藏，消除突然闪消
          const fadeEndDist = 4.4;
          const outProgress = Math.min(Math.max(distFromCenter / fadeEndDist, 0), 1);
          const fadeOpacity = Math.pow(1 - outProgress, 1.8);
          if (fadeOpacity <= 0.012 || distFromCenter >= fadeEndDist) {
            mesh.visible = false;
            mesh.detailFadeMode = null;
            this.cardManager.setCardOpacity(mesh, 1);
          } else {
            this.cardManager.setCardOpacity(mesh, fadeOpacity);
            hasActiveMotion = true;
          }
        }
      } else {
        mesh.visible = Math.abs(mesh.position.x) <= cullHalfWidth;
      }

      if (mesh.visible) {
        mesh.texturesUploaded = true;
      }
    }

    if (
      this.state === VIEW_STATES.LIST &&
      isLoopActive &&
      this.isPointerOnCanvas &&
      !this.isDragging &&
      (anyCardMoved || this.autoScrollSpeedFactor > 0)
    ) {
      this.refreshHoverStateAtLastPointer();
      if (!this.isHoveringCover) {
        hasActiveMotion = true;
      }
    }

    // 倒影动态衰减与深度排序更新
    this.cardManager.updateReflectionDynamics(this.selectedIndex, this.state);

    // 3. 详情模式 (DETAIL) 边界回弹阻尼物理模拟
    if (this.state === VIEW_STATES.DETAIL) {
      if (
        Math.abs(this.boundaryBounceOffset) > 0.0001 ||
        Math.abs(this.boundaryBounceVelocity) > 0.0001
      ) {
        hasActiveMotion = true;
        const springForce = -BOUNCE_CONFIG.stiffness * this.boundaryBounceOffset;
        this.boundaryBounceVelocity =
          (this.boundaryBounceVelocity + springForce * frameScale) *
          Math.pow(BOUNCE_CONFIG.damping, frameScale);
        this.boundaryBounceOffset += this.boundaryBounceVelocity * frameScale;
        this.boundaryBounceOffset = THREE.MathUtils.clamp(
          this.boundaryBounceOffset,
          -BOUNCE_CONFIG.maxOffset,
          BOUNCE_CONFIG.maxOffset
        );

        if (
          Math.abs(this.boundaryBounceOffset) < 0.0005 &&
          Math.abs(this.boundaryBounceVelocity) < 0.0005
        ) {
          this.boundaryBounceOffset = 0;
          this.boundaryBounceVelocity = 0;
        }
      }
    } else {
      this.boundaryBounceOffset = 0;
      this.boundaryBounceVelocity = 0;
    }

    if (this.isZoomDragging) {
      hasActiveMotion = true;
    }

    const hasBounce =
      this.state === VIEW_STATES.DETAIL && Math.abs(this.boundaryBounceOffset) > 0.0001;
    const selectedMesh = hasBounce ? meshes[this.selectedIndex] : null;

    let appliedBounceX = 0;
    let appliedBounceRotY = 0;

    if (selectedMesh && selectedMesh.visible) {
      appliedBounceX = this.boundaryBounceOffset;
      selectedMesh.position.x += appliedBounceX;

      if (!this.isZoomDragging) {
        const tiltSign = this.isFlipped ? -1 : 1;
        appliedBounceRotY = -this.boundaryBounceOffset * BOUNCE_CONFIG.tiltRatio * tiltSign;
        selectedMesh.rotation.y += appliedBounceRotY;
      }
    }

    this.renderer.render(this.scene, this.camera);

    if (selectedMesh && selectedMesh.visible) {
      selectedMesh.position.x -= appliedBounceX;
      selectedMesh.rotation.y -= appliedBounceRotY;
    }

    if ((hasActiveMotion || this.needsRender) && !this.isPaused && !this.isDestroyed && this.animId === null) {
      this.animId = requestAnimationFrame(this.boundAnimate);
    } else if (
      !hasActiveMotion &&
      !this.needsRender &&
      !this.isPaused &&
      !this.isDestroyed &&
      this.state === VIEW_STATES.DETAIL &&
      !this.bookTransitionManager.isCoverOpen &&
      !this.bookTransitionManager.isTransitioning
    ) {
      // 详情切卡动画完全静止进入休眠后，再触发空闲分步预热（相邻卡片纹理预上传 + 展开贴图缓存）
      this.scheduleBookPrewarm();
    }
  }

  // 根据视口宽高比与当前模式更新相机目标 Z 轴距离
  private updateCameraTargetZ(immediate = false): void {
    if (!this.canvas) return;
    const aspect = this.camera.aspect;
    const baseCamZ = CAMERA_CONFIG.baseZ;
    let targetCamZ = baseCamZ;
    if (aspect < 1.6) {
      const maxZoomFactor = this.state === VIEW_STATES.DETAIL ? 1.3 : 1.55;
      const zoomFactor = Math.min(1.45 / Math.max(aspect, 0.45), maxZoomFactor);
      targetCamZ = baseCamZ * zoomFactor;
    }
    this.cameraTargetZ = Math.min(Math.max(targetCamZ, 9.0), 16.0);
    if (immediate) {
      this.camera.position.z = this.cameraTargetZ;
    }
  }

  // 判断当前容器是否处于窄屏上下堆叠布局 (< 768px)
  private isNarrowLayout(): boolean {
    return this.isMobile;
  }

  /**
   * 响应容器尺寸变化
   * @param immediate 是否立即重置相机与卡片位置
   */
  public onResize(immediate: boolean | unknown = false): void {
    if (this.isDestroyed || !this.canvas) return;

    const rect = this.refreshCanvasRect();
    const width = this.viewportWidth || rect.width || window.innerWidth;
    const height = this.viewportHeight || rect.height || window.innerHeight;

    if (width === 0 || height === 0) return;

    const isImmediate = immediate === true;
    this.isMobile = width < 768;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.updateCameraTargetZ(isImmediate);
    this.updateCardPositions(isImmediate);

    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
    this.bookTransitionManager.onResize(this.camera, selectedMesh, this.isMobile, this.renderer);

    const pixelRatio = this.renderer.getPixelRatio();
    const physicalWidth = Math.floor(width * pixelRatio);
    const physicalHeight = Math.floor(height * pixelRatio);

    if (this.canvas.width !== physicalWidth || this.canvas.height !== physicalHeight) {
      this.renderer.setSize(width, height);
      this.renderer.render(this.scene, this.camera);
    }
    this.requestRender();
  }

  /**
   * 执行书本翻开展开动画并平滑过渡到视频播放
   * @param options 过渡参数与完成回调
   */
  public playBookOpenTransition(options: BookOpenTransitionOptions): void {
    this.cancelBookPrewarm();
    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
    if (selectedMesh) {
      selectedMesh.detailFadeMode = null;
      this.cardManager.setCardOpacity(selectedMesh, 1);
    }
    this.bookTransitionManager.play(
      options,
      selectedMesh,
      this.cardManager.getPlasticEdgeMat(),
      this.currentThemeMode,
      this.scene,
      this.hideCardsForTransition,
      this.isNarrowLayout(),
      this.renderer
    );
    this.requestRender();
  }

  // 重置书本翻开展开状态，安全卸载 3D 装配体
  public resetBookOpenTransition(): void {
    this.cancelBookPrewarm();
    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
    this.bookTransitionManager.reset(selectedMesh, this.scene);

    this.camera.position.set(0, 0.2, this.cameraTargetZ);

    this.setCanvasCursor('default');
    this.updateCardPositions(true);
    this.renderer.render(this.scene, this.camera);
    this.requestRender();
  }

  // 打开当前选中卡片的封面并展开停留
  public openCover(): void {
    this.cancelBookPrewarm();
    this.resetWheelGestureState();
    if (this.state !== VIEW_STATES.DETAIL) {
      this.setState(VIEW_STATES.DETAIL);
    }
    const currentMovie = this.cardManager.getMovies()[this.selectedIndex];
    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
    if (!currentMovie || !selectedMesh) return;

    selectedMesh.detailFadeMode = null;
    this.cardManager.setCardOpacity(selectedMesh, 1);

    this.bookTransitionManager.openCover(
      { movie: currentMovie },
      selectedMesh,
      this.cardManager.getPlasticEdgeMat(),
      this.currentThemeMode,
      this.scene,
      this.hideCardsForTransition,
      this.isNarrowLayout(),
      this.renderer
    );
    this.requestRender();
  }

  // 关闭展开的封面
  public closeCover(): void {
    this.resetWheelGestureState();
    const selectedMesh = this.cardManager.getCardMeshes()[this.selectedIndex];
    this.bookTransitionManager.closeCover(selectedMesh);
    this.requestRender();
  }

  // 获取封面当前是否已展开
  public get isCoverOpen(): boolean {
    return this.bookTransitionManager.isCoverOpen;
  }

  // 完全销毁场景并释放全部 WebGL 资源
  public destroy(): void {
    this.isDestroyed = true;
    this.cancelBookPrewarm();
    this.bookTransitionManager.destroy(this.scene);
    this.boundaryBounceOffset = 0;
    this.boundaryBounceVelocity = 0;
    this.activePointerId = null;
    this.currentLoadSession++;

    if (this.animId !== null) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }

    window.removeEventListener('resize', this.boundOnResize);
    this.canvas.removeEventListener('wheel', this.boundOnWheel);
    this.canvas.removeEventListener('pointerdown', this.boundOnPointerDown);
    window.removeEventListener('pointermove', this.boundOnPointerMove);
    window.removeEventListener('pointerup', this.boundOnPointerUp);
    window.removeEventListener('pointercancel', this.boundOnPointerUp);
    this.canvas.removeEventListener('pointerleave', this.boundOnPointerLeave);
    this.canvas.removeEventListener('click', this.boundOnClick);

    this.cardManager.destroy();

    if (this.renderer) {
      this.renderer.dispose();
    }
  }
}
