/**
 * @file BrandLogo.tsx
 * @description 应用品牌图标组件：加载 `src/assets/svg/brand/` 主题色联动 SVG 资产，支持纯图标与横版图文两种形态
 */

import React from 'react';
import brandLogoIconSvg from '@/assets/svg/brand/brand-logo-icon.svg?raw';
import brandLogoHorizontalSvg from '@/assets/svg/brand/brand-logo-horizontal.svg?raw';
import { InlineSvg } from '@/components/general/InlineSvg';
import { cn } from '@/utils/cn';

export interface BrandLogoProps {
  /** 展示形态：icon 为纯圆形图标，horizontal 为图标加品牌文字 */
  variant?: 'icon' | 'horizontal';
  /** 自定义样式类名 */
  className?: string;
  /** 无障碍可读标签 */
  label?: string;
}

/**
 * 渲染跟随主题色联动的 TikClip 品牌图标
 * @param props 图标形态、样式类名与无障碍标签
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({
  variant = 'icon',
  className,
  label = 'TikClip',
}) => {
  const isHorizontal = variant === 'horizontal';

  return (
    <InlineSvg
      svg={isHorizontal ? brandLogoHorizontalSvg : brandLogoIconSvg}
      role="img"
      aria-label={label}
      className={cn('block', className)}
    />
  );
};
