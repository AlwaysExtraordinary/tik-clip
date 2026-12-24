import { Video } from '@/types/video';
import { Clip } from '@/types/clip';
import { db } from '@/db/database';
import {
  deleteVideos,
  getAllVideos,
  isLegacyPersistedThumbnail,
  materializeThumbnailBlob,
  saveVideos,
  updateVideo,
} from '@/db/videos';
import { generateVideoThumbnail, getVideoDuration } from '@/services/thumbnail';
import { generateVideoId } from '@/utils/id';
import { DirectoryRef, ScanProgress, VideoMetadataPatch } from './types';
import {
  LibraryVideoRecord,
  mutateLibraryManifest,
  readLibraryManifest,
  toClipsFromLibraryRecords,
} from './libraryStore';
import {
  buildRelativeVideoPath,
  findMatchingCover,
  getLastPathSegment,
  hasVideoChanged,
  normalizeRelativeDir,
  shouldIgnoreDirectoryName,
  stripFileExtension,
  syncClipsIfChanged,
} from './scanUtils';

const MAX_SCAN_DEPTH = 10;

export interface DiscoveredFileStat {
  size: number;
  lastModified: number;
}

export interface DiscoveredDirectoryListing {
  videoFiles: string[];
  imageFiles: string[];
  subDirs: string[];
}

export interface IScanDriver {
  listDirectory(relativeDir: string): Promise<DiscoveredDirectoryListing | null>;
  statFile(relativeDir: string, fileName: string): Promise<DiscoveredFileStat | null>;
  readCoverBlob(relativeDir: string, fileName: string): Promise<Blob | null>;
  getThumbnailSource(relativeDir: string, fileName: string): Promise<string | File>;
  computeFingerprint(relativeDir: string, fileName: string): Promise<string>;
}

interface DiscoveredVideoEntry {
  folderName: string;
  fileName: string;
  relativePath: string;
  relativePathLower: string;
  size: number;
  lastModified: number;
  coverFileName: string | null;
  isExclusiveSubdir: boolean;
}

interface ManifestMatch {
  videoId: string;
  record?: LibraryVideoRecord;
  fingerprint?: string;
}

// 递归或单层发现目标目录下的所有视频及其封面候选
async function discoverVideoEntries(
  driver: IScanDriver,
  startDirs: string[],
  recursive: boolean
): Promise<DiscoveredVideoEntry[]> {
  const discovered: DiscoveredVideoEntry[] = [];
  const visitedDirs = new Set<string>();

  async function walk(relativeDir: string, depth: number): Promise<void> {
    const normalizedDir = normalizeRelativeDir(relativeDir);
    if (visitedDirs.has(normalizedDir) || depth > MAX_SCAN_DEPTH) {
      return;
    }
    visitedDirs.add(normalizedDir);

    const listing = await driver.listDirectory(normalizedDir);
    if (!listing) return;

    const sortedVideos = [...listing.videoFiles].sort((a, b) => a.localeCompare(b));
    const isExclusiveSubdir = normalizedDir !== '' && sortedVideos.length === 1;

    for (const fileName of sortedVideos) {
      const fileStat = await driver.statFile(normalizedDir, fileName);
      if (!fileStat) continue;

      const relativePath = buildRelativeVideoPath(normalizedDir, fileName);
      const coverFileName = findMatchingCover(fileName, listing.imageFiles, isExclusiveSubdir);

      discovered.push({
        folderName: normalizedDir,
        fileName,
        relativePath,
        relativePathLower: relativePath.toLowerCase(),
        size: fileStat.size,
        lastModified: fileStat.lastModified,
        coverFileName,
        isExclusiveSubdir,
      });
    }

    if (recursive) {
      const sortedSubDirs = [...listing.subDirs].sort((a, b) => a.localeCompare(b));
      for (const subName of sortedSubDirs) {
        if (shouldIgnoreDirectoryName(subName)) continue;
        const childDir = normalizedDir ? `${normalizedDir}/${subName}` : subName;
        await walk(childDir, depth + 1);
      }
    }
  }

  for (const dir of startDirs) {
    await walk(dir, 0);
  }

  return discovered;
}

// 处理单个已发现视频的封面、时长、元数据与片段同步，生成候选 Video 记录
async function processDiscoveredVideo(
  driver: IScanDriver,
  entry: DiscoveredVideoEntry,
  match: ManifestMatch,
  existingVideo: Video | undefined
): Promise<{ video: Video; changed: boolean }> {
  const { videoId, record, fingerprint } = match;
  const defaultName = entry.isExclusiveSubdir
    ? getLastPathSegment(entry.folderName)
    : stripFileExtension(entry.fileName);

  const displayName = record?.name || defaultName;
  const category = record?.category;
  const actor = record?.actor;
  const description = record?.description;
  const links = record?.links;

  let clipsCount: number;
  if (record && record.clips !== undefined) {
    clipsCount = await syncClipsIfChanged(
      videoId,
      toClipsFromLibraryRecords(videoId, record.clips)
    );
  } else if (record) {
    clipsCount = await db.clips.where('videoId').equals(videoId).count();
  } else {
    clipsCount = existingVideo ? await db.clips.where('videoId').equals(videoId).count() : 0;
  }

  let thumbnailBlob: Blob | undefined = undefined;
  let duration = 0;
  let hasCover: boolean;
  let coverLastModified: number | undefined = undefined;
  let coverSize: number | undefined = undefined;

  if (entry.coverFileName) {
    hasCover = true;
    try {
      const coverStat = await driver.statFile(entry.folderName, entry.coverFileName);
      coverLastModified = coverStat?.lastModified ?? 0;
      coverSize = coverStat?.size ?? 0;

      // 旧版直接落盘的 IndexedDB Blob 在 macOS WKWebView 中易失效，重扫时强制从磁盘重新读取并迁移
      const hasReusableCoverThumbnail =
        existingVideo?.thumbnail instanceof Blob &&
        existingVideo.thumbnail.size > 0 &&
        !isLegacyPersistedThumbnail(existingVideo.thumbnail);

      const isCoverUnchanged =
        existingVideo?.hasCover === true &&
        coverSize > 0 &&
        existingVideo.coverLastModified === coverLastModified &&
        existingVideo.coverSize === coverSize &&
        hasReusableCoverThumbnail;

      if (isCoverUnchanged) {
        thumbnailBlob = existingVideo.thumbnail;
      } else {
        thumbnailBlob =
          (await driver.readCoverBlob(entry.folderName, entry.coverFileName)) ?? undefined;
      }
    } catch (err) {
      console.warn(`Failed to read cover for ${entry.relativePath}:`, err);
    }

    if (
      existingVideo?.duration &&
      existingVideo.videoLastModified === entry.lastModified &&
      existingVideo.videoSize === entry.size
    ) {
      duration = existingVideo.duration;
    } else {
      try {
        const source = await driver.getThumbnailSource(entry.folderName, entry.fileName);
        duration = await getVideoDuration(source);
      } catch (err) {
        console.warn(`Failed to get duration for ${entry.relativePath}:`, err);
        duration = existingVideo?.duration || 0;
      }
    }
  } else {
    hasCover = false;
    const wasCoverCleared = existingVideo?.hasCover === true;
    const isVideoUnchanged =
      existingVideo?.videoLastModified === entry.lastModified &&
      existingVideo.videoSize === entry.size;

    const existingValidThumbnail =
      existingVideo?.thumbnail instanceof Blob && existingVideo.thumbnail.size > 0
        ? existingVideo.thumbnail
        : undefined;

    const canReuseGeneratedThumbnail =
      !wasCoverCleared &&
      isVideoUnchanged &&
      Boolean(existingValidThumbnail) &&
      (existingVideo?.duration || 0) > 0 &&
      existingVideo.hasCover === false;

    if (canReuseGeneratedThumbnail && existingValidThumbnail) {
      if (isLegacyPersistedThumbnail(existingValidThumbnail)) {
        // 尝试将旧版 Blob 转为安全内存字节以完成迁移；若已损坏则降级重新截帧
        thumbnailBlob = await materializeThumbnailBlob(existingValidThumbnail);
      } else {
        thumbnailBlob = existingValidThumbnail;
      }
      duration = existingVideo.duration;
    }

    if (!thumbnailBlob) {
      try {
        const source = await driver.getThumbnailSource(entry.folderName, entry.fileName);
        const thumbResult = await generateVideoThumbnail(source);
        thumbnailBlob = thumbResult.blob;
        duration = thumbResult.duration;
      } catch (err) {
        console.warn(`Failed to generate thumbnail for ${entry.relativePath}:`, err);
        thumbnailBlob =
          existingValidThumbnail && !isLegacyPersistedThumbnail(existingValidThumbnail)
            ? existingValidThumbnail
            : await materializeThumbnailBlob(existingValidThumbnail);
        duration = existingVideo?.duration || 0;
      }
    }
  }

  const now = Date.now();
  const resolvedFingerprint =
    fingerprint ||
    record?.fingerprint ||
    (existingVideo?.videoLastModified === entry.lastModified &&
    existingVideo?.videoSize === entry.size
      ? existingVideo.fingerprint
      : undefined);

  const candidate: Video = {
    id: videoId,
    name: displayName,
    folderName: entry.folderName,
    fileName: entry.fileName,
    duration: duration || 0,
    thumbnail: thumbnailBlob,
    category,
    actor,
    description,
    links,
    clipsCount,
    createdAt: existingVideo?.createdAt || record?.createdAt || now,
    updatedAt: existingVideo?.updatedAt || now,
    hasCover,
    coverLastModified,
    coverSize,
    videoLastModified: entry.lastModified,
    videoSize: entry.size,
    fingerprint: resolvedFingerprint,
  };

  const changed = hasVideoChanged(existingVideo, candidate);
  if (!changed && existingVideo) {
    return { video: existingVideo, changed: false };
  }

  return {
    video: {
      ...candidate,
      updatedAt: now,
    },
    changed: true,
  };
}

interface MatchContext {
  entries: DiscoveredVideoEntry[];
  allExistingVideos: Video[];
  manifestVideos: Record<string, LibraryVideoRecord>;
  isFullScan: boolean;
  scannedDirsSet?: Set<string>;
}

interface ManifestPatchItem {
  path: string;
  size: number;
  fingerprint: string;
}

// 执行两阶段匹配：第一轮路径直接命中，第二轮对失联记录按 size + 轻量指纹自动追踪重绑
async function matchEntriesWithManifest(
  driver: IScanDriver,
  ctx: MatchContext
): Promise<{
  matches: Map<DiscoveredVideoEntry, ManifestMatch>;
  manifestPatches: Map<string, ManifestPatchItem>;
}> {
  const { entries, allExistingVideos, manifestVideos, isFullScan, scannedDirsSet } = ctx;

  const manifestByPathLower = new Map<string, { id: string; record: LibraryVideoRecord }>();
  for (const [id, record] of Object.entries(manifestVideos)) {
    manifestByPathLower.set(record.path.toLowerCase(), { id, record });
  }

  const existingByPathLower = new Map<string, Video>();
  for (const v of allExistingVideos) {
    existingByPathLower.set(buildRelativeVideoPath(v.folderName, v.fileName).toLowerCase(), v);
  }

  const discoveredPathsLower = new Set(entries.map((e) => e.relativePathLower));
  const claimedManifestIds = new Set<string>();
  const matches = new Map<DiscoveredVideoEntry, ManifestMatch>();
  const manifestPatches = new Map<string, ManifestPatchItem>();
  const unmatchedEntries: DiscoveredVideoEntry[] = [];

  // 第一轮：优先按相对路径直接命中 library.json
  for (const entry of entries) {
    const hit = manifestByPathLower.get(entry.relativePathLower);
    if (hit && !claimedManifestIds.has(hit.id)) {
      claimedManifestIds.add(hit.id);

      let resolvedFingerprint = hit.record.fingerprint;
      const needsRehash =
        !resolvedFingerprint || (entry.size > 0 && hit.record.size !== entry.size);
      if (needsRehash) {
        try {
          resolvedFingerprint = await driver.computeFingerprint(entry.folderName, entry.fileName);
        } catch (err) {
          console.warn(`Failed to compute fingerprint for ${entry.relativePath}:`, err);
        }
      }

      if (
        hit.record.path !== entry.relativePath ||
        hit.record.size !== entry.size ||
        hit.record.fingerprint !== resolvedFingerprint
      ) {
        manifestPatches.set(hit.id, {
          path: entry.relativePath,
          size: entry.size,
          fingerprint: resolvedFingerprint,
        });
      }

      matches.set(entry, {
        videoId: hit.id,
        record: hit.record,
        fingerprint: resolvedFingerprint,
      });
    } else {
      unmatchedEntries.push(entry);
    }
  }

  // 构建失联记录池（按文件字节数分组，用于 O(1) 过滤指纹比对候选）
  const missingBySize = new Map<number, Array<{ id: string; record: LibraryVideoRecord }>>();
  for (const [id, record] of Object.entries(manifestVideos)) {
    if (claimedManifestIds.has(id)) continue;
    if (!record.fingerprint || record.size <= 0) continue;

    const recordPathLower = record.path.toLowerCase();
    let isMissing: boolean;
    if (isFullScan) {
      isMissing = !discoveredPathsLower.has(recordPathLower);
    } else {
      // 增量目录扫描：若记录不在 Dexie 中，或它属于本次重扫目录但本次未发现，则视为失联候选
      const lastSlash = record.path.lastIndexOf('/');
      const recordDir = lastSlash >= 0 ? record.path.slice(0, lastSlash) : '';
      const inScannedDir = scannedDirsSet ? scannedDirsSet.has(recordDir) : false;
      isMissing =
        !existingByPathLower.has(recordPathLower) ||
        (inScannedDir && !discoveredPathsLower.has(recordPathLower));
    }

    if (isMissing) {
      const bucket = missingBySize.get(record.size);
      if (bucket) {
        bucket.push({ id, record });
      } else {
        missingBySize.set(record.size, [{ id, record }]);
      }
    }
  }

  // 第二轮：对未按路径命中的视频，仅当存在相同 size 的失联记录时才计算轻量指纹并尝试自动重绑
  for (const entry of unmatchedEntries) {
    const candidates = missingBySize.get(entry.size);
    let rebound = false;

    if (candidates && candidates.length > 0) {
      const availableCandidates = candidates.filter((c) => !claimedManifestIds.has(c.id));
      if (availableCandidates.length > 0) {
        try {
          const computedFp = await driver.computeFingerprint(entry.folderName, entry.fileName);
          const matchedCandidate = availableCandidates.find(
            (c) => c.record.fingerprint === computedFp
          );
          if (matchedCandidate) {
            claimedManifestIds.add(matchedCandidate.id);
            manifestPatches.set(matchedCandidate.id, {
              path: entry.relativePath,
              size: entry.size,
              fingerprint: computedFp,
            });
            matches.set(entry, {
              videoId: matchedCandidate.id,
              record: matchedCandidate.record,
              fingerprint: computedFp,
            });
            rebound = true;
          }
        } catch (err) {
          console.warn(`Failed to match fingerprint for ${entry.relativePath}:`, err);
        }
      }
    }

    if (!rebound) {
      const existingAtPath = existingByPathLower.get(entry.relativePathLower);
      const videoId = existingAtPath?.id ?? generateVideoId(entry.folderName, entry.fileName);
      matches.set(entry, {
        videoId,
        fingerprint:
          existingAtPath?.videoSize === entry.size &&
          existingAtPath?.videoLastModified === entry.lastModified
            ? existingAtPath.fingerprint
            : undefined,
      });
    }
  }

  return { matches, manifestPatches };
}

// 将指纹自动重绑或文件变更后的路径/指纹回写至 .tikclip/library.json
async function flushManifestPatches(
  target: DirectoryRef,
  patches: Map<string, ManifestPatchItem>
): Promise<void> {
  if (patches.size === 0) return;

  try {
    await mutateLibraryManifest(target, (manifest) => {
      let dirty = false;
      for (const [videoId, patch] of patches.entries()) {
        const record = manifest.videos[videoId];
        if (!record) continue;
        if (
          record.path !== patch.path ||
          record.size !== patch.size ||
          record.fingerprint !== patch.fingerprint
        ) {
          record.path = patch.path;
          record.size = patch.size;
          record.fingerprint = patch.fingerprint;
          record.updatedAt = Date.now();
          dirty = true;
        }
      }
      return dirty;
    });
  } catch (err) {
    console.warn('Failed to persist rebind updates to .tikclip/library.json:', err);
  }
}

/**
 * 执行全库递归增量扫描（支持根目录平铺、单目录多视频、多级嵌套目录与指纹追踪）
 * @param target 根目录引用
 * @param driver 平台扫描驱动
 * @param onProgress 扫描进度回调
 */
export async function runFullLibraryScan(
  target: DirectoryRef,
  driver: IScanDriver,
  onProgress?: (progress: ScanProgress) => void
): Promise<Video[]> {
  // 1. 并发发现全库视频文件、读取 .tikclip/library.json 及现有 Dexie 索引
  const [entries, manifest, allExistingVideos] = await Promise.all([
    discoverVideoEntries(driver, [''], true),
    readLibraryManifest(target),
    getAllVideos(),
  ]);

  const existingById = new Map<string, Video>();
  for (const v of allExistingVideos) {
    existingById.set(v.id, v);
  }

  // 2. 两阶段匹配（路径命中 + 失联指纹自动追踪）
  const { matches, manifestPatches } = await matchEntriesWithManifest(driver, {
    entries,
    allExistingVideos,
    manifestVideos: manifest.videos,
    isFullScan: true,
  });

  // 3. 逐视频增量构建与落库
  const scannedVideos: Video[] = [];
  const videosToSave: Video[] = [];
  const totalItems = entries.length;

  for (let i = 0; i < totalItems; i++) {
    const entry = entries[i];
    const match = matches.get(entry);
    if (!match) continue;

    if (onProgress) {
      onProgress({
        totalItems,
        currentIndex: i + 1,
        currentName: entry.relativePath,
      });
    }

    if (match.record?.hidden === true) {
      continue;
    }

    try {
      const existingVideo = existingById.get(match.videoId);
      const result = await processDiscoveredVideo(driver, entry, match, existingVideo);
      scannedVideos.push(result.video);
      if (result.changed) {
        videosToSave.push(result.video);
      }
    } catch (err) {
      console.error(`Error processing video ${entry.relativePath}:`, err);
    }
  }

  // 4. 仅将发生实质变更的视频写入 IndexedDB，并清理已不存在或隐藏的视频
  if (videosToSave.length > 0) {
    await saveVideos(videosToSave);
  }

  const scannedIds = new Set(scannedVideos.map((v) => v.id));
  const staleVideoIds = allExistingVideos.filter((v) => !scannedIds.has(v.id)).map((v) => v.id);

  if (staleVideoIds.length > 0) {
    await deleteVideos(staleVideoIds);
  }

  // 5. 若有文件通过指纹重绑或覆盖更新，回写 .tikclip/library.json
  await flushManifestPatches(target, manifestPatches);

  return scannedVideos;
}

/**
 * 局部增量扫描指定的相对目录列表（支持根目录 "" 与多级子目录）
 * @param target 根目录引用
 * @param driver 平台扫描驱动
 * @param relativeDirs 发生变动的相对目录路径列表
 */
export async function runPartialDirectoriesScan(
  target: DirectoryRef,
  driver: IScanDriver,
  relativeDirs: string[]
): Promise<boolean> {
  const uniqueDirs = Array.from(
    new Set(
      relativeDirs
        .filter((d) => typeof d === 'string')
        .map((d) => normalizeRelativeDir(d))
        .filter((d) => !d.split('/').some((seg) => seg && shouldIgnoreDirectoryName(seg)))
    )
  );

  if (uniqueDirs.length === 0) {
    return false;
  }

  const scannedDirsSet = new Set(uniqueDirs);

  const [entries, manifest, allExistingVideos] = await Promise.all([
    discoverVideoEntries(driver, uniqueDirs, false),
    readLibraryManifest(target),
    getAllVideos(),
  ]);

  const existingById = new Map<string, Video>();
  const existingInDirs: Video[] = [];
  for (const v of allExistingVideos) {
    existingById.set(v.id, v);
    if (scannedDirsSet.has(normalizeRelativeDir(v.folderName))) {
      existingInDirs.push(v);
    }
  }

  const { matches, manifestPatches } = await matchEntriesWithManifest(driver, {
    entries,
    allExistingVideos,
    manifestVideos: manifest.videos,
    isFullScan: false,
    scannedDirsSet,
  });

  const activeIds = new Set<string>();
  const videosToSave: Video[] = [];

  for (const entry of entries) {
    const match = matches.get(entry);
    if (!match || match.record?.hidden === true) continue;

    try {
      const existingVideo = existingById.get(match.videoId);
      const result = await processDiscoveredVideo(driver, entry, match, existingVideo);
      activeIds.add(result.video.id);
      if (result.changed) {
        videosToSave.push(result.video);
      }
    } catch (err) {
      console.error(`Error syncing video ${entry.relativePath}:`, err);
    }
  }

  if (videosToSave.length > 0) {
    await saveVideos(videosToSave);
  }

  const staleVideoIds = existingInDirs.filter((v) => !activeIds.has(v.id)).map((v) => v.id);
  if (staleVideoIds.length > 0) {
    await deleteVideos(staleVideoIds);
  }

  await flushManifestPatches(target, manifestPatches);

  return videosToSave.length > 0 || staleVideoIds.length > 0 || manifestPatches.size > 0;
}

// 确保获取视频的轻量指纹并顺手缓存回 Dexie（仅在用户编辑/剪辑/隐藏时按需计算）
async function ensureVideoFingerprint(
  video: Video,
  computeFingerprint: (folderName: string, fileName: string) => Promise<string>
): Promise<string> {
  if (video.fingerprint) {
    return video.fingerprint;
  }
  try {
    const fp = await computeFingerprint(video.folderName, video.fileName);
    if (fp) {
      await updateVideo(video.id, { fingerprint: fp }).catch(() => {});
    }
    return fp;
  } catch (err) {
    console.warn(`Failed to compute fingerprint for ${video.fileName}:`, err);
    return '';
  }
}

/**
 * 持久化视频元数据至 .tikclip/library.json
 * @param target 根目录引用
 * @param video 目标视频
 * @param metadata 更新后的元数据
 * @param computeFingerprint 平台指纹计算回调
 */
export async function persistVideoMetadataToLibrary(
  target: DirectoryRef,
  video: Video,
  metadata: VideoMetadataPatch,
  computeFingerprint: (folderName: string, fileName: string) => Promise<string>
): Promise<void> {
  const fingerprint = await ensureVideoFingerprint(video, computeFingerprint);
  const relativePath = buildRelativeVideoPath(video.folderName, video.fileName);

  await mutateLibraryManifest(target, (manifest) => {
    const prev = manifest.videos[video.id];
    const now = Date.now();
    manifest.videos[video.id] = {
      ...prev,
      path: relativePath,
      size: video.videoSize ?? prev?.size ?? 0,
      fingerprint: fingerprint || prev?.fingerprint || '',
      name: metadata.name,
      category: metadata.category?.trim() || undefined,
      actor: metadata.actor?.trim() || undefined,
      description: metadata.description?.trim() || undefined,
      links: metadata.links && metadata.links.length > 0 ? metadata.links : undefined,
      createdAt: prev?.createdAt ?? video.createdAt ?? now,
      updatedAt: now,
    };
    return true;
  });
}

/**
 * 同步视频片段列表至 .tikclip/library.json
 * @param target 根目录引用
 * @param video 目标视频
 * @param clips 最新片段列表
 * @param computeFingerprint 平台指纹计算回调
 */
export async function persistVideoClipsToLibrary(
  target: DirectoryRef,
  video: Video,
  clips: Clip[],
  computeFingerprint: (folderName: string, fileName: string) => Promise<string>
): Promise<void> {
  const fingerprint = await ensureVideoFingerprint(video, computeFingerprint);
  const relativePath = buildRelativeVideoPath(video.folderName, video.fileName);

  await mutateLibraryManifest(target, (manifest) => {
    const prev = manifest.videos[video.id];
    const now = Date.now();
    manifest.videos[video.id] = {
      ...prev,
      path: relativePath,
      size: video.videoSize ?? prev?.size ?? 0,
      fingerprint: fingerprint || prev?.fingerprint || '',
      name: prev?.name || video.name || undefined,
      category: prev?.category || video.category || undefined,
      clips: clips.map((clip) => ({
        id: clip.id,
        startTime: clip.startTime,
        endTime: clip.endTime,
        tags: clip.tags || [],
        createdAt: clip.createdAt,
        updatedAt: clip.updatedAt,
      })),
      createdAt: prev?.createdAt ?? video.createdAt ?? now,
      updatedAt: now,
    };
    return true;
  });
}

/**
 * 在 .tikclip/library.json 中将视频标记为隐藏
 * @param target 根目录引用
 * @param video 目标视频
 * @param computeFingerprint 平台指纹计算回调
 */
export async function persistVideoHiddenToLibrary(
  target: DirectoryRef,
  video: Video,
  computeFingerprint: (folderName: string, fileName: string) => Promise<string>
): Promise<void> {
  const fingerprint = await ensureVideoFingerprint(video, computeFingerprint);
  const relativePath = buildRelativeVideoPath(video.folderName, video.fileName);

  await mutateLibraryManifest(target, (manifest) => {
    const prev = manifest.videos[video.id];
    const now = Date.now();
    manifest.videos[video.id] = {
      ...prev,
      path: relativePath,
      size: video.videoSize ?? prev?.size ?? 0,
      fingerprint: fingerprint || prev?.fingerprint || '',
      name: prev?.name || video.name || undefined,
      hidden: true,
      createdAt: prev?.createdAt ?? video.createdAt ?? now,
      updatedAt: now,
    };
    return true;
  });
}
