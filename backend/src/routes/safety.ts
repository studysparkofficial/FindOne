import { Router } from 'express';
import { z } from 'zod';
import {
  blockUser,
  createReport,
  getUserById,
  listBlockedUsers,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  unblockUser,
} from '../db/repository.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { syncConversationBlockState } from '../services/firebaseAdmin.js';
import { sanitizeText } from '../utils/sanitize.js';

export const safetyRouter = Router();

safetyRouter.use(requireAuth);

const blockSchema = z.object({
  targetUserId: z.string().uuid(),
});

const uuidParamSchema = z.string().uuid();

safetyRouter.get('/blocked', async (req: AuthenticatedRequest, res) => {
  const blockedUsers = await listBlockedUsers(req.authUser!.id);
  res.json({ blockedUsers });
});

safetyRouter.post('/block', async (req: AuthenticatedRequest, res) => {
  const parsed = blockSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid targetUserId' });
    return;
  }
  await blockUser(req.authUser!.id, parsed.data.targetUserId);
  const targetUser = await getUserById(parsed.data.targetUserId).catch(() => null);
  if (targetUser) {
    await syncConversationBlockState({
      participantUids: [req.authUser!.firebaseUid, targetUser.firebaseUid],
      blockerUid: req.authUser!.firebaseUid,
      blocked: true,
    }).catch(() => undefined);
  }
  res.json({ blocked: true });
});

safetyRouter.delete('/block/:userId', async (req: AuthenticatedRequest, res) => {
  const parsedId = uuidParamSchema.safeParse(String(req.params.userId || ''));
  if (!parsedId.success) {
    res.status(400).json({ error: 'Invalid userId' });
    return;
  }
  await unblockUser(req.authUser!.id, parsedId.data);
  const targetUser = await getUserById(parsedId.data).catch(() => null);
  if (targetUser) {
    await syncConversationBlockState({
      participantUids: [req.authUser!.firebaseUid, targetUser.firebaseUid],
      blockerUid: req.authUser!.firebaseUid,
      blocked: false,
    }).catch(() => undefined);
  }
  res.json({ unblocked: true });
});

const reportSchema = z.object({
  targetUserId: z.string().uuid(),
  reason: z.enum(['spam', 'harassment', 'inappropriate_content', 'impersonation', 'other']),
  details: z.string().max(1000).optional().default(''),
});

safetyRouter.post('/report', async (req: AuthenticatedRequest, res) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid report payload', details: parsed.error.flatten() });
    return;
  }
  await createReport({
    reporterId: req.authUser!.id,
    reportedUserId: parsed.data.targetUserId,
    reason: parsed.data.reason,
    details: sanitizeText(parsed.data.details, 1000),
  });
  res.status(201).json({ reported: true });
});

safetyRouter.get('/notifications', async (req: AuthenticatedRequest, res) => {
  const notifications = await listNotifications(req.authUser!.id);
  res.json({ notifications });
});

safetyRouter.post('/notifications/read-all', async (req: AuthenticatedRequest, res) => {
  await markAllNotificationsRead(req.authUser!.id);
  res.json({ ok: true });
});

safetyRouter.post('/notifications/:id/read', async (req: AuthenticatedRequest, res) => {
  await markNotificationRead(req.authUser!.id, String(req.params.id));
  res.json({ ok: true });
});
