export interface VideoLink {
  title: string;
  url: string;
}

export interface Video {
  id: string;
  name: string;
  folderName: string;
  fileName: string;
  duration: number;
  thumbnail?: Blob; // 在 IndexedDB 中以 Blob 形式存储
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
  dataJsonLastModified?: number;
  dataJsonSize?: number;
}

export interface VideoMetadata {
  name?: string;
  category?: string;
  actor?: string;
  description?: string;
  links?: VideoLink[];
  tags?: string[];
}

export interface VideoScanItem {
  folderName: string;
  fileName: string;
  videoHandle: FileSystemFileHandle;
  coverHandle?: FileSystemFileHandle;
  dataJsonHandle?: FileSystemFileHandle;
}
