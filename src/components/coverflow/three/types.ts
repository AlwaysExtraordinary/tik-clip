/**
 * @file types.ts
 * @description 3D Coverflow 内部类型定义集合
 * 定义了附带平滑目标变换与倒影关联的 CardMesh 接口、书本翻开展开动画配置接口及相关主题与切卡状态类型。
 */

import * as THREE from 'three';
import { CoverflowMovie } from '../types';

/** 详情模式切卡淡入淡出状态 */
export type DetailFadeMode = 'in' | 'out' | null;

/** 拓展带有平滑插值目标属性与倒影关联的卡片 Mesh */
export interface CardMesh extends THREE.Mesh {
  targetPosition: THREE.Vector3;
  targetRotationY: number;
  targetRotationX: number;
  targetScale: number;
  lastCircularRel?: number;
  lastReflectionOpacity?: number;
  cardOpacity?: number;
  detailFadeMode?: DetailFadeMode;
  texturesUploaded?: boolean;
  edgeMaterial?: THREE.MeshBasicMaterial;
  reflectionEdgeMaterial?: THREE.MeshBasicMaterial;
  reflectionMesh?: THREE.Mesh;
  reflectionMaterials?: THREE.MeshBasicMaterial[];
  userData: {
    index: number;
    movie: CoverflowMovie;
    isReflection?: boolean;
  };
}

/** 3D 书本翻开过渡动画参数 */
export interface BookOpenTransitionOptions {
  movie: CoverflowMovie;
  onComplete?: () => void;
}

/** 主题模式 */
export type ThemeMode = 'dark' | 'light';

/** 主题自定义渲染色（用于同步场景背景色与 3D 盒体塑料边缘色） */
export interface CoverflowThemeColors {
  background?: string;
  plasticEdge?: string;
}

/** 详情模式切卡过渡方向 (用于驱动进入与退出切入动画) */
export type TransitionDirection = 'next' | 'prev' | null;
