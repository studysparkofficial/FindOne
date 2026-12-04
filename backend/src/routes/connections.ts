import { Router } from 'express';
import { z } from 'zod';
import {
  createConnectionRequest,
  createNotification,
  getConnectionRequestById,
  getProfileByUserId,
  getUserById,
  listConnectionsForUser,
  updateConnectionRequestStatus,
} from '../db/repository.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { createExplanationProvider } from '../services/ai/providers.js';
import { createPrivateConversation } from '../services/firebaseAdmin.js';
import { computeSharedInterests } from '../services/matching.js';
import { sanitizeText } from '../utils/sanitize.js';

export const connectionsRouter = Router();

connectionsRouter.use(requireAuth);

connectionsRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const all = await listConnectionsForUser(userId);
  res.json({
    incoming: all.filter((c) => c.status === 'pending' && c.recipientId === userId),
    outgoing: all.filter((c) => c.status === 'pending' && c.senderId === userId),
    accepted: all.filter((c) => c.status === 'accepted'),
  });
});

const requestSchema = z.object({
  recipientId: z.string().uuid(),
  introMessage: z.string().max(500).optional().default(''),
});

connectionsRouter.post('/request', async (req: AuthenticatedRequest, res) => {
  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid connection request', details: parsed.error.flatten() });
    return;
  }

  const sender = req.authUser!;
  const recipient = await getUserById(parsed.data.recipientId);
  if (!recipient || !recipient.isActive) {
    res.status(404).json({ error: 'Recipient not found' });
    return;
  }

  const recipientProfile = await getProfileByUserId(recipient.id);
  if (!recipientProfile || !recipientProfile.isDiscoverable || !recipientProfile.consentDiscoverable) {
    res.status(403).json({ error: 'This user is not currently accepting discovery requests' });
    return;
  }

  try {
    const requestRecord = await createConnectionRequest({
      senderId: sender.id,
      recipientId: recipient.id,
      introMessage: sanitizeText(parsed.data.introMessage, 500),
    });

    const senderProfile = await getProfileByUserId(sender.id);
    await createNotification({
      userId: recipient.id,
      type: 'connection_request_received',
      title: 'New connection request',
      body: `${senderProfile?.displayName ?? 'Someone'} would like to connect with you.`,
      metadata: { requestId: requestRecord.id, senderId: sender.id },
    });

    res.status(201).json({ request: requestRecord });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Unable to send connection request',
    });
  }
});

connectionsRouter.post('/:id/accept', async (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const existing = await getConnectionRequestById(String(req.params.id));
  if (!existing) {
    res.status(404).json({ error: 'Connection request not found' });
    return;
  }
  if (existing.recipientId !== userId) {
    res.status(403).json({ error: 'Only the recipient can accept this request' });
    return;
  }
  if (existing.status !== 'pending') {
    res.status(409).json({ error: `Request is already ${existing.status}` });
    return;
  }

  const [senderUser, recipientUser, senderProfile, recipientProfile] = await Promise.all([
    getUserById(existing.senderId),
    getUserById(existing.recipientId),
    getProfileByUserId(existing.senderId),
    getProfileByUserId(existing.recipientId),
  ]);

  if (!senderUser || !recipientUser) {
    res.status(404).json({ error: 'User no longer exists' });
    return;
  }

  const conversationId = await createPrivateConversation({
    participantUids: [senderUser.firebaseUid, recipientUser.firebaseUid],
    participantProfiles: {
      [senderUser.firebaseUid]: {
        displayName: senderProfile?.displayName ?? 'FindOne Member',
        avatarUrl: senderProfile?.avatarUrl ?? null,
        avatarType: senderProfile?.avatarType ?? 'generated',
      },
      [recipientUser.firebaseUid]: {
        displayName: recipientProfile?.displayName ?? 'FindOne Member',
        avatarUrl: recipientProfile?.avatarUrl ?? null,
        avatarType: recipientProfile?.avatarType ?? 'generated',
      },
    },
  });

  const updated = await updateConnectionRequestStatus({
    id: existing.id,
    status: 'accepted',
    conversationId,
  });

  await createNotification({
    userId: existing.senderId,
    type: 'connection_request_accepted',
    title: 'Connection accepted',
    body: `${recipientProfile?.displayName ?? 'Your match'} accepted your connection request!`,
    metadata: { requestId: existing.id, conversationId },
  });

  res.json({ request: updated, conversationId });
});

connectionsRouter.post('/:id/decline', async (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const existing = await getConnectionRequestById(String(req.params.id));
  if (!existing) {
    res.status(404).json({ error: 'Connection request not found' });
    return;
  }
  if (existing.recipientId !== userId) {
    res.status(403).json({ error: 'Only the recipient can decline this request' });
    return;
  }
  if (existing.status !== 'pending') {
    res.status(409).json({ error: `Request is already ${existing.status}` });
    return;
  }
  const updated = await updateConnectionRequestStatus({
    id: existing.id,
    status: 'declined',
  });
  res.json({ request: updated });
});

connectionsRouter.post('/:id/withdraw', async (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const existing = await getConnectionRequestById(String(req.params.id));
  if (!existing) {
    res.status(404).json({ error: 'Connection request not found' });
    return;
  }
  if (existing.senderId !== userId) {
    res.status(403).json({ error: 'Only the sender can withdraw this request' });
    return;
  }
  if (existing.status !== 'pending') {
    res.status(409).json({ error: `Request is already ${existing.status}` });
    return;
  }
  const updated = await updateConnectionRequestStatus({
    id: existing.id,
    status: 'withdrawn',
  });
  res.json({ request: updated });
});

const startersSchema = z.object({
  otherUserId: z.string().uuid(),
});

connectionsRouter.post('/starters', async (req: AuthenticatedRequest, res) => {
  const parsed = startersSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid otherUserId' });
    return;
  }
  const userId = req.authUser!.id;
  const connections = await listConnectionsForUser(userId);
  const isConnected = connections.some(
    (c) => c.status === 'accepted' && c.otherUser.userId === parsed.data.otherUserId,
  );
  if (!isConnected) {
    res.status(403).json({ error: 'Conversation starters are only available for accepted connections' });
    return;
  }

  const [myProfile, otherProfile] = await Promise.all([
    getProfileByUserId(userId),
    getProfileByUserId(parsed.data.otherUserId),
  ]);
  if (!myProfile || !otherProfile) {
    res.status(404).json({ error: 'Profile not found' });
    return;
  }

  const sharedInterests = computeSharedInterests(myProfile.interests, otherProfile.interests);
  const provider = createExplanationProvider();
  const starters = await provider.generateConversationStarters({
    viewer: {
      displayName: myProfile.displayName,
      goalsText: myProfile.goalsText,
      experienceText: myProfile.experienceText,
      interests: myProfile.interests,
      connectionPreferences: myProfile.connectionPreferences,
    },
    candidate: {
      displayName: otherProfile.displayName,
      goalsText: otherProfile.goalsText,
      experienceText: otherProfile.experienceText,
      interests: otherProfile.interests,
      connectionPreferences: otherProfile.connectionPreferences,
    },
    sharedInterests,
  });

  res.json({ starters });
});
