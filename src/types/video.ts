export interface VideoLink {
  title: string;
  url: string;
}

export interface Video {
  id: string;
  name: string;
  folderName: string; // 相对根目录的 POSIX 路径，根目录平铺视频为空字符串 ""
  fileName: string;
  duration: number;
  thumbnail?: Blob; // 运行态内存 Blob（写入 IndexedDB 时转为 ArrayBuffer + MIME，避免 WKWebView Blob 存储缺陷）
  category?: string;
  actor?: string;
  description?: string;
  links?: VideoLink[];
  clipsCount: number;
  createdAt: number;
  updatedAt: number;
  hasCover?: boolean;
  coverLastModified?: number;
  coverSize?: number;
  videoLastModified?: number;
  videoSize?: number;
  fingerprint?: string; // 轻量内容指纹（头 64KB + 尾 64KB + 文件大小），用于移动/重命名自动追踪
}
