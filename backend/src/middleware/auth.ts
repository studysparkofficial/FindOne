import type { NextFunction, Request, Response } from 'express';
import { ensureUserByFirebaseUid } from '../db/repository.js';
import { isFirebaseAdminConfigured, verifyFirebaseIdToken } from '../services/firebaseAdmin.js';
import type { UserRecord } from '../types/domain.js';

export interface AuthenticatedRequest extends Request {
  authUser?: UserRecord;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (!isFirebaseAdminConfigured()) {
    res.status(503).json({
      error: 'Authentication service is not configured on the server. Set FIREBASE_* environment variables.',
    });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = await verifyFirebaseIdToken(token);
    const user = await ensureUserByFirebaseUid({
      firebaseUid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.emailVerified,
    });
    if (!user.isActive) {
      res.status(423).json({ error: 'Account is deactivated', code: 'ACCOUNT_DEACTIVATED' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.warn('[FindOne Auth Warning]', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ') || !isFirebaseAdminConfigured()) {
    next();
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = await verifyFirebaseIdToken(token);
    const user = await ensureUserByFirebaseUid({
      firebaseUid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.emailVerified,
    });
    if (user.isActive) {
      req.authUser = user;
    }
  } catch {
    // Ignore invalid optional token and proceed as anonymous
  }
  next();
}
