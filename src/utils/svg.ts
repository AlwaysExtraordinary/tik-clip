/**
 * @file svg.ts
 * @description 原始 SVG 资源解析与 ID 作用域隔离工具，供 Iconify 注册与内联 SVG 组件共用
 */

import type { IconifyIcon } from '@iconify/react';

export interface ParsedSvg {
  viewBox: string;
  left: number;
  top: number;
  width: number;
  height: number;
  body: string;
}

const parsedSvgCache = new Map<string, ParsedSvg>();

/**
 * 解析 Vite `?raw` 导入的 SVG 文本，提取 viewBox 尺寸与内部矢量节点并缓存结果
 * @param rawSvg 原始 SVG 文件内容
 */
export function parseRawSvg(rawSvg: string): ParsedSvg {
  const cached = parsedSvgCache.get(rawSvg);
  if (cached) return cached;

  const cleaned = rawSvg
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  const openTagMatch = cleaned.match(/<svg\b([^>]*)>/i);
  const attrs = openTagMatch?.[1] ?? '';

  let left = 0;
  let top = 0;
  let width = 24;
  let height = 24;

  const viewBoxMatch = attrs.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1].trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      [left, top, width, height] = parts;
    }
  } else {
    const widthMatch = attrs.match(/\bwidth\s*=\s*["']([\d.]+)/i);
    const heightMatch = attrs.match(/\bheight\s*=\s*["']([\d.]+)/i);
    if (widthMatch) width = Number(widthMatch[1]);
    if (heightMatch) height = Number(heightMatch[1]);
  }

  const body = cleaned
    .replace(/^<svg\b[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .trim();

  const result: ParsedSvg = {
    viewBox: `${left} ${top} ${width} ${height}`,
    left,
    top,
    width,
    height,
    body,
  };

  parsedSvgCache.set(rawSvg, result);
  return result;
}

/**
 * 为 SVG 内部定义的所有 `id`（如 clipPath、mask、gradient）附加实例级前缀，防止同页多实例冲突
 * @param body SVG 内部节点字符串
 * @param scopePrefix 唯一作用域前缀
 */
export function scopeSvgIds(body: string, scopePrefix: string): string {
  const ids = new Set<string>();
  const idPattern = /\bid="([^"]+)"/g;
  let match = idPattern.exec(body);
  while (match) {
    ids.add(match[1]);
    match = idPattern.exec(body);
  }
  if (ids.size === 0) return body;

  let scoped = body;
  ids.forEach((id) => {
    const nextId = `${scopePrefix}-${id}`;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    scoped = scoped
      .replace(new RegExp(`\\bid="${escaped}"`, 'g'), `id="${nextId}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${nextId})`)
      .replace(new RegExp(`\\b(xlink:)?href="#${escaped}"`, 'g'), `$1href="#${nextId}"`);
  });

  return scoped;
}

/**
 * 将原始 SVG 文本转换为 Iconify `addIcon` 所需的图标定义对象
 * @param rawSvg 原始 SVG 文件内容
 */
export function parseRawSvgToIconify(rawSvg: string): IconifyIcon {
  const { left, top, width, height, body } = parseRawSvg(rawSvg);
  return {
    left,
    top,
    width,
    height,
    body,
  };
}
