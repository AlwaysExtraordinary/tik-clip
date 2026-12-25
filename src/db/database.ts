import Dexie, { type Table } from 'dexie';
import { Video } from '@/types/video';
import { Clip } from '@/types/clip';
import { StoredSettingsEntry } from '@/types/settings';
import {
  BrowserBookmark,
  BrowserBookmarkFolder,
  BrowserFaviconCache,
  BrowserHideRule,
  BrowserUserscript,
} from '@/types/browser';

/**
 * IndexedDB videos 表底层持久化结构
 * 以 ArrayBuffer + MIME 存储封面字节，避免 macOS WKWebView 持久化 Blob 触发序列化异常或失效
 */
export interface StoredVideoRecord extends Omit<Video, 'thumbnail'> {
  /** 兼容旧版数据库遗留字段：新版写入时不再保存 Blob，仅用于读取与自动迁移 */
  thumbnail?: Blob;
  /** 封面/缩略图原始二进制字节 */
  thumbnailData?: ArrayBuffer;
  /** 封面/缩略图 MIME 类型 */
  thumbnailType?: string;
}

/**
 * TikClip 客户端 Dexie 数据库
 * 管理视频、剪辑片段以及用户设置相关的本地持久化存储
 */
export class TikClipDatabase extends Dexie {
  /** 视频数据表 */
  videos!: Table<StoredVideoRecord, string>;
  /** 剪辑片段数据表 */
  clips!: Table<Clip, string>;
  /** 系统及应用设置数据表 */
  settings!: Table<StoredSettingsEntry, string>;
  /** 全局内置浏览器收藏站点表 */
  browserBookmarks!: Table<BrowserBookmark, string>;
  /** 全局内置浏览器收藏文件夹表 */
  browserBookmarkFolders!: Table<BrowserBookmarkFolder, string>;
  /** 全局内置浏览器站点图标本地缓存表 */
  browserFavicons!: Table<BrowserFaviconCache, string>;
  /** 全局内置浏览器手动隐藏元素规则表 */
  browserHideRules!: Table<BrowserHideRule, string>;
  /** 全局内置浏览器油猴脚本表 */
  browserUserscripts!: Table<BrowserUserscript, string>;

  /**
   * 初始化数据库并定义表结构与索引
   */
  constructor() {
    super('TikClipDatabase');
    this.version(1).stores({
      videos: 'id, name, folderName, fileName, clipsCount, updatedAt',
      clips: 'id, videoId, startTime, endTime, createdAt',
      settings: 'key',
    });
    this.version(2).stores({
      videos: 'id, name, folderName, fileName, clipsCount, updatedAt',
      clips: 'id, videoId, startTime, endTime, createdAt',
      settings: 'key',
      browserBookmarks: 'id, order, createdAt',
      browserHideRules: 'id, host, createdAt',
      browserUserscripts: 'id, enabled, updatedAt',
    });
    this.version(3).stores({
      videos: 'id, name, folderName, fileName, clipsCount, updatedAt',
      clips: 'id, videoId, startTime, endTime, createdAt',
      settings: 'key',
      browserBookmarks: 'id, folderId, order, createdAt',
      browserBookmarkFolders: 'id, order, createdAt',
      browserHideRules: 'id, host, createdAt',
      browserUserscripts: 'id, enabled, updatedAt',
    });
    this.version(4).stores({
      videos: 'id, name, folderName, fileName, clipsCount, updatedAt',
      clips: 'id, videoId, startTime, endTime, createdAt',
      settings: 'key',
      browserBookmarks: 'id, folderId, order, createdAt',
      browserBookmarkFolders: 'id, order, createdAt',
      browserFavicons: 'host, updatedAt',
      browserHideRules: 'id, host, createdAt',
      browserUserscripts: 'id, enabled, updatedAt',
    });
  }
}

/** 数据库全局单例 */
export const db = new TikClipDatabase();
