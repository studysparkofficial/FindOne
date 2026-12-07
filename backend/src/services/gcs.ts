import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { Storage } from '@google-cloud/storage';
import { env } from '../config/env.js';
import { getFirebaseServiceAccount } from './firebaseAdmin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const AVATAR_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export const CHAT_MEDIA_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['video/mp4', 'mp4'],
  ['video/x-m4v', 'mp4'],
  ['video/webm', 'webm'],
  ['video/quicktime', 'mov'],
  ['audio/webm', 'webm'],
  ['audio/ogg', 'ogg'],
  ['audio/mp4', 'm4a'],
  ['audio/mpeg', 'mp3'],
  ['audio/wav', 'wav'],
  ['application/pdf', 'pdf'],
]);

const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CHAT_MEDIA_BYTES = 500 * 1024 * 1024; // 500 MB
export const DEFAULT_CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB chunks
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

export function getStorageClient(): Storage | null {
  if (!isGoogleCloudStorageConfigured()) {
    return null;
  }
  if (!storageClient) {
    const creds = getFirebaseServiceAccount();
    const retryOptions = {
      autoRetry: true,
      maxRetries: 1,
      totalTimeout: 8,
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
  bucketName: string,
  key: string,
  downloadToken?: string,
  isPublicObject = true,
): string {
  if (env.GCS_PUBLIC_BASE_URL) {
    return `${env.GCS_PUBLIC_BASE_URL.trim().replace(/\/$/, '')}/${key}`;
  }
  if (
    downloadToken &&
    (bucketName.endsWith('.firebasestorage.app') || bucketName.endsWith('.appspot.com'))
  ) {
    return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucketName)}/o/${encodeURIComponent(key)}?alt=media&token=${downloadToken}`;
  }
  if (!isPublicObject) {
    return `/api/media/gcs/${key}`;
  }
  return `https://storage.googleapis.com/${bucketName}/${key}`;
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

  const storage = getStorageClient();
  const bucketName = getGcsBucketName();
  if (!storage || !bucketName) {
    return null;
  }

  const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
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

export async function uploadMediaBuffer(params: {
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  buffer: Buffer;
}): Promise<{ publicUrl: string; key: string; storage: 'gcs' | 'local' }> {
  const { ext } = validateMediaUpload({
    folder: params.folder,
    contentType: params.contentType,
    contentLength: params.buffer.byteLength,
  });

  const storage = getStorageClient();
  const bucketName = getGcsBucketName();
  if (storage && bucketName) {
    const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
    const downloadToken = crypto.randomUUID();
    const bucket = storage.bucket(bucketName);
    const file = bucket.file(key);

    try {
      await file.save(params.buffer, {
        resumable: false,
        metadata: {
          contentType: params.contentType,
          cacheControl: 'public, max-age=31536000',
          metadata: {
            firebaseStorageDownloadTokens: downloadToken,
          },
        },
      });

      let isPublicObject = true;
      if (
        !env.GCS_PUBLIC_BASE_URL &&
        !bucketName.endsWith('.firebasestorage.app') &&
        !bucketName.endsWith('.appspot.com')
      ) {
        isPublicObject = await file
          .makePublic()
          .then(() => true)
          .catch(() => false);
      }

      return {
        publicUrl: buildPublicUrl(bucketName, key, downloadToken, isPublicObject),
        key,
        storage: 'gcs',
      };
    } catch (err) {
      console.warn(
        '[FindOne GCS Warning] Falling back to local media store:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  await fs.mkdir(LOCAL_MEDIA_DIR, { recursive: true });
  const fileName = `${crypto.randomUUID()}.${ext}`;
  const filePath = path.join(LOCAL_MEDIA_DIR, fileName);
  await fs.writeFile(filePath, params.buffer);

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
}): Promise<{ publicUrl: string; key: string; storage: 'gcs' | 'local' }> {
  const { ext } = validateMediaUpload({
    folder: params.folder,
    contentType: params.contentType,
    contentLength: params.size,
  });

  const storage = getStorageClient();
  const bucketName = getGcsBucketName();
  if (storage && bucketName) {
    const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
    const downloadToken = crypto.randomUUID();
    const file = storage.bucket(bucketName).file(key);

    try {
      await pipeline(
        createReadStream(params.filePath),
        file.createWriteStream({
          resumable: params.size > 10 * 1024 * 1024,
          metadata: {
            contentType: params.contentType,
            cacheControl: 'public, max-age=31536000',
            metadata: {
              firebaseStorageDownloadTokens: downloadToken,
            },
          },
        }),
      );

      let isPublicObject = true;
      if (
        !env.GCS_PUBLIC_BASE_URL &&
        !bucketName.endsWith('.firebasestorage.app') &&
        !bucketName.endsWith('.appspot.com')
      ) {
        isPublicObject = await file
          .makePublic()
          .then(() => true)
          .catch(() => false);
      }

      return {
        publicUrl: buildPublicUrl(bucketName, key, downloadToken, isPublicObject),
        key,
        storage: 'gcs',
      };
    } catch (err) {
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
    await fs.rename(params.filePath, destPath);
  } catch {
    await fs.copyFile(params.filePath, destPath);
  }

  return {
    publicUrl: `/api/media/files/${fileName}`,
    key: fileName,
    storage: 'local',
  };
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
}): Promise<{ publicUrl: string; key: string; storage: 'gcs' | 'local'; size: number }> {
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
