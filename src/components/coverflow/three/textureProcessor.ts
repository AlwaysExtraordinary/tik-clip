/**
 * @file textureProcessor.ts
 * @description 封面三折图切片与单张封面展开图处理服务
 * 负责将封面图像解析并裁剪/合成生成封面正面 (front)、书脊 (spine) 与封底背面 (back) 3 张标准 2D 纹理贴图。
 */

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
 * 加载图片 URL 并将其裁剪/处理为 3 个独立的 Canvas 纹理：
 * { frontCanvas, spineCanvas, backCanvas }
 * @param imageSrc 图片地址（支持 Blob URL 与标准 URL）
 * @param title 封面标题（用于绘制在书脊与封底背面）
 */
export function processCoverSpreadTexture(
  imageSrc: string,
  title = 'MOVIE TITLE'
): Promise<ProcessedCoverTextures> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const aspect = iw / ih;

      // 800px 展开图中书脊宽约 41px
      const spineWidthRatio = 41 / 800;

      // 检查图片是否为展开图（宽高比 > 1.25），直接从原图裁剪绘制到目标 Canvas，省略中间全图缓冲
      if (aspect > 1.25) {
        const targetH = Math.min(ih, MAX_COVER_TEXTURE_HEIGHT);
        const scale = targetH / ih;
        const spineWidthPx = iw * spineWidthRatio;
        const sideWidthPx = (iw - spineWidthPx) / 2;

        const frontTarget = createCanvasWithContext(sideWidthPx * scale, targetH);
        const spineTarget = createCanvasWithContext(spineWidthPx * scale, targetH);
        const backTarget = createCanvasWithContext(sideWidthPx * scale, targetH);

        if (!frontTarget || !spineTarget || !backTarget) {
          reject(new Error('Canvas 2D context is not supported'));
          return;
        }

        // 1. 封面正面（右侧）
        frontTarget.ctx.drawImage(
          img,
          iw - sideWidthPx,
          0,
          sideWidthPx,
          ih,
          0,
          0,
          frontTarget.canvas.width,
          targetH
        );

        // 2. 书脊（中间）
        spineTarget.ctx.drawImage(
          img,
          sideWidthPx,
          0,
          spineWidthPx,
          ih,
          0,
          0,
          spineTarget.canvas.width,
          targetH
        );

        // 3. 封底背面（左侧）
        backTarget.ctx.drawImage(
          img,
          0,
          0,
          sideWidthPx,
          ih,
          0,
          0,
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

      // 单张封面图片 -> 直接分别绘制正面、书脊与封底 3 个目标 Canvas (等效 800x537 展开图切分)
      const spreadW = 800;
      const spreadH = 537;
      const spineWidthPx = spreadW * spineWidthRatio; // 41
      const sideWidthPx = (spreadW - spineWidthPx) / 2; // 379.5

      const frontTarget = createCanvasWithContext(sideWidthPx, spreadH);
      const spineTarget = createCanvasWithContext(spineWidthPx, spreadH);
      const backTarget = createCanvasWithContext(sideWidthPx, spreadH);

      if (!frontTarget || !spineTarget || !backTarget) {
        reject(new Error('Canvas 2D context is not supported'));
        return;
      }

      // 1. 封底背面（左侧）
      const bCtx = backTarget.ctx;
      bCtx.fillStyle = '#0a0d14';
      bCtx.fillRect(0, 0, backTarget.canvas.width, spreadH);

      bCtx.save();
      bCtx.filter = 'blur(10px) brightness(0.4)';
      bCtx.drawImage(img, 0, 0, backTarget.canvas.width, spreadH);
      bCtx.restore();

      bCtx.fillStyle = '#ffffff';
      bCtx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      bCtx.fillText(title.toUpperCase().slice(0, 24), 30, 80);
      bCtx.fillStyle = '#94a3b8';
      bCtx.font = '14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      bCtx.fillText('SPECIAL 3D COLLECTOR EDITION', 30, 110);
      bCtx.fillText('DOLBY ATMOS • 4K ULTRA HD • BLU-RAY', 30, 480);

      // 绘制封底装饰条形码
      bCtx.fillStyle = '#ffffff';
      bCtx.fillRect(30, 400, 140, 50);
      bCtx.fillStyle = '#000000';
      for (let i = 35; i < 165; i += 4) {
        if (Math.random() > 0.3) bCtx.fillRect(i, 405, 2, 40);
      }

      // 2. 书脊（中间，宽度 41）
      const sCtx = spineTarget.ctx;
      sCtx.fillStyle = '#111827';
      sCtx.fillRect(0, 0, spineTarget.canvas.width, spreadH);
      sCtx.save();
      sCtx.translate(spineWidthPx / 2, 268);
      sCtx.rotate(-Math.PI / 2);
      sCtx.fillStyle = '#ffffff';
      sCtx.font = 'bold 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      sCtx.textAlign = 'center';
      sCtx.fillText(title.toUpperCase().slice(0, 30), 0, 6);
      sCtx.restore();

      // 3. 封面正面（右侧）
      frontTarget.ctx.drawImage(img, 0, 0, frontTarget.canvas.width, spreadH);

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
