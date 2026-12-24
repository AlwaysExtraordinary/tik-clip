/**
 * @file cardManager.ts
 * @description 3D Coverflow 卡片实体模型与磨砂倒影生命周期管理器
 * 负责卡片立方体构建、6 面材质映射、倒影反转镜像几何体、Alpha 渐变透明贴图、
 * 降采样高斯模糊纹理缓存、并发批处理异步加载与 WebGL 显存深度安全释放。
 */

import * as THREE from 'three';
import { Video } from '@/types/video';
import { getVideoDisplayTitle } from '@/services/fileSystem/index';
import {
  CoverflowCardMetrics,
  DEFAULT_COVER_ASPECT_RATIO,
  getCoverflowCardMetrics,
} from '@/utils/coverAspectRatio';
import { CoverflowMovie, VIEW_STATES, ViewState } from '../types';
import { REFLECTION_CONFIG, THEME_CONFIG } from './config';
import { processCoverSpreadTexture } from './textureProcessor';
import { CardMesh, ThemeMode } from './types';

/**
 * 3D Coverflow 卡片与倒影网格管理器
 * 负责立方体模型生成、双面/书脊纹理裁切、磨砂倒影构建、主题同步与资源深度释放
 */
export class CardManager {
  private cardMeshes: CardMesh[] = [];
  private movies: CoverflowMovie[] = [];
  private meshCache: Map<string, CardMesh> = new Map();
  private cardMetrics: CoverflowCardMetrics;

  // Three.js 核心几何体与共享材质
  private boxGeometry!: THREE.BoxGeometry;
  private reflectionGeometry!: THREE.BoxGeometry;
  private reflectionAlphaMap!: THREE.CanvasTexture;
  private plasticEdgeMat!: THREE.MeshBasicMaterial;

  private reflectionBaseOpacity: number = REFLECTION_CONFIG.opacityDark;
  private blurCovers = false;

  constructor(
    initialMetrics: CoverflowCardMetrics = getCoverflowCardMetrics(DEFAULT_COVER_ASPECT_RATIO)
  ) {
    this.cardMetrics = initialMetrics;
    this.initGeometryAndMaterials();
  }

  // 构建主卡片与镜像倒影立方体几何体
  private buildCardGeometries(): void {
    const { cardWidth: width, cardHeight: height, cardDepth: depth } = this.cardMetrics;
    this.boxGeometry = new THREE.BoxGeometry(width, height, depth);

    // 创建镜像反转的 BoxGeometry，顶点 Y 坐标取负
    this.reflectionGeometry = this.boxGeometry.clone();
    const pos = this.reflectionGeometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, -pos.getY(i));
    }
    pos.needsUpdate = true;

    // 翻转三角形索引环绕方向，确保法线指向模型外部，适配标准 FrontSide 面剔除
    const index = this.reflectionGeometry.index;
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        const b = index.getX(i + 1);
        const c = index.getX(i + 2);
        index.setX(i + 1, c);
        index.setX(i + 2, b);
      }
      index.needsUpdate = true;
    }
    this.reflectionGeometry.computeVertexNormals();
  }

  // 初始化立方体与镜像几何体、Alpha渐变贴图及塑料材质
  private initGeometryAndMaterials(): void {
    this.buildCardGeometries();

    // 2. 构造倒影渐隐 Alpha 渐变贴图
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0.0, 'rgb(0, 0, 0)');
      grad.addColorStop(0.45, 'rgb(0, 0, 0)');
      grad.addColorStop(0.7, 'rgb(35, 35, 35)');
      grad.addColorStop(0.88, 'rgb(120, 120, 120)');
      grad.addColorStop(1.0, 'rgb(200, 200, 200)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1, 256);
    }

    this.reflectionAlphaMap = new THREE.CanvasTexture(canvas);
    this.reflectionAlphaMap.wrapS = THREE.ClampToEdgeWrapping;
    this.reflectionAlphaMap.wrapT = THREE.ClampToEdgeWrapping;
    this.reflectionAlphaMap.minFilter = THREE.LinearFilter;
    this.reflectionAlphaMap.magFilter = THREE.LinearFilter;

    // 3. 塑料边框默认材质（用于书本展开装配体参考色及主题色源）
    this.plasticEdgeMat = new THREE.MeshBasicMaterial({
      color: THEME_CONFIG.plasticEdgeDark,
    });
  }

  /**
   * 更新卡片几何比例配置，清空已有网格缓存并重建共享立方体与倒影几何体
   * @param metrics 新的卡片尺寸配置
   */
  public setCardMetrics(metrics: CoverflowCardMetrics): void {
    this.cardMetrics = metrics;
    this.clearCache();
    this.boxGeometry?.dispose();
    this.reflectionGeometry?.dispose();
    this.buildCardGeometries();
  }

  /**
   * 切换封面模糊状态并清空纹理缓存，以便按新清晰度重建卡片材质
   * @param enabled 是否开启模糊封面
   */
  public setBlurCovers(enabled: boolean): void {
    if (this.blurCovers === enabled) return;
    this.blurCovers = enabled;
    this.clearCache();
  }

  // 为倒影生成带有微磨砂高斯模糊的降采样纹理 Canvas
  private createBlurredCanvas(source: HTMLCanvasElement, blurRadius: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(32, Math.round(source.width * 0.5));
    canvas.height = Math.max(32, Math.round(source.height * 0.5));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      if (blurRadius > 0) {
        ctx.filter = `blur(${blurRadius}px)`;
      }
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    return canvas;
  }

  /**
   * 为单个电影构建 3D 卡片实体模型与倒影模型
   * @param movie 电影数据
   * @param index 卡片索引
   */
  public async createCardMesh(movie: CoverflowMovie, index: number): Promise<CardMesh | null> {
    try {
      const { frontCanvas, spineCanvas, backCanvas } = await processCoverSpreadTexture(
        movie.textureUrl,
        movie.title,
        this.cardMetrics.aspectRatio,
        this.blurCovers
      );

      const frontTex = new THREE.CanvasTexture(frontCanvas);
      const spineTex = new THREE.CanvasTexture(spineCanvas);
      const backTex = new THREE.CanvasTexture(backCanvas);

      [frontTex, spineTex, backTex].forEach((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
      });

      // 立方体 6 面材质映射（每张卡片持有独立边框材质，避免单卡淡入淡出污染其他卡片）
      const cardEdgeMat = new THREE.MeshBasicMaterial({
        color: this.plasticEdgeMat.color.getHex(),
      });
      const materials: THREE.Material[] = [
        cardEdgeMat,
        new THREE.MeshBasicMaterial({ map: spineTex }),
        cardEdgeMat,
        cardEdgeMat,
        new THREE.MeshBasicMaterial({ map: frontTex }),
        new THREE.MeshBasicMaterial({ map: backTex }),
      ];

      const mesh = new THREE.Mesh(this.boxGeometry, materials) as unknown as CardMesh;
      mesh.userData = { index, movie };
      mesh.edgeMaterial = cardEdgeMat;
      mesh.cardOpacity = 1;
      mesh.detailFadeMode = null;
      mesh.texturesUploaded = false;

      // 为倒影生成带有微磨砂高斯模糊的材质纹理
      const spineBlurRadius = Math.max(1, Math.round(REFLECTION_CONFIG.blurRadius * 0.5));
      const refFrontCanvas = this.createBlurredCanvas(frontCanvas, REFLECTION_CONFIG.blurRadius);
      const refSpineCanvas = this.createBlurredCanvas(spineCanvas, spineBlurRadius);
      const refBackCanvas = this.createBlurredCanvas(backCanvas, REFLECTION_CONFIG.blurRadius);

      const refFrontTex = new THREE.CanvasTexture(refFrontCanvas);
      const refSpineTex = new THREE.CanvasTexture(refSpineCanvas);
      const refBackTex = new THREE.CanvasTexture(refBackCanvas);

      [refFrontTex, refSpineTex, refBackTex].forEach((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
      });

      // 倒影 6 面材质映射（独立边框倒影材质，确保双卡交替淡出/淡入时倒影透明度互不干扰）
      const cardReflectionEdgeMat = new THREE.MeshBasicMaterial({
        color: this.plasticEdgeMat.color.getHex(),
        alphaMap: this.reflectionAlphaMap,
        transparent: true,
        opacity: this.reflectionBaseOpacity,
        depthWrite: true,
        alphaTest: 0.001,
      });
      const reflectionMaterials: THREE.MeshBasicMaterial[] = [
        cardReflectionEdgeMat,
        new THREE.MeshBasicMaterial({
          map: refSpineTex,
          alphaMap: this.reflectionAlphaMap,
          transparent: true,
          opacity: this.reflectionBaseOpacity,
          depthWrite: true,
          alphaTest: 0.001,
        }),
        cardReflectionEdgeMat,
        cardReflectionEdgeMat,
        new THREE.MeshBasicMaterial({
          map: refFrontTex,
          alphaMap: this.reflectionAlphaMap,
          transparent: true,
          opacity: this.reflectionBaseOpacity,
          depthWrite: true,
          alphaTest: 0.001,
        }),
        new THREE.MeshBasicMaterial({
          map: refBackTex,
          alphaMap: this.reflectionAlphaMap,
          transparent: true,
          opacity: this.reflectionBaseOpacity,
          depthWrite: true,
          alphaTest: 0.001,
        }),
      ];

      const reflectionMesh = new THREE.Mesh(this.reflectionGeometry, reflectionMaterials);
      reflectionMesh.position.set(0, -this.cardMetrics.cardHeight - REFLECTION_CONFIG.gap, 0);
      // 倒影相对父卡片局部变换恒定，关闭自动局部矩阵计算，仅随父级自动更新世界矩阵
      reflectionMesh.matrixAutoUpdate = false;
      reflectionMesh.updateMatrix();
      reflectionMesh.userData = { index, movie, isReflection: true };
      reflectionMesh.raycast = () => {};
      mesh.add(reflectionMesh);

      mesh.reflectionMesh = reflectionMesh;
      mesh.reflectionMaterials = reflectionMaterials;
      mesh.reflectionEdgeMaterial = cardReflectionEdgeMat;
      mesh.lastReflectionOpacity = this.reflectionBaseOpacity;

      mesh.targetPosition = new THREE.Vector3();
      mesh.targetRotationY = 0;
      mesh.targetRotationX = 0;
      mesh.targetScale = 1.0;

      return mesh;
    } catch (err) {
      console.warn(`Failed to process cover texture for movie "${movie.title}":`, err);
      return null;
    }
  }

  /**
   * 获取指定电影 ID 对应的缓存卡片网格
   * @param movieId 视频/电影唯一标识
   */
  public getCachedMesh(movieId: string): CardMesh | undefined {
    return this.meshCache.get(movieId);
  }

  /**
   * 构建并缓存单个电影的 3D 卡片实体与倒影模型
   * @param movie 电影数据
   * @param index 卡片索引
   */
  public async createAndCacheCardMesh(
    movie: CoverflowMovie,
    index: number
  ): Promise<CardMesh | null> {
    const existing = this.meshCache.get(movie.id);
    if (existing) {
      this.disposeMesh(existing);
    }
    const mesh = await this.createCardMesh(movie, index);
    if (mesh) {
      this.meshCache.set(movie.id, mesh);
    }
    return mesh;
  }

  /**
   * 切换亮色/暗色主题，同步材质颜色与倒影透明度
   * @param themeMode 主题模式
   * @param plasticEdgeColor 可选的自定义塑料边缘色（跟随当前主题色板）
   */
  public setTheme(themeMode: ThemeMode, plasticEdgeColor?: string): void {
    const isDark = themeMode === 'dark';
    const plasticColor =
      plasticEdgeColor || (isDark ? THEME_CONFIG.plasticEdgeDark : THEME_CONFIG.plasticEdgeLight);

    if (this.plasticEdgeMat) {
      this.plasticEdgeMat.color.set(plasticColor);
    }

    this.reflectionBaseOpacity = isDark
      ? REFLECTION_CONFIG.opacityDark
      : REFLECTION_CONFIG.opacityLight;

    // 同步更新缓存中所有网格的边框配色与倒影材质透明度
    this.meshCache.forEach((mesh) => {
      if (mesh.edgeMaterial) {
        mesh.edgeMaterial.color.set(plasticColor);
      }
      if (mesh.reflectionEdgeMaterial) {
        mesh.reflectionEdgeMaterial.color.set(plasticColor);
      }
      const fade = mesh.cardOpacity ?? 1;
      const effectiveOpacity = this.reflectionBaseOpacity * fade;
      mesh.lastReflectionOpacity = effectiveOpacity;
      if (mesh.reflectionMaterials) {
        mesh.reflectionMaterials[0].opacity = effectiveOpacity;
        mesh.reflectionMaterials[1].opacity = effectiveOpacity;
        mesh.reflectionMaterials[4].opacity = effectiveOpacity;
        mesh.reflectionMaterials[5].opacity = effectiveOpacity;
      }
    });
  }

  /**
   * 平滑设置单张卡片本体的不透明度（用于详情模式切卡退场渐隐与入场渐显）
   * @param mesh 目标卡片网格
   * @param opacity 不透明度 [0, 1]
   */
  public setCardOpacity(mesh: CardMesh, opacity: number): void {
    const clamped = Math.max(0, Math.min(1, opacity));
    const prev = mesh.cardOpacity ?? 1;
    if (Math.abs(prev - clamped) < 0.002 && (clamped !== 1 || prev === 1)) {
      return;
    }
    mesh.cardOpacity = clamped;

    const isTransparent = clamped < 0.999;
    const mats = mesh.material as THREE.MeshBasicMaterial[];
    if (!Array.isArray(mats)) return;

    // 仅遍历去重后的 4 个材质槽位（0/2/3 共用 cardEdgeMat）
    const uniqueIndices = [0, 1, 4, 5];
    for (let i = 0; i < uniqueIndices.length; i++) {
      const mat = mats[uniqueIndices[i]];
      if (!mat) continue;
      mat.opacity = clamped;
      if (mat.transparent !== isTransparent) {
        mat.transparent = isTransparent;
        mat.depthWrite = !isTransparent;
        // Three.js 在 transparent 状态切换时会变更 #define OPAQUE，需标记 needsUpdate 以切换到对应缓存着色器
        mat.needsUpdate = true;
      }
    }
  }

  /**
   * 在空闲帧预上传单张卡片及其倒影的纹理至 GPU，消除详情首次切卡时的纹理上传与 Mipmap 生成卡顿
   * @param mesh 目标卡片网格
   * @param renderer Three.js WebGLRenderer 实例
   * @returns 本次是否实际执行了上传
   */
  public preuploadMeshTextures(mesh: CardMesh | undefined, renderer: THREE.WebGLRenderer): boolean {
    if (!mesh || mesh.texturesUploaded) return false;

    const uploadFromMaterials = (mats: THREE.Material[] | THREE.Material) => {
      if (!Array.isArray(mats)) return;
      const seen = new Set<THREE.Texture>();
      for (let i = 0; i < mats.length; i++) {
        const mat = mats[i];
        if (mat instanceof THREE.MeshBasicMaterial && mat.map && !seen.has(mat.map)) {
          seen.add(mat.map);
          renderer.initTexture(mat.map);
        }
      }
    };

    uploadFromMaterials(mesh.material);
    if (mesh.reflectionMaterials) {
      uploadFromMaterials(mesh.reflectionMaterials);
    }
    mesh.texturesUploaded = true;
    return true;
  }

  /**
   * 更新指定视频元数据并同步至网格 userData
   * @param updatedVideo 更新后的视频对象
   */
  public updateMovie(updatedVideo: Video): void {
    const movie = this.movies.find((m) => m.id === updatedVideo.id);
    if (movie) {
      movie.title = getVideoDisplayTitle(updatedVideo);
      movie.category = updatedVideo.category;
      movie.actor = updatedVideo.actor;
      movie.description = updatedVideo.description;
      movie.links = updatedVideo.links;
      movie.video = updatedVideo;
    }
    const cachedMesh = this.meshCache.get(updatedVideo.id);
    if (cachedMesh && cachedMesh.userData?.movie) {
      cachedMesh.userData.movie = {
        ...cachedMesh.userData.movie,
        title: getVideoDisplayTitle(updatedVideo),
        category: updatedVideo.category,
        actor: updatedVideo.actor,
        description: updatedVideo.description,
        links: updatedVideo.links,
        video: updatedVideo,
      };
    }
    for (const mesh of this.cardMeshes) {
      if (mesh.userData?.movie?.id === updatedVideo.id) {
        mesh.userData.movie = movie ? { ...movie } : mesh.userData.movie;
      }
    }
  }

  /**
   * 逐帧更新倒影动态透明度与渲染层级排序
   * @param selectedIndex 当前选中索引
   * @param viewState 当前视图状态
   */
  public updateReflectionDynamics(selectedIndex: number, viewState: ViewState): void {
    const meshes = this.cardMeshes;
    const isFocusedState = viewState === VIEW_STATES.EXPANDED || viewState === VIEW_STATES.DETAIL;

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      if (!mesh.visible) continue;

      const reflectionMesh = mesh.reflectionMesh;
      const mats = mesh.reflectionMaterials;
      if (!reflectionMesh || !mats) continue;

      // 倒影倾斜、悬空与本体切卡渐隐联动淡出
      const tiltFactor = Math.max(0, 1 - Math.abs(mesh.rotation.x) / 0.35);
      const heightFactor = Math.max(0, 1 - Math.max(0, mesh.position.y - 0.25) / 0.8);
      const cardFadeFactor = mesh.cardOpacity ?? 1;
      const factor = tiltFactor * heightFactor * cardFadeFactor;

      if (factor <= 0.01) {
        reflectionMesh.visible = false;
        continue;
      }

      reflectionMesh.visible = true;
      const targetOpacity = this.reflectionBaseOpacity * factor;
      if (Math.abs((mesh.lastReflectionOpacity ?? -1) - targetOpacity) > 0.0005) {
        mesh.lastReflectionOpacity = targetOpacity;
        // 仅写入 4 个去重后的材质槽位（0/2/3 共享该卡片独立的 reflectionEdgeMaterial）
        mats[0].opacity = targetOpacity;
        mats[1].opacity = targetOpacity;
        mats[4].opacity = targetOpacity;
        mats[5].opacity = targetOpacity;
      }

      // 倒影前后遮挡层级排序 (Front-to-Back 逆序渲染)
      if (isFocusedState && mesh.userData.index === selectedIndex) {
        reflectionMesh.renderOrder = 1;
      } else {
        const effectiveZ = mesh.position.z + mesh.position.x * Math.sin(mesh.rotation.y);
        reflectionMesh.renderOrder = Math.max(10, Math.round(1000 - effectiveZ * 50));
      }
    }
  }

  /**
   * 释放单个网格模型及其绑定的倒影、材质与纹理
   * @param mesh 要释放的网格对象
   */
  public disposeMesh(mesh: CardMesh): void {
    if (mesh.reflectionMesh) {
      mesh.remove(mesh.reflectionMesh);
      if (Array.isArray(mesh.reflectionMesh.material)) {
        const disposedRefMats = new Set<THREE.Material>();
        mesh.reflectionMesh.material.forEach((mat) => {
          if (!disposedRefMats.has(mat)) {
            disposedRefMats.add(mat);
            if ('map' in mat && mat.map) {
              (mat.map as THREE.Texture).dispose();
            }
            mat.dispose();
          }
        });
      }
    }
    if (mesh.parent) {
      mesh.parent.remove(mesh);
    }
    if (Array.isArray(mesh.material)) {
      const disposedMats = new Set<THREE.Material>();
      mesh.material.forEach((mat) => {
        if (mat !== this.plasticEdgeMat && !disposedMats.has(mat)) {
          disposedMats.add(mat);
          if ('map' in mat && mat.map) {
            (mat.map as THREE.Texture).dispose();
          }
          mat.dispose();
        }
      });
    }
  }

  /**
   * 释放指定网格模型数组及其绑定的倒影、材质与纹理
   * @param meshes 要释放的网格列表
   */
  public disposeMeshList(meshes: CardMesh[]): void {
    meshes.forEach((mesh) => {
      this.disposeMesh(mesh);
      if (mesh.userData?.movie?.id) {
        this.meshCache.delete(mesh.userData.movie.id);
      }
    });
  }

  // 清空所有卡片网格缓存并释放材质与纹理显存
  public clearCache(): void {
    this.meshCache.forEach((mesh) => {
      this.disposeMesh(mesh);
    });
    this.meshCache.clear();
    this.cardMeshes = [];
    this.movies = [];
  }

  // 释放所有当前卡片的网格、材质与纹理
  public disposeCards(): void {
    this.clearCache();
  }

  /**
   * 设置并挂载新的卡片模型数组
   * 仅将当前不展示的网格从场景中移除，已创建的网格保留在缓存中以便后续筛选极速复用
   * @param movies 电影数据列表
   * @param meshes 生成的网格模型列表
   * @param scene Three.js 场景对象
   */
  public mountCards(movies: CoverflowMovie[], meshes: CardMesh[], scene: THREE.Scene): void {
    const newMeshSet = new Set(meshes);

    // 从当前场景中移除不再展示的网格，保留在 meshCache 中
    this.cardMeshes.forEach((mesh) => {
      if (!newMeshSet.has(mesh)) {
        if (mesh.parent) {
          mesh.parent.remove(mesh);
        }
        mesh.visible = false;
        if (mesh.reflectionMesh) {
          mesh.reflectionMesh.visible = false;
        }
      }
    });

    this.movies = movies;
    this.cardMeshes = meshes;

    // 挂载并在场景中激活当前列表网格
    meshes.forEach((mesh, idx) => {
      mesh.userData.index = idx;
      mesh.userData.movie = movies[idx];
      mesh.visible = true;
      if (mesh.reflectionMesh) {
        mesh.reflectionMesh.userData.index = idx;
        mesh.reflectionMesh.visible = true;
      }
      if (mesh.parent !== scene) {
        scene.add(mesh);
      }
    });
  }

  // 获取卡片网格列表
  public getCardMeshes(): CardMesh[] {
    return this.cardMeshes;
  }

  // 获取当前电影列表
  public getMovies(): CoverflowMovie[] {
    return this.movies;
  }

  // 设置电影数据列表引用
  public setMoviesList(movies: CoverflowMovie[]): void {
    this.movies = movies;
  }

  // 获取塑料边框材质
  public getPlasticEdgeMat(): THREE.MeshBasicMaterial {
    return this.plasticEdgeMat;
  }

  // 完全销毁卡片管理器与几何体
  public destroy(): void {
    this.clearCache();
    if (this.boxGeometry) this.boxGeometry.dispose();
    if (this.reflectionGeometry) this.reflectionGeometry.dispose();
    if (this.reflectionAlphaMap) this.reflectionAlphaMap.dispose();
    if (this.plasticEdgeMat) this.plasticEdgeMat.dispose();
  }
}
