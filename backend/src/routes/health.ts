import { Router } from 'express';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { isFirebaseAdminConfigured } from '../services/firebaseAdmin.js';
import { getGcsBucketName, isGoogleCloudStorageConfigured } from '../services/gcs.js';
import { getS3BucketName, getS3Region, isS3Configured } from '../services/s3.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const pool = getPool();
  let dbStatus: 'connected' | 'not_configured' | 'error' = 'not_configured';
  if (pool) {
    try {
      await pool.query('SELECT 1');
      dbStatus = 'connected';
    } catch {
      dbStatus = 'error';
    }
  }

  const s3Ready = isS3Configured();
  const gcsReady = isGoogleCloudStorageConfigured();

  res.json({
    status: 'ok',
    service: 'findone-api',
    environment: env.NODE_ENV,
    database: dbStatus,
    firebaseAuthConfigured: isFirebaseAdminConfigured(),
    awsS3Configured: s3Ready,
    awsS3Bucket: getS3BucketName() || null,
    awsS3Region: s3Ready ? getS3Region() : null,
    googleCloudStorageConfigured: gcsReady,
    storageBucket: getS3BucketName() || getGcsBucketName() || null,
    mediaStorageBackend: s3Ready ? 's3' : gcsReady ? 'gcs' : 'local',
    geminiConfigured: Boolean(
      (env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, ''),
    ),
    openaiConfigured: Boolean(
      (
        env.OPENAI_API_KEY ||
        process.env.OPENAI_API_KEY ||
        env.CHATGPT_API_KEY ||
        process.env.CHATGPT_API_KEY ||
        ''
      )
        .trim()
        .replace(/^["']|["']$/g, ''),
    ),
    embeddingProvider: env.AI_EMBEDDING_PROVIDER,
    explanationProvider: env.AI_EXPLANATION_PROVIDER,
  });
});
