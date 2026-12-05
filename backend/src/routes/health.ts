import { Router } from 'express';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { isFirebaseAdminConfigured } from '../services/firebaseAdmin.js';
import { getGcsBucketName, isGoogleCloudStorageConfigured } from '../services/gcs.js';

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

  res.json({
    status: 'ok',
    service: 'findone-api',
    environment: env.NODE_ENV,
    database: dbStatus,
    firebaseAuthConfigured: isFirebaseAdminConfigured(),
    googleCloudStorageConfigured: isGoogleCloudStorageConfigured(),
    storageBucket: getGcsBucketName() || null,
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
