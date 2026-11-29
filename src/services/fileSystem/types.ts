import { Video, VideoLink } from '@/types/video';
import { Clip } from '@/types/clip';

export interface DirectoryRef {
  name: string;
  handle?: FileSystemDirectoryHandle; // Web 浏览器环境句柄
  path?: string; // Tauri 桌面环境绝对路径
}

export interface VideoMediaSource {
  type: 'url' | 'file';
  src?: string; // Web 下按需由播放器或缓存层创建 Blob URL，Tauri 下为 stream:// 流式协议 URL
  file?: File; // Web 下为 File 对象
}

export interface ScanProgress {
  totalFolders: number;
  currentFolderIndex: number;
  currentFolderName: string;
}

export interface IFileSystemAdapter {
  readonly isTauri: boolean;

  /**
   * 检查当前环境是否支持该文件系统适配器
   */
  isSupported(): boolean;

  /**
   * 弹出目录选择对话框
   * @param defaultRef 上次选择的目录引用（可选）
   */
  selectDirectory(defaultRef?: DirectoryRef | null): Promise<DirectoryRef | null>;

  /**
   * 静默查询目录读写权限（无需用户手势，适合应用启动检查）
   */
  queryPermission(target: DirectoryRef, mode?: 'read' | 'readwrite'): Promise<boolean>;

  /**
   * 请求目录读写权限（需由用户点击等交互手势触发）
   */
  requestPermission(target: DirectoryRef, mode?: 'read' | 'readwrite'): Promise<boolean>;

  /**
   * 验证目录读写权限（兼容方法，interactive 为 true 时在未授权时尝试发起请求）
   */
  verifyPermission(
    target: DirectoryRef,
    mode?: 'read' | 'readwrite',
    interactive?: boolean
  ): Promise<boolean>;

  /**
   * 获取视频可播放媒体源
   */
  getVideoSource(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<VideoMediaSource>;

  /**
   * 获取图片 Blob
   */
  getImageBlob(target: DirectoryRef, folderName: string, fileName: string): Promise<Blob | null>;

  /**
   * 读取 data.json 元数据
   */
  getDataJson(
    target: DirectoryRef,
    folderName: string,
    fileName?: string
  ): Promise<Record<string, unknown> | null>;

  /**
   * 写入 data.json 元数据
   */
  saveDataJson(
    target: DirectoryRef,
    folderName: string,
    data: Record<string, unknown>,
    fileName?: string
  ): Promise<void>;

  /**
   * 同步视频片段列表与信息至 data.json
   */
  syncVideoClipsToDataJson(
    target: DirectoryRef,
    video: Pick<Video, 'folderName' | 'name' | 'category'>,
    clips: Clip[]
  ): Promise<void>;

  /**
   * 更新视频名称至 data.json
   */
  updateVideoNameInDataJson(target: DirectoryRef, folderName: string, name: string): Promise<void>;

  /**
   * 更新视频元数据（名称、类别、演员、描述、链接）至 data.json
   */
  updateVideoMetadataInDataJson(
    target: DirectoryRef,
    folderName: string,
    metadata: {
      name: string;
      category?: string;
      actor?: string;
      description?: string;
      links?: VideoLink[];
    }
  ): Promise<void>;

  /**
   * 标记视频隐藏至 data.json
   */
  hideVideoInDataJson(target: DirectoryRef, folderName: string): Promise<void>;

  /**
   * 扫描目录中的视频并生成缩略图与索引
   */
  scanVideos(target: DirectoryRef, onProgress?: (progress: ScanProgress) => void): Promise<Video[]>;

  /**
   * 增量扫描指定的子文件夹列表，仅更新变动视频，避免全库重扫
   * @param target 根目录引用
   * @param folderNames 发生变动的一级子文件夹名称列表
   */
  scanFolders(target: DirectoryRef, folderNames: string[]): Promise<boolean>;
}
