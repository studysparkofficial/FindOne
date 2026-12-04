import crypto from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';

const ALLOWED_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

let s3Client: S3Client | null = null;

function getS3Client(): S3Client | null {
  if (!env.AWS_S3_BUCKET || !env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) {
    return null;
  }
  if (!s3Client) {
    s3Client = new S3Client({
      region: env.AWS_REGION,
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

export async function createPresignedImageUpload(params: {
  userId: string;
  folder: 'avatars' | 'chat';
  contentType: string;
  contentLength: number;
}): Promise<{ uploadUrl: string; publicUrl: string; key: string } | null> {
  const ext = ALLOWED_MIME_TYPES.get(params.contentType);
  if (!ext) {
    throw new Error('Unsupported image type. Allowed: JPEG, PNG, WebP.');
  }
  if (params.contentLength <= 0 || params.contentLength > MAX_UPLOAD_BYTES) {
    throw new Error('Image size must be between 1 byte and 5 MB.');
  }

  const client = getS3Client();
  if (!client) {
    return null;
  }

  const key = `${params.folder}/${params.userId}/${crypto.randomUUID()}.${ext}`;
  const command = new PutObjectCommand({
    Bucket: env.AWS_S3_BUCKET,
    Key: key,
    ContentType: params.contentType,
    ContentLength: params.contentLength,
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 120 });
  const baseUrl =
    env.AWS_S3_PUBLIC_BASE_URL ||
    `https://${env.AWS_S3_BUCKET}.s3.${env.AWS_REGION}.amazonaws.com`;

  return {
    uploadUrl,
    publicUrl: `${baseUrl.replace(/\/$/, '')}/${key}`,
    key,
  };
}
