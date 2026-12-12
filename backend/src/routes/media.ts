import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  abortChunkedUpload,
  CHAT_MEDIA_MIME_TYPES,
  completeChunkedUpload,
  createPresignedMediaUpload,
  ensureBrowserPlayableVideoCompat,
  getGcsBucketName,
  getStorageClient,
  initChunkedUpload,
  MAX_CHAT_MEDIA_BYTES,
  resolveLocalMediaPath,
  uploadMediaBuffer,
  writeUploadChunk,
} from '../services/gcs.js';
import { getS3Object, headS3Object, isS3Configured } from '../services/s3.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PERSONA_MEDIA_DIR = path.resolve(__dirname, '../../assets/persona-images');

export const mediaRouter = Router();

const SAFE_FILE_ID_REGEX = /^[0-9a-f-]{36}\.(jpg|png|webp|gif|avif|bmp|mp4|webm|mov|ogg|m4a|aac|mp3|wav|pdf)$/i;
const SAFE_PERSONA_IMAGE_REGEX = /^[a-z0-9_]+\.jpg$/i;
const SAFE_GCS_KEY_REGEX = /^(avatars|chat)\/[a-zA-Z0-9_-]+\/[0-9a-f-]{36}\.(jpg|png|webp|gif|avif|bmp|mp4|webm|mov|ogg|m4a|aac|mp3|wav|pdf)$/i;

function safeDecodePathParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return '';
  }
}

mediaRouter.get('/persona/:fileName', (req, res) => {
  const fileName = String(req.params.fileName || '');
  if (!SAFE_PERSONA_IMAGE_REGEX.test(fileName)) {
    res.status(400).json({ error: 'Invalid persona media identifier' });
    return;
  }

  const filePath = path.join(PERSONA_MEDIA_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Persona image not found' });
    return;
  }

  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(filePath);
});

const EXT_CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/mp4',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
};

function resolvePlayableContentType(fileNameOrKey: string, fallbackType?: string): string {
  const ext = fileNameOrKey.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'mov' || fallbackType === 'video/quicktime') {
    return 'video/mp4';
  }
  return fallbackType || EXT_CONTENT_TYPES[ext] || 'application/octet-stream';
}

async function streamLocalFileWithRanges(
  req: express.Request,
  res: express.Response,
  filePath: string,
  fileIdForMime: string,
): Promise<boolean> {
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return false;
  }

  const totalSize = stat.size;
  const contentType = resolvePlayableContentType(fileIdForMime);

  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);

  const range = req.headers.range;
  if (range && totalSize > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      let start = match[1] ? Number(match[1]) : 0;
      let end = match[2] ? Number(match[2]) : totalSize - 1;
      if (!match[1] && match[2]) {
        const suffixLength = Number(match[2]);
        start = Math.max(0, totalSize - suffixLength);
        end = totalSize - 1;
      }
      end = Math.min(end, totalSize - 1);

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return true;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));

      if (req.method === 'HEAD') {
        res.end();
        return true;
      }

      const stream = fs.createReadStream(filePath, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
      return true;
    }
  }

  res.setHeader('Content-Length', String(totalSize));
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  const stream = fs.createReadStream(filePath);
  res.on('close', () => stream.destroy());
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  stream.pipe(res);
  return true;
}

function isVideoCompatRequested(req: express.Request, fileOrKey: string): boolean {
  const compat = String(req.query.compat || '');
  return (compat === '1' || compat === '2') && /\.(mp4|webm|mov)$/i.test(fileOrKey);
}

mediaRouter.get('/files/:fileId', async (req, res) => {
  const fileId = String(req.params.fileId || '');
  if (!SAFE_FILE_ID_REGEX.test(fileId)) {
    res.status(400).json({ error: 'Invalid media identifier' });
    return;
  }

  const filePath = resolveLocalMediaPath(fileId);
  if (!filePath) {
    res.status(404).json({ error: 'Media file not found' });
    return;
  }

  if (isVideoCompatRequested(req, fileId)) {
    const compatPath = await ensureBrowserPlayableVideoCompat({
      cacheKey: `v2:local:${fileId}`,
      downloadToFile: async (destPath) => {
        await fs.promises.copyFile(filePath, destPath);
        return true;
      },
    });
    if (compatPath && (await streamLocalFileWithRanges(req, res, compatPath, 'compat.mp4'))) {
      return;
    }
  }

  if (!(await streamLocalFileWithRanges(req, res, filePath, fileId))) {
    res.status(404).json({ error: 'Media file not found' });
  }
});

mediaRouter.get('/gcs/*', async (req, res) => {
  const key = req.path.startsWith('/gcs/') ? safeDecodePathParam(req.path.slice(5)) : '';
  if (!SAFE_GCS_KEY_REGEX.test(key)) {
    res.status(400).json({ error: 'Invalid GCS media key' });
    return;
  }

  const fallbackLocal = async () => {
    const baseName = path.basename(key);
    const localPath = SAFE_FILE_ID_REGEX.test(baseName) ? resolveLocalMediaPath(baseName) : null;
    if (localPath && isVideoCompatRequested(req, baseName)) {
      const compatPath = await ensureBrowserPlayableVideoCompat({
        cacheKey: `v2:local:${baseName}`,
        downloadToFile: async (destPath) => {
          await fs.promises.copyFile(localPath, destPath);
          return true;
        },
      });
      if (compatPath && (await streamLocalFileWithRanges(req, res, compatPath, 'compat.mp4'))) {
        return true;
      }
    }
    if (localPath && (await streamLocalFileWithRanges(req, res, localPath, baseName))) {
      return true;
    }
    return false;
  };

  const storage = getStorageClient();
  const bucketName = getGcsBucketName();
  if (!storage || !bucketName) {
    if (!(await fallbackLocal())) {
      res.status(404).json({ error: 'Google Cloud Storage not configured' });
    }
    return;
  }

  try {
    const file = storage.bucket(bucketName).file(key);
    if (isVideoCompatRequested(req, key)) {
      const compatPath = await ensureBrowserPlayableVideoCompat({
        cacheKey: `v2:gcs:${bucketName}:${key}`,
        downloadToFile: async (destPath) => {
          try {
            await file.download({ destination: destPath });
            return true;
          } catch {
            return false;
          }
        },
      });
      if (compatPath && (await streamLocalFileWithRanges(req, res, compatPath, 'compat.mp4'))) {
        return;
      }
    }

    const [metadata] = await file.getMetadata();
    const totalSize = Number(metadata.size || 0);
    const contentType = resolvePlayableContentType(key, metadata.contentType);

    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);

    const range = req.headers.range;
    if (range && totalSize > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match) {
        let start = match[1] ? Number(match[1]) : 0;
        let end = match[2] ? Number(match[2]) : totalSize - 1;
        if (!match[1] && match[2]) {
          const suffixLength = Number(match[2]);
          start = Math.max(0, totalSize - suffixLength);
          end = totalSize - 1;
        }
        end = Math.min(end, totalSize - 1);

        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < totalSize) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          const gcsStream = file.createReadStream({ start, end });
          res.on('close', () => gcsStream.destroy());
          gcsStream.on('error', () => {
            if (!res.headersSent) res.status(404).end();
            else res.end();
          });
          gcsStream.pipe(res);
          return;
        }
      }
    }

    if (totalSize > 0) {
      res.setHeader('Content-Length', String(totalSize));
    }
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const gcsStream = file.createReadStream();
    res.on('close', () => gcsStream.destroy());
    gcsStream.on('error', () => {
      if (!res.headersSent) res.status(404).end();
      else res.end();
    });
    gcsStream.pipe(res);
  } catch {
    if (!(await fallbackLocal())) {
      res.status(404).json({ error: 'Media object not found' });
    }
  }
});

mediaRouter.get('/s3/*', async (req, res) => {
  const key = req.path.startsWith('/s3/') ? safeDecodePathParam(req.path.slice(4)) : '';
  if (!SAFE_GCS_KEY_REGEX.test(key)) {
    res.status(400).json({ error: 'Invalid S3 media key' });
    return;
  }

  const fallbackLocal = async () => {
    const baseName = path.basename(key);
    const localPath = SAFE_FILE_ID_REGEX.test(baseName) ? resolveLocalMediaPath(baseName) : null;
    if (localPath && isVideoCompatRequested(req, baseName)) {
      const compatPath = await ensureBrowserPlayableVideoCompat({
        cacheKey: `v2:local:${baseName}`,
        downloadToFile: async (destPath) => {
          await fs.promises.copyFile(localPath, destPath);
          return true;
        },
      });
      if (compatPath && (await streamLocalFileWithRanges(req, res, compatPath, 'compat.mp4'))) {
        return true;
      }
    }
    if (localPath && (await streamLocalFileWithRanges(req, res, localPath, baseName))) {
      return true;
    }
    return false;
  };

  if (!isS3Configured()) {
    if (!(await fallbackLocal())) {
      res.status(404).json({ error: 'AWS S3 is not configured' });
    }
    return;
  }

  try {
    if (isVideoCompatRequested(req, key)) {
      const compatPath = await ensureBrowserPlayableVideoCompat({
        cacheKey: `v2:s3:${key}`,
        downloadToFile: async (destPath) => {
          try {
            const obj = await getS3Object(key);
            if (!obj) return false;
            await pipeline(obj.body, fs.createWriteStream(destPath));
            return true;
          } catch {
            return false;
          }
        },
      });
      if (compatPath && (await streamLocalFileWithRanges(req, res, compatPath, 'compat.mp4'))) {
        return;
      }
    }

    if (req.method === 'HEAD') {
      const head = await headS3Object(key);
      if (!head) {
        if (!(await fallbackLocal())) {
          res.status(404).json({ error: 'Media object not found' });
        }
        return;
      }
      const contentType = resolvePlayableContentType(key, head.contentType);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', contentType);
      if (head.contentLength > 0) {
        res.setHeader('Content-Length', String(head.contentLength));
      }
      res.end();
      return;
    }

    const rawRange = req.headers.range?.trim();
    const safeRange = rawRange && /^bytes=\d*-\d*$/i.test(rawRange) ? rawRange : undefined;
    const obj = await getS3Object(key, safeRange);
    if (!obj) {
      if (!(await fallbackLocal())) {
        res.status(404).json({ error: 'Media object not found' });
      }
      return;
    }

    const contentType = resolvePlayableContentType(key, obj.contentType);
    res.status(obj.statusCode);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    if (obj.contentRange) {
      res.setHeader('Content-Range', obj.contentRange);
    }
    if (typeof obj.contentLength === 'number') {
      res.setHeader('Content-Length', String(obj.contentLength));
    }

    res.on('close', () => obj.body.destroy());
    obj.body.on('error', () => {
      if (!res.headersSent) res.status(404).end();
      else res.end();
    });
    obj.body.pipe(res);
  } catch {
    if (!(await fallbackLocal())) {
      res.status(404).json({ error: 'Media object not found' });
    }
  }
});

mediaRouter.use(requireAuth);

const allowedChatTypes = Array.from(CHAT_MEDIA_MIME_TYPES.keys()) as [string, ...string[]];

export const normalizeContentType = (value: unknown) =>
  typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : value;

export const chatUploadSchema = z.object({
  contentType: z.preprocess(normalizeContentType, z.enum(allowedChatTypes)),
  contentLength: z.number().int().positive().max(MAX_CHAT_MEDIA_BYTES),
});

export const chunkInitSchema = z.object({
  folder: z.enum(['avatars', 'chat']).default('chat'),
  contentType: z.preprocess(normalizeContentType, z.enum(allowedChatTypes)),
  totalSize: z.number().int().positive().max(MAX_CHAT_MEDIA_BYTES),
  totalChunks: z.number().int().min(1).max(2000),
});

mediaRouter.post('/chat-upload-url', async (req: AuthenticatedRequest, res) => {
  const parsed = chatUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid media metadata', details: parsed.error.flatten() });
    return;
  }

  try {
    const signed = await createPresignedMediaUpload({
      userId: req.authUser!.id,
      folder: 'chat',
      contentType: parsed.data.contentType,
      contentLength: parsed.data.contentLength,
    });
    if (!signed) {
      res.status(503).json({
        error: 'Cloud object storage is not configured on the server.',
      });
      return;
    }
    res.json(signed);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

mediaRouter.post('/chunks/init', async (req: AuthenticatedRequest, res) => {
  const parsed = chunkInitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Invalid chunked upload request',
      details: parsed.error.flatten(),
    });
    return;
  }

  try {
    const session = await initChunkedUpload({
      userId: req.authUser!.id,
      folder: parsed.data.folder,
      contentType: parsed.data.contentType,
      totalSize: parsed.data.totalSize,
      totalChunks: parsed.data.totalChunks,
    });
    res.status(201).json(session);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to initialize upload' });
  }
});

mediaRouter.put(
  '/chunks/:uploadId/:chunkIndex',
  express.raw({ type: '*/*', limit: '10mb' }),
  async (req: AuthenticatedRequest, res) => {
    const uploadId = String(req.params.uploadId || '');
    const chunkIndex = Number(req.params.chunkIndex);

    if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
      res.status(400).json({ error: 'Empty chunk payload' });
      return;
    }

    try {
      const result = await writeUploadChunk({
        userId: req.authUser!.id,
        uploadId,
        chunkIndex,
        buffer: req.body,
      });
      res.json({ uploadId, chunkIndex, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Chunk upload failed' });
    }
  },
);

mediaRouter.post('/chunks/:uploadId/complete', async (req: AuthenticatedRequest, res) => {
  const uploadId = String(req.params.uploadId || '');
  try {
    const uploaded = await completeChunkedUpload({
      userId: req.authUser!.id,
      uploadId,
    });
    res.status(201).json(uploaded);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to finalize chunked upload',
    });
  }
});

mediaRouter.delete('/chunks/:uploadId', async (req: AuthenticatedRequest, res) => {
  const uploadId = String(req.params.uploadId || '');
  await abortChunkedUpload({ userId: req.authUser!.id, uploadId });
  res.status(204).end();
});

mediaRouter.post(
  '/upload',
  express.raw({ type: '*/*', limit: '26mb' }),
  async (req: AuthenticatedRequest, res) => {
    const rawType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    const folder = req.query.folder === 'avatars' ? 'avatars' : 'chat';

    if (!CHAT_MEDIA_MIME_TYPES.has(rawType)) {
      res.status(400).json({
        error: 'Unsupported file type. Allowed: JPEG, PNG, WebP, GIF, MP4, WebM, MOV, OGG, M4A, AAC, MP3, WAV, PDF.',
      });
      return;
    }

    if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
      res.status(400).json({ error: 'Empty file payload' });
      return;
    }

    try {
      const uploaded = await uploadMediaBuffer({
        userId: req.authUser!.id,
        folder,
        contentType: rawType,
        buffer: req.body,
      });
      res.status(201).json(uploaded);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
    }
  },
);
