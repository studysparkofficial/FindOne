import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import {
  CHAT_MEDIA_MIME_TYPES,
  cleanupStaleMediaCaches,
  completeChunkedUpload,
  initChunkedUpload,
  normalizeVideoFileToMp4,
  resolveLocalMediaPath,
  uploadMediaBuffer,
  validateMediaUpload,
  writeUploadChunk,
} from '../services/gcs.js';
import { buildS3PublicUrl, extractS3RegionFromUrl, isS3Configured } from '../services/s3.js';
import { safeMediaUrlSchema, sendMessageSchema } from './connections.js';
import { chatUploadSchema, chunkInitSchema } from './media.js';

const execFileAsync = promisify(execFile);

describe('Media upload, chunking, serving, and delivery pipeline', () => {
  let appServer: http.Server;
  let appBaseUrl = '';
  const createdKeys: string[] = [];

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      appServer = app.listen(0, '127.0.0.1', () => {
        const addr = appServer.address() as AddressInfo;
        appBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    for (const key of createdKeys) {
      const p = resolveLocalMediaPath(key);
      if (p) {
        await fs.unlink(p).catch(() => undefined);
      }
    }
    await cleanupStaleMediaCaches(Date.now() + 3 * 60 * 60 * 1000);
    if (appServer) {
      await new Promise<void>((resolve) => appServer.close(() => resolve()));
    }
  });

  it('accepts mobile photo, video, and voice note MIME types and rejects unsafe types', () => {
    expect(CHAT_MEDIA_MIME_TYPES.get('image/jpg')).toBe('jpg');
    expect(CHAT_MEDIA_MIME_TYPES.get('image/avif')).toBe('avif');
    expect(CHAT_MEDIA_MIME_TYPES.get('video/3gpp')).toBe('mp4');
    expect(CHAT_MEDIA_MIME_TYPES.get('audio/aac')).toBe('aac');
    expect(CHAT_MEDIA_MIME_TYPES.get('audio/x-m4a')).toBe('m4a');
    expect(CHAT_MEDIA_MIME_TYPES.get('audio/opus')).toBe('ogg');

    expect(
      validateMediaUpload({ folder: 'chat', contentType: 'audio/aac', contentLength: 2048 }).ext,
    ).toBe('aac');
    expect(() =>
      validateMediaUpload({ folder: 'chat', contentType: 'image/svg+xml', contentLength: 512 }),
    ).toThrow(/Unsupported file type/i);
  });

  it('normalizes codec parameters in upload & chunk init schemas and rejects invalid media URLs', () => {
    const chunkParsed = chunkInitSchema.safeParse({
      folder: 'chat',
      contentType: 'audio/webm;codecs=opus',
      totalSize: 4096,
      totalChunks: 1,
    });
    expect(chunkParsed.success).toBe(true);
    if (chunkParsed.success) {
      expect(chunkParsed.data.contentType).toBe('audio/webm');
    }

    const chatParsed = chatUploadSchema.safeParse({
      contentType: 'AUDIO/MP4; codecs="mp4a.40.2"',
      contentLength: 2048,
    });
    expect(chatParsed.success).toBe(true);
    if (chatParsed.success) {
      expect(chatParsed.data.contentType).toBe('audio/mp4');
    }

    expect(safeMediaUrlSchema.safeParse('/api/media/files/test.mp4').success).toBe(true);
    expect(safeMediaUrlSchema.safeParse('/api/media/gcs/chat/u1/test.m4a').success).toBe(true);
    expect(safeMediaUrlSchema.safeParse('/api/media/s3/chat/u1/test.mp4').success).toBe(true);
    expect(safeMediaUrlSchema.safeParse('https://cdn.example.com/photo.jpg').success).toBe(true);
    expect(safeMediaUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(safeMediaUrlSchema.safeParse('data:text/html,<script>').success).toBe(false);
    expect(safeMediaUrlSchema.safeParse('http://insecure.example.com/a.jpg').success).toBe(false);

    expect(
      sendMessageSchema.safeParse({
        mediaUrl: '/api/media/files/voice.webm',
        mediaType: 'audio',
        mediaDurationSec: 5,
      }).success,
    ).toBe(true);
    expect(
      sendMessageSchema.safeParse({
        mediaUrl: 'javascript:alert(1)',
        mediaType: 'image',
      }).success,
    ).toBe(false);
  });

  it('stores media buffer, serves it inline with HTTP 206 byte ranges, and blocks invalid IDs', async () => {
    const samplePayload = Buffer.from('FINDONE_VOICE_NOTE_BYTES_0123456789');
    const stored = await uploadMediaBuffer({
      userId: 'test-media-user-1',
      folder: 'chat',
      contentType: 'audio/mp4',
      buffer: samplePayload,
    });
    createdKeys.push(stored.key);

    expect(stored.publicUrl.startsWith('/api/media/')).toBe(true);

    if (stored.storage === 'local') {
      const fullRes = await fetch(`${appBaseUrl}${stored.publicUrl}`);
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
      expect(fullRes.headers.get('content-type')).toContain('audio/mp4');
      expect(Buffer.from(await fullRes.arrayBuffer()).toString()).toBe(samplePayload.toString());

      const rangeRes = await fetch(`${appBaseUrl}${stored.publicUrl}`, {
        headers: { Range: 'bytes=0-6' },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('content-range')).toBe(`bytes 0-6/${samplePayload.length}`);
      expect(Buffer.from(await rangeRes.arrayBuffer()).toString()).toBe('FINDONE');

      const gcsFallbackRes = await fetch(`${appBaseUrl}/api/media/gcs/chat/test-media-user-1/${stored.key}`);
      expect(gcsFallbackRes.status).toBe(200);
      expect(Buffer.from(await gcsFallbackRes.arrayBuffer()).toString()).toBe(samplePayload.toString());

      const s3FallbackRes = await fetch(`${appBaseUrl}/api/media/s3/chat/test-media-user-1/${stored.key}`);
      expect(s3FallbackRes.status).toBe(200);
      expect(Buffer.from(await s3FallbackRes.arrayBuffer()).toString()).toBe(samplePayload.toString());
    }

    const badIdRes = await fetch(`${appBaseUrl}/api/media/files/not-a-valid-uuid.mp4`);
    expect(badIdRes.status).toBe(400);

    const badGcsRes = await fetch(`${appBaseUrl}/api/media/gcs/..%2Fsecret.txt`);
    expect(badGcsRes.status).toBe(400);

    const badS3Res = await fetch(`${appBaseUrl}/api/media/s3/..%2Fsecret.txt`);
    expect(badS3Res.status).toBe(400);

    const malformedS3Res = await fetch(`${appBaseUrl}/api/media/s3/%ZZ`);
    expect(malformedS3Res.status).toBe(400);

    const missingS3Res = await fetch(
      `${appBaseUrl}/api/media/s3/chat/u1/00000000-0000-0000-0000-000000000000.mp4`,
    );
    expect(missingS3Res.status).toBe(404);
  });

  it('extracts S3 region from public base URLs, builds proxy S3 URLs, and exposes readiness cleanly', async () => {
    expect(
      extractS3RegionFromUrl('https://jnu-campus-connect-media.s3.ap-southeast-2.amazonaws.com'),
    ).toBe('ap-southeast-2');
    expect(buildS3PublicUrl('chat/u1/a.mp4')).toBe('/api/media/s3/chat/u1/a.mp4');
    expect(typeof isS3Configured()).toBe('boolean');

    const healthRes = await fetch(`${appBaseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const body = (await healthRes.json()) as Record<string, unknown>;
    expect(typeof body.awsS3Configured).toBe('boolean');
    expect(['s3', 'gcs', 'local']).toContain(body.mediaStorageBackend);
    expect(body).not.toHaveProperty('AWS_ACCESS_KEY_ID');
    expect(body).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
  });

  it('completes chunked upload pipeline cleanly at service layer', async () => {
    const chunkA = Buffer.from('CHUNK_PART_ONE_');
    const chunkB = Buffer.from('CHUNK_PART_TWO');
    const totalSize = chunkA.length + chunkB.length;

    const session = await initChunkedUpload({
      userId: 'test-chunk-user',
      folder: 'chat',
      contentType: 'audio/webm',
      totalSize,
      totalChunks: 2,
    });

    await writeUploadChunk({
      userId: 'test-chunk-user',
      uploadId: session.uploadId,
      chunkIndex: 0,
      buffer: chunkA,
    });
    await writeUploadChunk({
      userId: 'test-chunk-user',
      uploadId: session.uploadId,
      chunkIndex: 1,
      buffer: chunkB,
    });

    const completed = await completeChunkedUpload({
      userId: 'test-chunk-user',
      uploadId: session.uploadId,
    });
    createdKeys.push(completed.key);

    expect(completed.size).toBe(totalSize);
    expect(completed.publicUrl.startsWith('/api/media/')).toBe(true);
  });

  it('requires authentication on upload and message delivery endpoints', async () => {
    const [uploadRes, chunkInitRes, msgRes] = await Promise.all([
      fetch(`${appBaseUrl}/api/media/upload`, {
        method: 'POST',
        headers: { 'content-type': 'image/jpeg' },
        body: Buffer.from([0xff, 0xd8, 0xff]),
      }),
      fetch(`${appBaseUrl}/api/media/chunks/init`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          folder: 'chat',
          contentType: 'audio/webm;codecs=opus',
          totalSize: 1024,
          totalChunks: 1,
        }),
      }),
      fetch(`${appBaseUrl}/api/connections/conversations/conv-123/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Hello' }),
      }),
    ]);

    expect(uploadRes.status).toBe(401);
    expect(chunkInitRes.status).toBe(401);
    expect(msgRes.status).toBe(401);
  });

  it('normalizes HEVC mobile MP4 videos to H.264 faststart MP4 and serves ?compat=1 with 206 ranges', async () => {
    const tmpHevc = path.join(os.tmpdir(), `test-hevc-${Date.now()}.mp4`);
    const tmpH264 = path.join(os.tmpdir(), `test-h264-${Date.now()}.mp4`);
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:d=0.4',
        '-c:v',
        'libx265',
        '-pix_fmt',
        'yuv420p',
        tmpHevc,
      ]);

      const converted = await normalizeVideoFileToMp4(tmpHevc, 'video/mp4', tmpH264);
      expect(converted).toBe(true);

      const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,pix_fmt',
        '-of',
        'json',
        tmpH264,
      ]);
      const parsed = JSON.parse(stdout) as { streams?: Array<{ codec_name?: string; pix_fmt?: string }> };
      expect(parsed.streams?.[0]?.codec_name).toBe('h264');
      expect(parsed.streams?.[0]?.pix_fmt).toBe('yuv420p');

      const hevcBytes = await fs.readFile(tmpHevc);
      const stored = await uploadMediaBuffer({
        userId: 'test-video-user',
        folder: 'chat',
        contentType: 'video/mp4',
        buffer: hevcBytes,
      });
      createdKeys.push(stored.key);

      if (stored.storage === 'local') {
        const compatRes = await fetch(`${appBaseUrl}${stored.publicUrl}?compat=1`, {
          headers: { Range: 'bytes=0-15' },
        });
        expect(compatRes.status).toBe(206);
        expect(compatRes.headers.get('content-type')).toContain('video/mp4');
      }
    } finally {
      await fs.unlink(tmpHevc).catch(() => undefined);
      await fs.unlink(tmpH264).catch(() => undefined);
    }
  });

  it('downscales oversized 4K (4096x2160) H.264 MP4 videos to <=1280px Main@L4.1 yuv420p for browser playback', async () => {
    const tmp4k = path.join(os.tmpdir(), `test-4k-${Date.now()}.mp4`);
    const tmpOut = path.join(os.tmpdir(), `test-4k-compat-${Date.now()}.mp4`);
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=4096x2160:d=0.16',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        tmp4k,
      ]);

      const converted = await normalizeVideoFileToMp4(tmp4k, 'video/mp4', tmpOut);
      expect(converted).toBe(true);

      const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,pix_fmt,profile,width,height,level',
        '-of',
        'json',
        tmpOut,
      ]);
      const parsed = JSON.parse(stdout) as {
        streams?: Array<{
          codec_name?: string;
          pix_fmt?: string;
          profile?: string;
          width?: number;
          height?: number;
          level?: number;
        }>;
      };
      const stream = parsed.streams?.[0];
      expect(stream?.codec_name).toBe('h264');
      expect(stream?.pix_fmt).toBe('yuv420p');
      expect(stream?.profile).toBe('Main');
      expect(stream?.width).toBeLessThanOrEqual(1280);
      expect(stream?.height).toBeLessThanOrEqual(1280);
      expect(stream?.level).toBeLessThanOrEqual(41);
    } finally {
      await fs.unlink(tmp4k).catch(() => undefined);
      await fs.unlink(tmpOut).catch(() => undefined);
    }
  });

  it('prunes expired temporary chunk sessions and video compat cache files', async () => {
    const compatDir = path.join(os.tmpdir(), 'findone-video-compat');
    await fs.mkdir(compatDir, { recursive: true });
    const dummyCompat = path.join(compatDir, `test-stale-${Date.now()}.mp4`);
    await fs.writeFile(dummyCompat, Buffer.from('stale'));
    const result = await cleanupStaleMediaCaches(Date.now() + 3 * 60 * 60 * 1000);
    expect(result.removedCompatFiles).toBeGreaterThanOrEqual(1);
  });
});
