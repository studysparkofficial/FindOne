import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
// import { billingRouter } from './routes/billing.js';
import { connectionsRouter } from './routes/connections.js';
import { healthRouter } from './routes/health.js';
import { locationRouter } from './routes/location.js';
import { matchRouter } from './routes/match.js';
import { mediaRouter } from './routes/media.js';
import { profileRouter } from './routes/profile.js';
import { safetyRouter } from './routes/safety.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDistDir = path.resolve(__dirname, '../../frontend/dist');

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      xFrameOptions: false,
    }),
  );

  const allowedOrigins = env.FRONTEND_ORIGIN
    ? env.FRONTEND_ORIGIN.split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : [];
  const onlyLocalhostOrigins =
    allowedOrigins.length > 0 &&
    allowedOrigins.every((o) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o));

  app.use(
    cors({
      origin: allowedOrigins.length > 0 && !onlyLocalhostOrigins ? allowedOrigins : true,
      credentials: true,
    }),
  );
  // app.use('/api/billing/webhook', express.raw({ type: 'application/json', limit: '256kb' }));
  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) =>
      ((req.method === 'GET' || req.method === 'HEAD') &&
        (req.path.startsWith('/media/files/') ||
          req.path.startsWith('/media/gcs/') ||
          req.path.startsWith('/media/s3/') ||
          req.path.startsWith('/media/persona/'))) ||
      req.path.startsWith('/media/chunks'),
    message: { error: 'Too many requests, please try again shortly.' },
  });

  const chunkLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: 3000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many upload chunk requests, please slow down.' },
  });

  app.use('/api', apiLimiter);
  app.use('/api/media/chunks', chunkLimiter);

  app.use('/api/health', healthRouter);
  app.use('/api/match', matchRouter);
  app.use('/api/profile', profileRouter);
  app.use('/api/connections', connectionsRouter);
  app.use('/api/safety', safetyRouter);
  app.use('/api/media', mediaRouter);
  app.use('/api/location', locationRouter);
  // app.use('/api/billing', billingRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  if (fs.existsSync(frontendDistDir)) {
    app.use(
      express.static(frontendDistDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(frontendDistDir, 'index.html'));
    });
  } else {
    app.use((_req, res) => {
      res.status(404).json({ error: 'Not found' });
    });
  }

  app.use(
    (
      err: Error & { status?: number; statusCode?: number },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const rawStatus = typeof err.status === 'number' ? err.status : err.statusCode;
      const status = rawStatus && rawStatus >= 400 && rawStatus < 500 ? rawStatus : 500;
      if (status >= 500) {
        console.error('[FindOne API Error]', err.message);
      }
      res.status(status).json({
        error: status === 400 ? 'Invalid request' : status < 500 ? err.message : 'Internal server error',
      });
    },
  );

  return app;
}
