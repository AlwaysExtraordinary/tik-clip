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
  totalItems: number;
  currentIndex: number;
  currentName: string;
}

export interface VideoMetadataPatch {
  name: string;
  category?: string;
  actor?: string;
  description?: string;
  links?: VideoLink[];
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
   * 计算指定视频文件的轻量内容指纹（头 64KB + 尾 64KB + 文件大小）
   */
  computeVideoFingerprint(
    target: DirectoryRef,
    folderName: string,
    fileName: string
  ): Promise<string>;

  /**
   * 同步视频片段列表至 .tikclip/library.json
   */
  syncVideoClips(target: DirectoryRef, video: Video, clips: Clip[]): Promise<void>;

  /**
   * 更新视频元数据（名称、类别、演员、描述、链接）至 .tikclip/library.json
   */
  updateVideoMetadata(
    target: DirectoryRef,
    video: Video,
    metadata: VideoMetadataPatch
  ): Promise<void>;

  /**
   * 标记视频隐藏至 .tikclip/library.json
   */
  hideVideo(target: DirectoryRef, video: Video): Promise<void>;

  /**
   * 递归扫描根目录及其所有子目录中的视频并同步至本地数据库
   */
  scanVideos(target: DirectoryRef, onProgress?: (progress: ScanProgress) => void): Promise<Video[]>;

  /**
   * 增量扫描指定的相对目录列表（支持根目录 "" 与多级相对目录），仅更新变动视频
   * @param target 根目录引用
   * @param relativeDirs 发生变动的相对目录路径列表
   */
  scanFolders(target: DirectoryRef, relativeDirs: string[]): Promise<boolean>;
}
