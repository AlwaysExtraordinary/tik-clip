export const FINGERPRINT_CHUNK_SIZE = 65536;

/**
 * 跨端一致的轻量文件指纹算法（与 Rust 端 hash_fingerprint 比特级一致）
 * 仅采样文件大小 + 头部 64KB + 尾部 64KB，毫秒级完成大文件指纹计算
 * @param fileSize 文件总字节数
 * @param head 文件头部采样字节（小文件为完整字节）
 * @param tail 文件尾部采样字节（小文件为空）
 */
export function computeFingerprintFromBytes(
  fileSize: number,
  head: Uint8Array,
  tail: Uint8Array
): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = (0x811c9dc5 ^ 0x9e3779b9) >>> 0;

  const sizeLow = fileSize >>> 0;
  const sizeHigh = Math.floor(fileSize / 0x100000000) >>> 0;
  const sizeBytes = [
    sizeLow & 0xff,
    (sizeLow >>> 8) & 0xff,
    (sizeLow >>> 16) & 0xff,
    (sizeLow >>> 24) & 0xff,
    sizeHigh & 0xff,
    (sizeHigh >>> 8) & 0xff,
    (sizeHigh >>> 16) & 0xff,
    (sizeHigh >>> 24) & 0xff,
  ];

  for (let i = 0; i < 8; i++) {
    const b = sizeBytes[i];
    h1 = Math.imul(h1 ^ b, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (b ^ 0x5a), 2246822519) >>> 0;
  }

  for (let i = 0; i < head.length; i++) {
    const b = head[i];
    h1 = Math.imul(h1 ^ b, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (b ^ 0x5a), 2246822519) >>> 0;
  }

  for (let i = 0; i < tail.length; i++) {
    const b = tail[i];
    h1 = Math.imul(h1 ^ b, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (b ^ 0x5a), 2246822519) >>> 0;
  }

  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b) >>> 0;
  h1 ^= h1 >>> 13;
  h1 = Math.imul(h1, 0xc2b2ae35) >>> 0;
  h1 ^= h1 >>> 16;
  h1 >>>= 0;

  h2 ^= h2 >>> 16;
  h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  h2 ^= h2 >>> 13;
  h2 = Math.imul(h2, 0xc2b2ae35) >>> 0;
  h2 ^= h2 >>> 16;
  h2 >>>= 0;

  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * 计算 Web File/Blob 的轻量内容指纹（仅读取首尾各 64KB）
 * @param blob 目标文件或 Blob
 */
export async function computeBlobFingerprint(blob: Blob): Promise<string> {
  const fileSize = blob.size;
  if (fileSize <= FINGERPRINT_CHUNK_SIZE * 2) {
    const fullBytes = new Uint8Array(await blob.arrayBuffer());
    return computeFingerprintFromBytes(fileSize, fullBytes, new Uint8Array(0));
  }

  const [headBuf, tailBuf] = await Promise.all([
    blob.slice(0, FINGERPRINT_CHUNK_SIZE).arrayBuffer(),
    blob.slice(fileSize - FINGERPRINT_CHUNK_SIZE, fileSize).arrayBuffer(),
  ]);

  return computeFingerprintFromBytes(fileSize, new Uint8Array(headBuf), new Uint8Array(tailBuf));
}
