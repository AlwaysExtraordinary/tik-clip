/**
 * @file textureProcessor.ts
 * @description 封面三折图切片与单张封面展开图处理服务
 * 负责将封面图像按当前自定义封面比例解析并裁剪/合成生成封面正面 (front)、书脊 (spine) 与封底背面 (back) 3 张标准 2D 纹理贴图。
 */

import { CoverAspectRatio } from '@/types/settings';
import { DEFAULT_COVER_ASPECT_RATIO, getCoverRatioMetrics } from '@/utils/coverAspectRatio';

/**
 * 封面展开图材质处理结果接口
 */
export interface ProcessedCoverTextures {
  frontCanvas: HTMLCanvasElement;
  spineCanvas: HTMLCanvasElement;
  backCanvas: HTMLCanvasElement;
}

// 限制封面纹理最大高度，防止超大 2K/4K 封面导致显存与 Mipmap 生成开销激增
const MAX_COVER_TEXTURE_HEIGHT = 1024;

// 创建指定尺寸的 Canvas 及其 2D 上下文
function createCanvasWithContext(
  width: number,
  height: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return { canvas, ctx };
}

/**
 * 以 object-cover 居中裁剪方式将源图像指定区域绘制至目标画布，避免比例差异导致拉伸形变
 * @param ctx 目标 2D 上下文
 * @param img 源图片
 * @param sx 源区域左上角 X
 * @param sy 源区域左上角 Y
 * @param sw 源区域宽度
 * @param sh 源区域高度
 * @param dw 目标画布宽度
 * @param dh 目标画布高度
 */
function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number
): void {
  const srcAspect = sw / Math.max(sh, 1e-6);
  const dstAspect = dw / Math.max(dh, 1e-6);

  let cropX = sx;
  let cropY = sy;
  let cropW = sw;
  let cropH = sh;

  if (Math.abs(srcAspect - dstAspect) > 0.002) {
    if (srcAspect > dstAspect) {
      cropW = sh * dstAspect;
      cropX = sx + (sw - cropW) / 2;
    } else {
      cropH = sw / dstAspect;
      cropY = sy + (sh - cropH) / 2;
    }
  }

  ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, dw, dh);
}

/**
 * 在书脊画布上绘制默认暗色底纹与竖排居中标题（用于单图封面或无书脊展开图）
 * @param ctx 书脊 2D 上下文
 * @param width 书脊画布宽度
 * @param height 书脊画布高度
 * @param title 影片标题
 */
function drawFallbackSpine(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  title: string
): void {
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#ffffff';
  const fontSize = Math.max(12, Math.min(20, Math.round(width * 0.44)));
  ctx.font = `bold ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title.toUpperCase().slice(0, 30), 0, 0);
  ctx.restore();
}

/**
 * 加载图片 URL 并将其裁剪/处理为 3 个独立的 Canvas 纹理：
 * { frontCanvas, spineCanvas, backCanvas }
 * @param imageSrc 图片地址（支持 Blob URL 与标准 URL）
 * @param title 封面标题（用于绘制在书脊与封底背面）
 * @param coverRatio 自定义封面比例配置
 */
export function processCoverSpreadTexture(
  imageSrc: string,
  title = 'MOVIE TITLE',
  coverRatio: CoverAspectRatio = DEFAULT_COVER_ASPECT_RATIO
): Promise<ProcessedCoverTextures> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const aspect = iw / Math.max(ih, 1);
      const metrics = getCoverRatioMetrics(coverRatio);

      // 检查图片是否为展开图（宽高比超过当前配置对应的展开判定阈值），直接从原图裁剪绘制到目标 Canvas
      if (aspect > metrics.spreadAspectThreshold) {
        const targetH = Math.min(ih, MAX_COVER_TEXTURE_HEIGHT);
        const targetSideW = Math.min(MAX_COVER_TEXTURE_HEIGHT * 2, Math.max(1, targetH * metrics.singleAspectRatio));
        const frontWidthPx = iw * metrics.frontWidthRatio;
        const spineWidthPx = iw * metrics.spineWidthRatio;
        const backWidthPx = frontWidthPx;
        const hasImageSpine = spineWidthPx >= 1;
        const targetSpineW = hasImageSpine
          ? Math.max(1, spineWidthPx * (targetH / ih))
          : Math.max(24, Math.round(targetH * (41 / 537)));

        const frontTarget = createCanvasWithContext(targetSideW, targetH);
        const spineTarget = createCanvasWithContext(targetSpineW, targetH);
        const backTarget = createCanvasWithContext(targetSideW, targetH);

        if (!frontTarget || !spineTarget || !backTarget) {
          reject(new Error('Canvas 2D context is not supported'));
          return;
        }

        // 1. 封面正面（右侧单封面区域，按目标单封面比例居中裁剪防拉伸）
        drawImageCover(
          frontTarget.ctx,
          img,
          Math.max(0, iw - frontWidthPx),
          0,
          frontWidthPx,
          ih,
          frontTarget.canvas.width,
          targetH
        );

        // 2. 书脊（中间区域；若自定义比例无书脊则合成带标题的默认书脊）
        if (hasImageSpine) {
          spineTarget.ctx.drawImage(
            img,
            backWidthPx,
            0,
            spineWidthPx,
            ih,
            0,
            0,
            spineTarget.canvas.width,
            targetH
          );
        } else {
          drawFallbackSpine(spineTarget.ctx, spineTarget.canvas.width, targetH, title);
        }

        // 3. 封底背面（左侧单封面区域）
        drawImageCover(
          backTarget.ctx,
          img,
          0,
          0,
          backWidthPx,
          ih,
          backTarget.canvas.width,
          targetH
        );

        resolve({
          frontCanvas: frontTarget.canvas,
          spineCanvas: spineTarget.canvas,
          backCanvas: backTarget.canvas,
        });
        return;
      }

      // 单张封面图片 -> 按当前自定义封面比例分别绘制正面、书脊与封底 3 个目标 Canvas
      const spreadH = Math.min(Math.max(Math.round(metrics.height), 360), MAX_COVER_TEXTURE_HEIGHT);
      const scale = spreadH / metrics.height;
      const sideWidthPx = Math.min(
        MAX_COVER_TEXTURE_HEIGHT * 2,
        Math.max(1, metrics.singleWidth * scale)
      );
      const spineWidthPx =
        metrics.spineWidth > 0
          ? Math.max(16, metrics.spineWidth * scale)
          : Math.max(24, spreadH * (41 / 537));

      const frontTarget = createCanvasWithContext(sideWidthPx, spreadH);
      const spineTarget = createCanvasWithContext(spineWidthPx, spreadH);
      const backTarget = createCanvasWithContext(sideWidthPx, spreadH);

      if (!frontTarget || !spineTarget || !backTarget) {
        reject(new Error('Canvas 2D context is not supported'));
        return;
      }

      // 1. 封底背面（左侧）
      const bCtx = backTarget.ctx;
      const bw = backTarget.canvas.width;
      const bh = spreadH;
      const uiScale = bh / 537;
      bCtx.fillStyle = '#0a0d14';
      bCtx.fillRect(0, 0, bw, bh);

      bCtx.save();
      bCtx.filter = 'blur(10px) brightness(0.4)';
      drawImageCover(bCtx, img, 0, 0, iw, ih, bw, bh);
      bCtx.restore();

      const padX = Math.round(30 * uiScale);
      bCtx.fillStyle = '#ffffff';
      bCtx.font = `bold ${Math.round(24 * uiScale)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      bCtx.fillText(title.toUpperCase().slice(0, 24), padX, Math.round(80 * uiScale));
      bCtx.fillStyle = '#94a3b8';
      bCtx.font = `${Math.round(14 * uiScale)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      bCtx.fillText('SPECIAL 3D COLLECTOR EDITION', padX, Math.round(110 * uiScale));
      bCtx.fillText('DOLBY ATMOS • 4K ULTRA HD • BLU-RAY', padX, Math.round(480 * uiScale));

      // 绘制封底装饰条形码
      const barcodeY = Math.round(400 * uiScale);
      const barcodeW = Math.round(140 * uiScale);
      const barcodeH = Math.round(50 * uiScale);
      bCtx.fillStyle = '#ffffff';
      bCtx.fillRect(padX, barcodeY, barcodeW, barcodeH);
      bCtx.fillStyle = '#000000';
      const barStep = Math.max(2, Math.round(4 * uiScale));
      const barW = Math.max(1, Math.round(2 * uiScale));
      for (let i = padX + Math.round(5 * uiScale); i < padX + barcodeW - Math.round(5 * uiScale); i += barStep) {
        if (Math.random() > 0.3) {
          bCtx.fillRect(i, barcodeY + Math.round(5 * uiScale), barW, barcodeH - Math.round(10 * uiScale));
        }
      }

      // 2. 书脊（中间）
      drawFallbackSpine(spineTarget.ctx, spineTarget.canvas.width, bh, title);

      // 3. 封面正面（右侧，按目标单封面比例居中裁剪防拉伸）
      drawImageCover(frontTarget.ctx, img, 0, 0, iw, ih, frontTarget.canvas.width, bh);

      resolve({
        frontCanvas: frontTarget.canvas,
        spineCanvas: spineTarget.canvas,
        backCanvas: backTarget.canvas,
      });
    };

    img.onerror = (err) => {
      reject(err);
    };

    img.src = imageSrc;
  });
}
