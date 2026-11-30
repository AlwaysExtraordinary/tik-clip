import { Video } from '@/types/video';

export interface Clip {
  id: string;
  videoId: string;
  startTime: number;
  endTime: number;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ShuffleItem {
  clip: Clip;
  video: Video;
  /** 是否为随机影片播放模式生成的虚拟片段项 */
  isRandomVideo?: boolean;
  /** 随机影片模式下的随机起点比例（0~1），用于视频元数据时长缺失时兜底计算随机进度 */
  randomStartRatio?: number;
}
