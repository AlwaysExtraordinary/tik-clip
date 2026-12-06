/**
 * @file InlineSvg.tsx
 * @description 通用内联 SVG 渲染组件：加载 `src/assets/svg/` 静态 SVG 资源并支持主题 CSS 变量联动与多实例 ID 隔离
 */

import React, { useId, useMemo } from 'react';
import { parseRawSvg, scopeSvgIds } from '@/utils/svg';

export interface InlineSvgProps extends Omit<
  React.SVGProps<SVGSVGElement>,
  'children' | 'dangerouslySetInnerHTML'
> {
  /** 通过 Vite `?raw` 导入的静态 SVG 资源内容 */
  svg: string;
}

/**
 * 渲染静态 SVG 资产为内联 `<svg>` 元素，保留 CSS 变量联动并自动隔离内部 defs/clipPath ID
 * @param props SVG 原始内容及透传的原生 SVG 属性
 */
export const InlineSvg: React.FC<InlineSvgProps> = ({ svg, viewBox, fill = 'none', ...rest }) => {
  const rawId = useId();
  const scopePrefix = `svg-${rawId.replace(/:/g, '')}`;

  const parsed = useMemo(() => parseRawSvg(svg), [svg]);
  const scopedBody = useMemo(
    () => scopeSvgIds(parsed.body, scopePrefix),
    [parsed.body, scopePrefix]
  );

  return (
    <svg
      viewBox={viewBox ?? parsed.viewBox}
      fill={fill}
      xmlns="http://www.w3.org/2000/svg"
      {...rest}
      dangerouslySetInnerHTML={{ __html: scopedBody }}
    />
  );
};
