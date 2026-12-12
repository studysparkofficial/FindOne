import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Storage } from '@google-cloud/storage';
import { env } from '../config/env.js';
import { getFirebaseServiceAccount } from './firebaseAdmin.js';
import {
  createPresignedS3Upload,
  isS3Configured,
  uploadBufferToS3,
  uploadFileToS3,
} from './s3.js';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const AVATAR_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export const CHAT_MEDIA_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/pjpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
  ['image/bmp', 'bmp'],
  ['image/x-ms-bmp', 'bmp'],
  ['video/mp4', 'mp4'],
  ['video/x-m4v', 'mp4'],
  ['video/3gpp', 'mp4'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov'],
  ['audio/webm', 'webm'],
  ['audio/ogg', 'ogg'],
  ['audio/opus', 'ogg'],
  ['audio/3gpp', 'm4a'],
  ['audio/mp4', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/m4a', 'm4a'],
  ['audio/aac', 'aac'],
  ['audio/x-aac', 'aac'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['application/pdf', 'pdf'],
]);

const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CHAT_MEDIA_BYTES = 500 * 1024 * 1024; // 500 MB
export const DEFAULT_CHUNK_SIZE_BYTES = 750 * 1024; // 750 KB chunks (safe under 1 MB reverse proxies)
export const LOCAL_MEDIA_DIR = path.resolve(__dirname, '../../.findone-media');
export const LEGACY_LOCAL_MEDIA_DIR = '/tmp/findone-media';
export const CHUNK_TEMP_DIR = '/tmp/findone-chunks';

const SAFE_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let storageClient: Storage | null = null;

interface ChunkSessionMeta {
  uploadId: string;
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  ext: string;
  totalSize: number;
  totalChunks: number;
  createdAt: number;
}

export function getGcsBucketName(): string {
  const explicit = (
    env.GCS_BUCKET ||
    env.FIREBASE_STORAGE_BUCKET ||
    process.env.VITE_FIREBASE_STORAGE_BUCKET ||
    ''
  )
    .trim()
    .replace(/^gs:\/\//, '')
    .replace(/\/$/, '');
  if (explicit) return explicit;

  const creds = getFirebaseServiceAccount();
  return creds ? `${creds.projectId}.firebasestorage.app` : '';
}

export function isGoogleCloudStorageConfigured(): boolean {
  const bucketName = getGcsBucketName();
  if (!bucketName) return false;
  return Boolean(getFirebaseServiceAccount() || env.GCS_BUCKET || env.FIREBASE_STORAGE_BUCKET);
}

let cachedBucketCheck: { bucketName: string; available: boolean; checkedAt: number } | null = null;
const BUCKET_CHECK_TTL_MS = 5 * 60 * 1000;

async function isBucketAvailable(storage: Storage, bucketName: string): Promise<boolean> {
  const now = Date.now();
  if (
    cachedBucketCheck &&
    cachedBucketCheck.bucketName === bucketName &&
    now - cachedBucketCheck.checkedAt < BUCKET_CHECK_TTL_MS
  ) {
    return cachedBucketCheck.available;
  }
  try {
    const [exists] = await storage.bucket(bucketName).exists();
    cachedBucketCheck = { bucketName, available: Boolean(exists), checkedAt: now };
    return Boolean(exists);
  } catch {
    cachedBucketCheck = { bucketName, available: false, checkedAt: now };
    return false;
  }
}

export function getStorageClient(): Storage | null {
  if (!isGoogleCloudStorageConfigured()) {
    return null;
  }
  if (!storageClient) {
    const creds = getFirebaseServiceAccount();
    const retryOptions = {
      autoRetry: true,
      maxRetries: 1,
      totalTimeout: 60,
    };
    storageClient = creds
      ? new Storage({
          projectId: creds.projectId,
          credentials: {
            client_email: creds.clientEmail,
            private_key: creds.privateKey,
          },
          retryOptions,
        })
      : new Storage({ retryOptions });
  }
  return storageClient;
}

function buildPublicUrl(
  _bucketName: string,
  key: string,
  _downloadToken?: string,
  _isPublicObject = true,
): string {
  if (env.GCS_PUBLIC_BASE_URL) {
    return `${env.GCS_PUBLIC_BASE_URL.trim().replace(/\/$/, '')}/${key}`;
  }
  return `/api/media/gcs/${key}`;
}

export function validateMediaUpload(params: {
  folder: 'avatars' | 'chat';
  contentType: string;
  contentLength: number;
}): { ext: string } {
  const mimeMap = params.folder === 'avatars' ? AVATAR_MIME_TYPES : CHAT_MEDIA_MIME_TYPES;
  const maxBytes = params.folder === 'avatars' ? MAX_AVATAR_BYTES : MAX_CHAT_MEDIA_BYTES;
  const ext = mimeMap.get(params.contentType);
  if (!ext) {
    throw new Error(
      params.folder === 'avatars'
        ? 'Unsupported image type. Allowed: JPEG, PNG, WebP.'
        : 'Unsupported file type. Allowed: JPEG, PNG, WebP, GIF, MP4, WebM, MOV, OGG, M4A, MP3, WAV, PDF.',
    );
  }
  if (params.contentLength <= 0 || params.contentLength > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`File size must be between 1 byte and ${maxMb} MB.`);
  }
  return { ext };
}

export function resolveLocalMediaPath(fileId: string): string | null {
  const primary = path.join(LOCAL_MEDIA_DIR, fileId);
  if (existsSync(primary)) return primary;
  const legacy = path.join(LEGACY_LOCAL_MEDIA_DIR, fileId);
  if (existsSync(legacy)) return legacy;
  return null;
}

export async function createPresignedMediaUpload(params: {
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  contentLength: number;
}): Promise<{ uploadUrl: string; publicUrl: string; key: string } | null> {
  const { ext } = validateMediaUpload(params);
  const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;

  if (isS3Configured()) {
    const s3Signed = await createPresignedS3Upload({
      key,
      contentType: params.contentType,
    });
    if (s3Signed) {
      return s3Signed;
    }
  }

  const storage = getStorageClient();
  const bucketName = getGcsBucketName();
  if (!storage || !bucketName) {
    return null;
  }

  const file = storage.bucket(bucketName).file(key);

  const [uploadUrl] = await file.getSignedUrl({
    version: 'v4',
    action: 'write',
    expires: Date.now() + 120 * 1000,
    contentType: params.contentType,
  });

  return {
    uploadUrl,
    publicUrl: buildPublicUrl(bucketName, key),
    key,
  };
}

const TRANSCODE_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/opus',
  'audio/3gpp',
]);

const TRANSCODE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/x-m4v',
  'video/3gpp',
  'video/webm',
  'video/quicktime',
]);
const MAX_VIDEO_TRANSCODE_BYTES = 250 * 1024 * 1024; // 250 MB

interface ProbedStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  profile?: string;
  width?: number;
  height?: number;
  level?: number;
}

async function probeMediaStreams(filePath: string): Promise<ProbedStream[]> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,pix_fmt,profile,width,height,level',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 10_000 },
    );
    const parsed = JSON.parse(stdout) as { streams?: ProbedStream[] };
    return Array.isArray(parsed.streams) ? parsed.streams : [];
  } catch {
    return [];
  }
}

export async function normalizeVideoFileToMp4(
  inPath: string,
  contentType: string,
  outPath: string,
  options?: { forceTranscode?: boolean },
): Promise<boolean> {
  const streams = await probeMediaStreams(inPath);
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  if (!videoStream) {
    return false;
  }

  const width = typeof videoStream.width === 'number' ? videoStream.width : 0;
  const height = typeof videoStream.height === 'number' ? videoStream.height : 0;
  const level = typeof videoStream.level === 'number' ? videoStream.level : 0;
  const profile = (videoStream.profile || '').trim().toLowerCase();

  const isMp4Container = contentType === 'video/mp4' || contentType === 'video/x-m4v';
  const isUniversalResolution = width > 0 && height > 0 && width <= 1920 && height <= 1920;
  const isUniversalProfile =
    !profile || ['constrained baseline', 'baseline', 'main', 'high'].includes(profile);
  const isUniversalLevel = level <= 42;
  const isUniversalVideoCodec =
    videoStream.codec_name === 'h264' &&
    (!videoStream.pix_fmt || videoStream.pix_fmt === 'yuv420p' || videoStream.pix_fmt === 'yuvj420p') &&
    isUniversalResolution &&
    isUniversalProfile &&
    isUniversalLevel;
  const isUniversalAudioCodec =
    !audioStream || audioStream.codec_name === 'aac' || audioStream.codec_name === 'mp3';

  if (!options?.forceTranscode && isMp4Container && isUniversalVideoCodec && isUniversalAudioCodec) {
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          inPath,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          '-f',
          'mp4',
          outPath,
        ],
        { timeout: 25_000 },
      );
      const stat = await fs.stat(outPath);
      if (stat.size > 0) {
        return true;
      }
    } catch {
      await fs.unlink(outPath).catch(() => undefined);
    }
  }

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        inPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-c:v',
        'libx264',
        '-preset',
        'superfast',
        '-crf',
        '24',
        '-profile:v',
        'main',
        '-level:v',
        '4.1',
        '-pix_fmt',
        'yuv420p',
        '-vf',
        "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))',pad=ceil(iw/2)*2:ceil(ih/2)*2",
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        outPath,
      ],
      { timeout: 180_000 },
    );
    const stat = await fs.stat(outPath);
    return stat.size > 0;
  } catch {
    await fs.unlink(outPath).catch(() => undefined);
    return false;
  }
}

const COMPAT_VIDEO_DIR = path.join(os.tmpdir(), 'findone-video-compat');
const compatJobs = new Map<string, Promise<string | null>>();

export async function ensureBrowserPlayableVideoCompat(params: {
  cacheKey: string;
  downloadToFile: (destPath: string) => Promise<boolean>;
}): Promise<string | null> {
  const safeHash = crypto.createHash('sha256').update(params.cacheKey).digest('hex');
  const cachedOutPath = path.join(COMPAT_VIDEO_DIR, `${safeHash}.mp4`);

  if (existsSync(cachedOutPath)) {
    const stat = await fs.stat(cachedOutPath).catch(() => null);
    if (stat && stat.size > 0) {
      return cachedOutPath;
    }
  }

  const existing = compatJobs.get(safeHash);
  if (existing) {
    return existing;
  }

  const job = (async () => {
    await fs.mkdir(COMPAT_VIDEO_DIR, { recursive: true });
    const rawInPath = path.join(COMPAT_VIDEO_DIR, `${safeHash}-src-${crypto.randomUUID()}`);
    const tmpOutPath = path.join(COMPAT_VIDEO_DIR, `${safeHash}-tmp-${crypto.randomUUID()}.mp4`);
    try {
      const downloaded = await params.downloadToFile(rawInPath);
      if (!downloaded) return null;
      const stat = await fs.stat(rawInPath).catch(() => null);
      if (!stat || stat.size === 0 || stat.size > MAX_VIDEO_TRANSCODE_BYTES) {
        return null;
      }
      const ok = await normalizeVideoFileToMp4(rawInPath, 'video/mp4', tmpOutPath, {
        forceTranscode: true,
      });
      if (!ok) return null;
      await fs.rename(tmpOutPath, cachedOutPath);
      return cachedOutPath;
    } catch {
      await fs.unlink(tmpOutPath).catch(() => undefined);
      return null;
    } finally {
      await fs.unlink(rawInPath).catch(() => undefined);
      compatJobs.delete(safeHash);
    }
  })();

  compatJobs.set(safeHash, job);
  return job;
}

async function maybeNormalizeVoiceBufferToM4a(
  contentType: string,
  buffer: Buffer,
): Promise<{ contentType: string; buffer: Buffer } | null> {
  if (!TRANSCODE_AUDIO_MIMES.has(contentType) || buffer.byteLength > 20 * 1024 * 1024) {
    return null;
  }
  const tmpId = crypto.randomUUID();
  const inPath = path.join(os.tmpdir(), `findone-in-${tmpId}`);
  const outPath = path.join(os.tmpdir(), `findone-out-${tmpId}.m4a`);
  try {
    await fs.writeFile(inPath, buffer);
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', inPath, '-vn', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', outPath],
      { timeout: 10_000 },
    );
    const converted = await fs.readFile(outPath);
    if (converted.byteLength > 0) {
      return { contentType: 'audio/mp4', buffer: converted };
    }
    return null;
  } catch {
    return null;
  } finally {
    await fs.unlink(inPath).catch(() => undefined);
    await fs.unlink(outPath).catch(() => undefined);
  }
}

async function maybeNormalizeVoiceFileToM4a(
  contentType: string,
  filePath: string,
  size: number,
): Promise<{ contentType: string; filePath: string; size: number; cleanup?: () => Promise<void> } | null> {
  if (!TRANSCODE_AUDIO_MIMES.has(contentType) || size > 20 * 1024 * 1024) {
    return null;
  }
  const outPath = path.join(os.tmpdir(), `findone-out-${crypto.randomUUID()}.m4a`);
  try {
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', filePath, '-vn', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', outPath],
      { timeout: 12_000 },
    );
    const stat = await fs.stat(outPath);
    if (stat.size > 0) {
      return {
        contentType: 'audio/mp4',
        filePath: outPath,
        size: stat.size,
        cleanup: async () => {
          await fs.unlink(outPath).catch(() => undefined);
        },
      };
    }
    await fs.unlink(outPath).catch(() => undefined);
    return null;
  } catch {
    await fs.unlink(outPath).catch(() => undefined);
    return null;
  }
}

async function maybeNormalizeVideoBufferToMp4(
  contentType: string,
  buffer: Buffer,
): Promise<{ contentType: string; buffer: Buffer } | null> {
  if (!TRANSCODE_VIDEO_MIMES.has(contentType) || buffer.byteLength > MAX_VIDEO_TRANSCODE_BYTES) {
    return null;
  }
  const tmpId = crypto.randomUUID();
  const inPath = path.join(os.tmpdir(), `findone-vin-${tmpId}`);
  const outPath = path.join(os.tmpdir(), `findone-vout-${tmpId}.mp4`);
  try {
    await fs.writeFile(inPath, buffer);
    const ok = await normalizeVideoFileToMp4(inPath, contentType, outPath);
    if (ok) {
      const converted = await fs.readFile(outPath);
      if (converted.byteLength > 0) {
        return { contentType: 'video/mp4', buffer: converted };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    await fs.unlink(inPath).catch(() => undefined);
    await fs.unlink(outPath).catch(() => undefined);
  }
}

async function maybeNormalizeVideoFileToMp4(
  contentType: string,
  filePath: string,
  size: number,
): Promise<{ contentType: string; filePath: string; size: number; cleanup?: () => Promise<void> } | null> {
  if (!TRANSCODE_VIDEO_MIMES.has(contentType) || size > MAX_VIDEO_TRANSCODE_BYTES) {
    return null;
  }
  const outPath = path.join(os.tmpdir(), `findone-vout-${crypto.randomUUID()}.mp4`);
  try {
    const ok = await normalizeVideoFileToMp4(filePath, contentType, outPath);
    if (ok) {
      const stat = await fs.stat(outPath);
      if (stat.size > 0) {
        return {
          contentType: 'video/mp4',
          filePath: outPath,
          size: stat.size,
          cleanup: async () => {
            await fs.unlink(outPath).catch(() => undefined);
          },
        };
      }
    }
    await fs.unlink(outPath).catch(() => undefined);
    return null;
  } catch {
    await fs.unlink(outPath).catch(() => undefined);
    return null;
  }
}

export async function uploadMediaBuffer(params: {
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  buffer: Buffer;
}): Promise<{ publicUrl: string; key: string; storage: 's3' | 'gcs' | 'local' }> {
  validateMediaUpload({
    folder: params.folder,
    contentType: params.contentType,
    contentLength: params.buffer.byteLength,
  });

  const normalizedVoice =
    params.folder === 'chat'
      ? await maybeNormalizeVoiceBufferToM4a(params.contentType, params.buffer)
      : null;
  const normalizedVideo =
    params.folder === 'chat' && !normalizedVoice
      ? await maybeNormalizeVideoBufferToMp4(params.contentType, params.buffer)
      : null;
  const effectiveType = normalizedVoice?.contentType ?? normalizedVideo?.contentType ?? params.contentType;
  const effectiveBuffer = normalizedVoice?.buffer ?? normalizedVideo?.buffer ?? params.buffer;
  const ext = validateMediaUpload({
    folder: params.folder,
    contentType: effectiveType,
    contentLength: effectiveBuffer.byteLength,
  }).ext;

  if (isS3Configured()) {
    const s3Key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
    const s3Uploaded = await uploadBufferToS3({
      key: s3Key,
      contentType: effectiveType,
      buffer: effectiveBuffer,
    });
    if (s3Uploaded) {
      return {
        ...s3Uploaded,
        storage: 's3',
      };
    }
  }

  const storage = getStorageClient();
  const bucketName = getGcsBucketName();
  if (storage && bucketName && (await isBucketAvailable(storage, bucketName))) {
    const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
    const downloadToken = crypto.randomUUID();
    const bucket = storage.bucket(bucketName);
    const file = bucket.file(key);

    try {
      await file.save(effectiveBuffer, {
        resumable: false,
        metadata: {
          contentType: effectiveType,
          cacheControl: 'public, max-age=31536000',
          metadata: {
            firebaseStorageDownloadTokens: downloadToken,
          },
        },
      });

      return {
        publicUrl: buildPublicUrl(bucketName, key, downloadToken, true),
        key,
        storage: 'gcs',
      };
    } catch (err) {
      cachedBucketCheck = { bucketName, available: false, checkedAt: Date.now() };
      console.warn(
        '[FindOne GCS Warning] Falling back to local media store:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  await fs.mkdir(LOCAL_MEDIA_DIR, { recursive: true });
  const fileName = `${crypto.randomUUID()}.${ext}`;
  const filePath = path.join(LOCAL_MEDIA_DIR, fileName);
  await fs.writeFile(filePath, effectiveBuffer);

  return {
    publicUrl: `/api/media/files/${fileName}`,
    key: fileName,
    storage: 'local',
  };
}

export async function uploadMediaFromFile(params: {
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  filePath: string;
  size: number;
}): Promise<{ publicUrl: string; key: string; storage: 's3' | 'gcs' | 'local' }> {
  validateMediaUpload({
    folder: params.folder,
    contentType: params.contentType,
    contentLength: params.size,
  });

  const normalizedVoice =
    params.folder === 'chat'
      ? await maybeNormalizeVoiceFileToM4a(params.contentType, params.filePath, params.size)
      : null;
  const normalizedVideo =
    params.folder === 'chat' && !normalizedVoice
      ? await maybeNormalizeVideoFileToMp4(params.contentType, params.filePath, params.size)
      : null;
  const effectiveType = normalizedVoice?.contentType ?? normalizedVideo?.contentType ?? params.contentType;
  const effectivePath = normalizedVoice?.filePath ?? normalizedVideo?.filePath ?? params.filePath;
  const effectiveSize = normalizedVoice?.size ?? normalizedVideo?.size ?? params.size;
  const { ext } = validateMediaUpload({
    folder: params.folder,
    contentType: effectiveType,
    contentLength: effectiveSize,
  });

  try {
    if (isS3Configured()) {
      const s3Key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
      const s3Uploaded = await uploadFileToS3({
        key: s3Key,
        contentType: effectiveType,
        filePath: effectivePath,
        size: effectiveSize,
      });
      if (s3Uploaded) {
        return {
          ...s3Uploaded,
          storage: 's3',
        };
      }
    }

    const storage = getStorageClient();
    const bucketName = getGcsBucketName();
    if (storage && bucketName && (await isBucketAvailable(storage, bucketName))) {
      const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
      const downloadToken = crypto.randomUUID();
      const file = storage.bucket(bucketName).file(key);

      try {
        await pipeline(
          createReadStream(effectivePath),
          file.createWriteStream({
            resumable: effectiveSize > 10 * 1024 * 1024,
            metadata: {
              contentType: effectiveType,
              cacheControl: 'public, max-age=31536000',
              metadata: {
                firebaseStorageDownloadTokens: downloadToken,
              },
            },
          }),
        );

        return {
          publicUrl: buildPublicUrl(bucketName, key, downloadToken, true),
          key,
          storage: 'gcs',
        };
      } catch (err) {
        cachedBucketCheck = { bucketName, available: false, checkedAt: Date.now() };
        console.warn(
          '[FindOne GCS Warning] Streaming upload failed, falling back to local media store:',
          err instanceof Error ? err.message : err,
        );
      }
    }

    await fs.mkdir(LOCAL_MEDIA_DIR, { recursive: true });
    const fileName = `${crypto.randomUUID()}.${ext}`;
    const destPath = path.join(LOCAL_MEDIA_DIR, fileName);
    try {
      await fs.rename(effectivePath, destPath);
    } catch {
      await fs.copyFile(effectivePath, destPath);
    }

    return {
      publicUrl: `/api/media/files/${fileName}`,
      key: fileName,
      storage: 'local',
    };
  } finally {
    await normalizedVoice?.cleanup?.();
    await normalizedVideo?.cleanup?.();
  }
}

function getSessionDir(uploadId: string): string {
  if (!SAFE_UUID_REGEX.test(uploadId)) {
    throw new Error('Invalid upload session ID');
  }
  return path.join(CHUNK_TEMP_DIR, uploadId);
}

async function readSessionMeta(uploadId: string, userId: string): Promise<ChunkSessionMeta> {
  const sessionDir = getSessionDir(uploadId);
  const raw = await fs.readFile(path.join(sessionDir, 'meta.json'), 'utf8');
  const meta = JSON.parse(raw) as ChunkSessionMeta;
  if (meta.userId !== userId) {
    throw new Error('Unauthorized upload session');
  }
  return meta;
}

export async function initChunkedUpload(params: {
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  totalSize: number;
  totalChunks: number;
}): Promise<{ uploadId: string; chunkSize: number }> {
  const { ext } = validateMediaUpload({
    folder: params.folder,
    contentType: params.contentType,
    contentLength: params.totalSize,
  });

  if (!Number.isInteger(params.totalChunks) || params.totalChunks < 1 || params.totalChunks > 2000) {
    throw new Error('Invalid totalChunks count');
  }

  const uploadId = crypto.randomUUID();
  const sessionDir = getSessionDir(uploadId);
  await fs.mkdir(sessionDir, { recursive: true });

  const meta: ChunkSessionMeta = {
    uploadId,
    userId: params.userId,
    folder: params.folder,
    contentType: params.contentType,
    ext,
    totalSize: params.totalSize,
    totalChunks: params.totalChunks,
    createdAt: Date.now(),
  };

  await fs.writeFile(path.join(sessionDir, 'meta.json'), JSON.stringify(meta));
  return { uploadId, chunkSize: DEFAULT_CHUNK_SIZE_BYTES };
}

export async function writeUploadChunk(params: {
  userId: string;
  uploadId: string;
  chunkIndex: number;
  buffer: Buffer;
}): Promise<{ receivedBytes: number }> {
  const meta = await readSessionMeta(params.uploadId, params.userId);
  if (
    !Number.isInteger(params.chunkIndex) ||
    params.chunkIndex < 0 ||
    params.chunkIndex >= meta.totalChunks
  ) {
    throw new Error('Invalid chunk index');
  }
  if (params.buffer.byteLength <= 0) {
    throw new Error('Chunk payload cannot be empty');
  }

  const chunkPath = path.join(
    getSessionDir(params.uploadId),
    `chunk-${String(params.chunkIndex).padStart(6, '0')}`,
  );
  await fs.writeFile(chunkPath, params.buffer);
  return { receivedBytes: params.buffer.byteLength };
}

export async function completeChunkedUpload(params: {
  userId: string;
  uploadId: string;
}): Promise<{ publicUrl: string; key: string; storage: 's3' | 'gcs' | 'local'; size: number }> {
  const meta = await readSessionMeta(params.uploadId, params.userId);
  const sessionDir = getSessionDir(params.uploadId);
  const assembledPath = path.join(sessionDir, `assembled.${meta.ext}`);

  try {
    let assembledBytes = 0;
    const outHandle = await fs.open(assembledPath, 'w');

    try {
      for (let i = 0; i < meta.totalChunks; i++) {
        const chunkPath = path.join(sessionDir, `chunk-${String(i).padStart(6, '0')}`);
        let stat;
        try {
          stat = await fs.stat(chunkPath);
        } catch {
          throw new Error(`Missing chunk ${i + 1} of ${meta.totalChunks}`);
        }
        assembledBytes += stat.size;
        if (assembledBytes > MAX_CHAT_MEDIA_BYTES) {
          throw new Error('Assembled file exceeds 500 MB limit');
        }

        const rs = createReadStream(chunkPath);
        for await (const chunk of rs) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          await outHandle.write(buf);
        }
      }
    } finally {
      await outHandle.close().catch(() => undefined);
    }

    if (assembledBytes !== meta.totalSize) {
      throw new Error(
        `Uploaded size mismatch (expected ${meta.totalSize} bytes, received ${assembledBytes} bytes)`,
      );
    }

    const result = await uploadMediaFromFile({
      userId: meta.userId,
      folder: meta.folder,
      contentType: meta.contentType,
      filePath: assembledPath,
      size: assembledBytes,
    });

    return {
      ...result,
      size: assembledBytes,
    };
  } finally {
    await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function abortChunkedUpload(params: {
  userId: string;
  uploadId: string;
}): Promise<void> {
  try {
    await readSessionMeta(params.uploadId, params.userId);
    await fs.rm(getSessionDir(params.uploadId), { recursive: true, force: true });
  } catch {
    // Ignore missing or unauthorized session during cleanup
  }
}

const CHUNK_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const VIDEO_COMPAT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const VIDEO_COMPAT_MAX_BYTES = 150 * 1024 * 1024; // 150 MB cap
const TEMP_TRANSCODE_TTL_MS = 30 * 60 * 1000; // 30 minutes
let mediaCleanupInterval: NodeJS.Timeout | null = null;

export async function cleanupStaleMediaCaches(nowMs = Date.now()): Promise<{
  removedChunks: number;
  removedCompatFiles: number;
  removedTempFiles: number;
}> {
  let removedChunks = 0;
  let removedCompatFiles = 0;
  let removedTempFiles = 0;

  try {
    const chunkEntries = await fs.readdir(CHUNK_TEMP_DIR, { withFileTypes: true }).catch(() => []);
    for (const entry of chunkEntries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(CHUNK_TEMP_DIR, entry.name);
      const stat = await fs.stat(dirPath).catch(() => null);
      if (stat && nowMs - stat.mtimeMs > CHUNK_SESSION_TTL_MS) {
        await fs.rm(dirPath, { recursive: true, force: true }).catch(() => undefined);
        removedChunks++;
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  try {
    const compatEntries = await fs.readdir(COMPAT_VIDEO_DIR, { withFileTypes: true }).catch(() => []);
    const retained: Array<{ path: string; size: number; mtimeMs: number }> = [];
    for (const entry of compatEntries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(COMPAT_VIDEO_DIR, entry.name);
      const stat = await fs.stat(filePath).catch(() => null);
      if (!stat) continue;
      if (nowMs - stat.mtimeMs > VIDEO_COMPAT_TTL_MS) {
        await fs.unlink(filePath).catch(() => undefined);
        removedCompatFiles++;
      } else {
        retained.push({ path: filePath, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }

    let totalBytes = retained.reduce((sum, item) => sum + item.size, 0);
    if (totalBytes > VIDEO_COMPAT_MAX_BYTES) {
      retained.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of retained) {
        if (totalBytes <= VIDEO_COMPAT_MAX_BYTES) break;
        await fs.unlink(item.path).catch(() => undefined);
        totalBytes -= item.size;
        removedCompatFiles++;
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  try {
    const tmpDir = os.tmpdir();
    const tmpEntries = await fs.readdir(tmpDir, { withFileTypes: true }).catch(() => []);
    for (const entry of tmpEntries) {
      if (!entry.isFile()) continue;
      if (!/^findone-(?:in|out|vin|vout)-/.test(entry.name)) continue;
      const filePath = path.join(tmpDir, entry.name);
      const stat = await fs.stat(filePath).catch(() => null);
      if (stat && nowMs - stat.mtimeMs > TEMP_TRANSCODE_TTL_MS) {
        await fs.unlink(filePath).catch(() => undefined);
        removedTempFiles++;
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  return { removedChunks, removedCompatFiles, removedTempFiles };
}

export function startMediaCacheCleanupScheduler(): void {
  void cleanupStaleMediaCaches();
  if (mediaCleanupInterval) return;
  mediaCleanupInterval = setInterval(() => {
    void cleanupStaleMediaCaches();
  }, 30 * 60 * 1000);
  if (typeof mediaCleanupInterval.unref === 'function') {
    mediaCleanupInterval.unref();
  }
}

export function stopMediaCacheCleanupScheduler(): void {
  if (mediaCleanupInterval) {
    clearInterval(mediaCleanupInterval);
    mediaCleanupInterval = null;
  }
}
