import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';

let s3Client: S3Client | null = null;
let s3CacheSignature = '';
let cachedS3BucketCheck: { bucketName: string; available: boolean; checkedAt: number } | null = null;
const detectedBucketRegions = new Map<string, string>();
const BUCKET_CHECK_TTL_MS = 5 * 60 * 1000;

function stripQuotes(value: string): string {
  return value.trim().replace(/^["']|["']$/g, '');
}

export function extractS3RegionFromUrl(rawUrl: string): string | null {
  const cleaned = stripQuotes(rawUrl);
  if (!cleaned) return null;
  try {
    const host = new URL(cleaned).hostname.toLowerCase();
    // Matches virtual-hosted & path-style S3 endpoints:
    // bucket.s3.ap-southeast-2.amazonaws.com | bucket.s3-ap-southeast-2.amazonaws.com | s3.ap-southeast-2.amazonaws.com
    const match = /(?:^|\.)s3[.-]([a-z]{2}-[a-z]+-\d+)\.amazonaws\.com$/i.exec(host);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function getS3BucketName(): string {
  return stripQuotes(env.AWS_S3_BUCKET || process.env.AWS_S3_BUCKET || '')
    .replace(/^s3:\/\//i, '')
    .replace(/\/$/, '');
}

export function getS3Region(bucketName = getS3BucketName()): string {
  if (bucketName) {
    const probed = detectedBucketRegions.get(bucketName);
    if (probed) return probed;
  }
  const urlRegion = extractS3RegionFromUrl(
    env.AWS_S3_PUBLIC_BASE_URL || process.env.AWS_S3_PUBLIC_BASE_URL || '',
  );
  if (urlRegion) return urlRegion;
  return stripQuotes(env.AWS_REGION || process.env.AWS_REGION || '') || 'us-east-1';
}

function getS3Credentials(): { accessKeyId: string; secretAccessKey: string } | null {
  const accessKeyId = stripQuotes(env.AWS_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || '');
  const secretAccessKey = stripQuotes(
    env.AWS_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || '',
  );
  if (!accessKeyId || !secretAccessKey) {
    return null;
  }
  return { accessKeyId, secretAccessKey };
}

function getS3Endpoint(): string | undefined {
  const raw = stripQuotes(env.AWS_S3_ENDPOINT || process.env.AWS_S3_ENDPOINT || '');
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

export function isS3Configured(): boolean {
  return Boolean(getS3BucketName() && getS3Credentials());
}

export function getS3Client(): S3Client | null {
  const bucketName = getS3BucketName();
  const creds = getS3Credentials();
  if (!bucketName || !creds) {
    return null;
  }
  const region = getS3Region(bucketName);
  const endpoint = getS3Endpoint();
  const sig = `${bucketName}|${region}|${creds.accessKeyId}|${endpoint || ''}`;
  if (!s3Client || s3CacheSignature !== sig) {
    s3Client = new S3Client({
      region,
      credentials: creds,
      followRegionRedirects: true,
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    });
    s3CacheSignature = sig;
    cachedS3BucketCheck = null;
  }
  return s3Client;
}

export function invalidateS3BucketCache(bucketName: string): void {
  cachedS3BucketCheck = { bucketName, available: false, checkedAt: Date.now() };
}

function readRedirectRegionFromError(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const response = (err as { $response?: { headers?: Record<string, string | string[] | undefined> } })
    .$response;
  const rawHeader =
    response?.headers?.['x-amz-bucket-region'] ?? response?.headers?.['X-Amz-Bucket-Region'];
  const value = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  return typeof value === 'string' && /^[a-z]{2}-[a-z]+-\d+$/i.test(value.trim())
    ? value.trim().toLowerCase()
    : null;
}

export async function isS3BucketAvailable(client: S3Client, bucketName: string): Promise<boolean> {
  const now = Date.now();
  if (
    cachedS3BucketCheck &&
    cachedS3BucketCheck.bucketName === bucketName &&
    now - cachedS3BucketCheck.checkedAt < BUCKET_CHECK_TTL_MS
  ) {
    return cachedS3BucketCheck.available;
  }
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucketName }));
    cachedS3BucketCheck = { bucketName, available: true, checkedAt: now };
    return true;
  } catch (err) {
    const redirectRegion = readRedirectRegionFromError(err);
    if (redirectRegion && redirectRegion !== getS3Region(bucketName)) {
      detectedBucketRegions.set(bucketName, redirectRegion);
      s3Client = null;
      const redirectedClient = getS3Client();
      if (redirectedClient) {
        try {
          await redirectedClient.send(new HeadBucketCommand({ Bucket: bucketName }));
          cachedS3BucketCheck = { bucketName, available: true, checkedAt: now };
          return true;
        } catch (retryErr) {
          const retryStatus = (retryErr as { $metadata?: { httpStatusCode?: number } })?.$metadata
            ?.httpStatusCode;
          const retryName = retryErr instanceof Error ? retryErr.name : '';
          if (
            retryStatus === 403 &&
            retryName !== 'InvalidAccessKeyId' &&
            retryName !== 'SignatureDoesNotMatch' &&
            retryName !== 'ExpiredToken'
          ) {
            cachedS3BucketCheck = { bucketName, available: true, checkedAt: now };
            return true;
          }
        }
      }
    }

    const metaStatus = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    const errName = err instanceof Error ? err.name : '';
    // Scoped IAM policies often grant s3:PutObject / s3:GetObject on bucket/* without s3:ListBucket (HeadBucket -> 403).
    if (
      metaStatus === 403 &&
      errName !== 'InvalidAccessKeyId' &&
      errName !== 'SignatureDoesNotMatch' &&
      errName !== 'ExpiredToken'
    ) {
      cachedS3BucketCheck = { bucketName, available: true, checkedAt: now };
      return true;
    }
    cachedS3BucketCheck = { bucketName, available: false, checkedAt: now };
    return false;
  }
}

export function buildS3PublicUrl(key: string): string {
  const rawBase = stripQuotes(env.AWS_S3_PUBLIC_BASE_URL || process.env.AWS_S3_PUBLIC_BASE_URL || '');
  if (rawBase) {
    try {
      const parsed = new URL(rawBase);
      // Use external CDN base only when it is not a direct S3 amazonaws.com endpoint
      // (private buckets return 403 on direct S3 URLs and bypass ?compat=1 video normalization).
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        !/\.amazonaws\.com$/i.test(parsed.hostname)
      ) {
        return `${parsed.toString().replace(/\/$/, '')}/${key}`;
      }
    } catch {
      // Ignore malformed public base URL and fall back to same-origin proxy route
    }
  }
  return `/api/media/s3/${key}`;
}

export async function createPresignedS3Upload(params: {
  key: string;
  contentType: string;
}): Promise<{ uploadUrl: string; publicUrl: string; key: string } | null> {
  const client = getS3Client();
  const bucketName = getS3BucketName();
  if (!client || !bucketName) return null;

  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: params.key,
    ContentType: params.contentType,
    CacheControl: 'public, max-age=31536000',
  });
  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 120 });
  return {
    uploadUrl,
    publicUrl: buildS3PublicUrl(params.key),
    key: params.key,
  };
}

export async function uploadBufferToS3(params: {
  key: string;
  contentType: string;
  buffer: Buffer;
}): Promise<{ publicUrl: string; key: string } | null> {
  const bucketName = getS3BucketName();
  const initialClient = getS3Client();
  if (!initialClient || !bucketName || !(await isS3BucketAvailable(initialClient, bucketName))) {
    return null;
  }
  const client = getS3Client() ?? initialClient;

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: params.key,
        Body: params.buffer,
        ContentType: params.contentType,
        ContentLength: params.buffer.byteLength,
        CacheControl: 'public, max-age=31536000',
      }),
    );
    return {
      publicUrl: buildS3PublicUrl(params.key),
      key: params.key,
    };
  } catch (err) {
    invalidateS3BucketCache(bucketName);
    console.warn(
      '[FindOne S3 Warning] Buffer upload failed, trying fallback store:',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

export async function uploadFileToS3(params: {
  key: string;
  contentType: string;
  filePath: string;
  size: number;
}): Promise<{ publicUrl: string; key: string } | null> {
  const bucketName = getS3BucketName();
  const initialClient = getS3Client();
  if (!initialClient || !bucketName || !(await isS3BucketAvailable(initialClient, bucketName))) {
    return null;
  }
  const client = getS3Client() ?? initialClient;

  try {
    if (params.size > 5 * 1024 * 1024) {
      const uploader = new Upload({
        client,
        params: {
          Bucket: bucketName,
          Key: params.key,
          Body: createReadStream(params.filePath),
          ContentType: params.contentType,
          CacheControl: 'public, max-age=31536000',
        },
        partSize: 5 * 1024 * 1024,
        queueSize: 3,
      });
      await uploader.done();
    } else {
      await client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: params.key,
          Body: createReadStream(params.filePath),
          ContentType: params.contentType,
          ContentLength: params.size,
          CacheControl: 'public, max-age=31536000',
        }),
      );
    }
    return {
      publicUrl: buildS3PublicUrl(params.key),
      key: params.key,
    };
  } catch (err) {
    invalidateS3BucketCache(bucketName);
    console.warn(
      '[FindOne S3 Warning] Streaming upload failed, trying fallback store:',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

export async function headS3Object(key: string): Promise<{
  contentLength: number;
  contentType?: string;
} | null> {
  const client = getS3Client();
  const bucketName = getS3BucketName();
  if (!client || !bucketName) return null;

  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }));
    return {
      contentLength: Number(head.ContentLength || 0),
      contentType: head.ContentType,
    };
  } catch {
    return null;
  }
}

export async function getS3Object(
  key: string,
  rangeHeader?: string,
): Promise<{
  body: Readable;
  contentLength?: number;
  contentRange?: string;
  contentType?: string;
  statusCode: 200 | 206;
} | null> {
  const client = getS3Client();
  const bucketName = getS3BucketName();
  if (!client || !bucketName) return null;

  let res;
  try {
    res = await client.send(
      new GetObjectCommand({
        Bucket: bucketName,
        Key: key,
        ...(rangeHeader ? { Range: rangeHeader } : {}),
      }),
    );
  } catch (err) {
    const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    const name = err instanceof Error ? err.name : '';
    if (rangeHeader && (status === 416 || name === 'InvalidRange')) {
      res = await client.send(
        new GetObjectCommand({
          Bucket: bucketName,
          Key: key,
        }),
      );
    } else {
      throw err;
    }
  }

  if (!res.Body) return null;
  const bodyStream =
    res.Body instanceof Readable
      ? res.Body
      : Readable.fromWeb(res.Body.transformToWebStream() as unknown as import('node:stream/web').ReadableStream);

  return {
    body: bodyStream,
    contentLength: typeof res.ContentLength === 'number' ? res.ContentLength : undefined,
    contentRange: res.ContentRange,
    contentType: res.ContentType,
    statusCode: rangeHeader && res.ContentRange ? 206 : 200,
  };
}
