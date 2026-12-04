import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { connectionsRouter } from './routes/connections.js';
import { healthRouter } from './routes/health.js';
import { matchRouter } from './routes/match.js';
import { mediaRouter } from './routes/media.js';
import { profileRouter } from './routes/profile.js';
import { safetyRouter } from './routes/safety.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again shortly.' },
  });

  app.use('/api', apiLimiter);

  app.use('/api/health', healthRouter);
  app.use('/api/match', matchRouter);
  app.use('/api/profile', profileRouter);
  app.use('/api/connections', connectionsRouter);
  app.use('/api/safety', safetyRouter);
  app.use('/api/media', mediaRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[FindOne API Error]', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
