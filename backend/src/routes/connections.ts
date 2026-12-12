import { Router } from 'express';
import { z } from 'zod';
import {
  createConnectionRequest,
  createNotification,
  deleteConversationGoal,
  getBlockDirectionForPair,
  getConnectionRequestById,
  getConversationGoal,
  getProfileByUserId,
  getUserById,
  listConnectionsForUser,
  updateConnectionRequestStatus,
  upsertConversationGoal,
} from '../db/repository.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  attachAiPersonaToConversation,
  isAiPersonaUid,
  scheduleAiChatReply,
  scheduleInitialProactiveOpener,
} from '../services/ai/personaChat.js';
import { createExplanationProvider, LocalExplanationProvider } from '../services/ai/providers.js';
import {
  createPrivateConversation,
  postHumanMessageToConversation,
  saveSharedGoalOnConversation,
  toggleMessageReactionOnConversation,
} from '../services/firebaseAdmin.js';
import { computeSharedInterests } from '../services/matching.js';
import { sanitizeText } from '../utils/sanitize.js';

export const connectionsRouter = Router();

connectionsRouter.use(requireAuth);

const localExplainer = new LocalExplanationProvider();

connectionsRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const [all, myProfile] = await Promise.all([
    listConnectionsForUser(userId),
    getProfileByUserId(userId).catch(() => null),
  ]);

  const enriched = await Promise.all(
    all.map(async (conn) => {
      const sharedInterests = myProfile
        ? computeSharedInterests(myProfile.interests, conn.otherUser.interests)
        : [];
      const matchReason = myProfile
        ? await localExplainer.explainMatch({
            viewer: {
              displayName: myProfile.displayName,
              goalsText: myProfile.goalsText,
              experienceText: myProfile.experienceText,
              interests: myProfile.interests,
              connectionPreferences: myProfile.connectionPreferences,
              profilePrompts: myProfile.profilePrompts,
            },
            candidate: {
              displayName: conn.otherUser.displayName,
              goalsText: conn.otherUser.goalsText,
              experienceText: conn.otherUser.experienceText,
              interests: conn.otherUser.interests,
              connectionPreferences: conn.otherUser.connectionPreferences,
              profilePrompts: conn.otherUser.profilePrompts,
            },
            sharedInterests,
          })
        : '';

      const sharedGoal =
        conn.status === 'accepted' && conn.conversationId
          ? await getConversationGoal(conn.conversationId).catch(() => null)
          : null;

      return {
        ...conn,
        sharedInterests,
        matchReason,
        sharedGoal,
      };
    }),
  );

  res.json({
    incoming: enriched.filter((c) => c.status === 'pending' && c.recipientId === userId),
    outgoing: enriched.filter((c) => c.status === 'pending' && c.senderId === userId),
    accepted: enriched.filter((c) => c.status === 'accepted'),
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
    res.status(409).json({ error: 'This user is not currently accepting discovery requests' });
    return;
  }

  try {
    const cleanIntro = sanitizeText(parsed.data.introMessage, 500);
    const requestRecord = await createConnectionRequest({
      senderId: sender.id,
      recipientId: recipient.id,
      introMessage: cleanIntro,
    });

    const senderProfile = await getProfileByUserId(sender.id);

    if (isAiPersonaUid(recipient.firebaseUid)) {
      const conversationId = await createPrivateConversation({
        participantUids: [sender.firebaseUid, recipient.firebaseUid],
        participantProfiles: {
          [sender.firebaseUid]: {
            displayName: senderProfile?.displayName ?? 'FindOne Member',
            avatarUrl: senderProfile?.avatarUrl ?? null,
            avatarType: senderProfile?.avatarType ?? 'generated',
          },
          [recipient.firebaseUid]: {
            displayName: recipientProfile.displayName,
            avatarUrl: null,
            avatarType: 'generated',
          },
        },
      });

      await attachAiPersonaToConversation({
        conversationId,
        aiUserId: recipient.id,
        aiFirebaseUid: recipient.firebaseUid,
      });

      const updated = await updateConnectionRequestStatus({
        id: requestRecord.id,
        status: 'accepted',
        conversationId,
      });

      if (cleanIntro) {
        await postHumanMessageToConversation({
          conversationId,
          senderUid: sender.firebaseUid,
          recipientUid: recipient.firebaseUid,
          text: cleanIntro,
        });
        await scheduleAiChatReply({
          conversationId,
          aiUid: recipient.firebaseUid,
          humanUid: sender.firebaseUid,
          humanDisplayName: senderProfile?.displayName ?? 'Friend',
        });
      } else {
        await scheduleInitialProactiveOpener({
          conversationId,
          aiUid: recipient.firebaseUid,
          humanUid: sender.firebaseUid,
          humanDisplayName: senderProfile?.displayName ?? 'Friend',
        });
      }

      res.status(201).json({
        request: updated,
        conversationId,
        autoAccepted: true,
      });
      return;
    }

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
    res.status(409).json({ error: 'Only the recipient can accept this request' });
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
    res.status(409).json({ error: 'Only the recipient can decline this request' });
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
    res.status(409).json({ error: 'Only the sender can withdraw this request' });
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
    res.status(409).json({ error: 'Conversation starters are only available for accepted connections' });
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

connectionsRouter.post('/conversations/:conversationId/activity', async (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const conversationId = String(req.params.conversationId || '');
  if (!conversationId) {
    res.status(400).json({ error: 'Missing conversationId' });
    return;
  }

  const [connections, myProfile] = await Promise.all([
    listConnectionsForUser(userId),
    getProfileByUserId(userId),
  ]);

  const matchConn = connections.find(
    (c) => c.status === 'accepted' && c.conversationId === conversationId,
  );
  if (!matchConn) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  const blockDir = await getBlockDirectionForPair(userId, matchConn.otherUser.userId);
  if (!blockDir.blockedByMe && !blockDir.blockedByOther && isAiPersonaUid(matchConn.otherUser.firebaseUid)) {
    await attachAiPersonaToConversation({
      conversationId,
      aiUserId: matchConn.otherUser.userId,
      aiFirebaseUid: matchConn.otherUser.firebaseUid,
    });
    await scheduleAiChatReply({
      conversationId,
      aiUid: matchConn.otherUser.firebaseUid,
      humanUid: req.authUser!.firebaseUid,
      humanDisplayName: myProfile?.displayName ?? 'Friend',
    });
  }

  res.json({ ok: true, blockedByOther: blockDir.blockedByOther });
});

async function resolveAcceptedConversation(userId: string, conversationId: string) {
  const connections = await listConnectionsForUser(userId);
  return (
    connections.find((c) => c.status === 'accepted' && c.conversationId === conversationId) ?? null
  );
}

export const safeMediaUrlSchema = z
  .string()
  .max(2048)
  .refine(
    (val) => /^\/api\/media\/(files|gcs|s3|persona)\//i.test(val) || /^https:\/\//i.test(val),
    'Invalid media URL',
  );

export const sendMessageSchema = z.object({
  text: z.string().max(4000).optional().default(''),
  mediaUrl: safeMediaUrlSchema.nullable().optional(),
  mediaType: z.enum(['image', 'video', 'audio', 'pdf']).nullable().optional(),
  mediaName: z.string().max(260).nullable().optional(),
  mediaMimeType: z.string().max(120).nullable().optional(),
  mediaSize: z.number().int().nonnegative().nullable().optional(),
  mediaDurationSec: z.number().nonnegative().max(600).nullable().optional(),
  replyTo: z
    .object({
      id: z.string().max(128),
      text: z.string().max(240),
      senderUid: z.string().max(128),
    })
    .nullable()
    .optional(),
});

connectionsRouter.post('/conversations/:conversationId/messages', async (req: AuthenticatedRequest, res) => {
  const conversationId = String(req.params.conversationId || '').trim();
  if (!conversationId) {
    res.status(400).json({ error: 'Missing conversationId' });
    return;
  }

  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid message payload', details: parsed.error.flatten() });
    return;
  }

  const cleanText = sanitizeText(parsed.data.text ?? '', 4000);
  const hasMedia = Boolean(parsed.data.mediaUrl && parsed.data.mediaType);
  if (!cleanText && !hasMedia) {
    res.status(400).json({ error: 'Message text or media attachment is required' });
    return;
  }

  const [matchConn, myProfile] = await Promise.all([
    resolveAcceptedConversation(req.authUser!.id, conversationId),
    getProfileByUserId(req.authUser!.id).catch(() => null),
  ]);
  if (!matchConn) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  const blockDir = await getBlockDirectionForPair(req.authUser!.id, matchConn.otherUser.userId);
  if (blockDir.blockedByMe) {
    res.status(409).json({ error: 'Unblock this user to send messages.' });
    return;
  }

  try {
    const messageId = await postHumanMessageToConversation({
      conversationId,
      senderUid: req.authUser!.firebaseUid,
      recipientUid: matchConn.otherUser.firebaseUid,
      text: cleanText,
      mediaUrl: hasMedia ? parsed.data.mediaUrl : null,
      mediaType: hasMedia ? parsed.data.mediaType : null,
      mediaName: parsed.data.mediaName ? sanitizeText(parsed.data.mediaName, 260) : null,
      mediaMimeType: parsed.data.mediaMimeType ? sanitizeText(parsed.data.mediaMimeType, 120) : null,
      mediaSize: parsed.data.mediaSize ?? null,
      mediaDurationSec: parsed.data.mediaDurationSec ?? null,
      replyTo: parsed.data.replyTo ?? null,
      suppressRecipientNotification: blockDir.blockedByOther,
    });

    if (!messageId) {
      res.status(503).json({ error: 'Messaging service is temporarily unavailable' });
      return;
    }

    if (!blockDir.blockedByOther && isAiPersonaUid(matchConn.otherUser.firebaseUid)) {
      await attachAiPersonaToConversation({
        conversationId,
        aiUserId: matchConn.otherUser.userId,
        aiFirebaseUid: matchConn.otherUser.firebaseUid,
      });
      await scheduleAiChatReply({
        conversationId,
        aiUid: matchConn.otherUser.firebaseUid,
        humanUid: req.authUser!.firebaseUid,
        humanDisplayName: myProfile?.displayName ?? 'Friend',
      });
    }

    res.status(201).json({ id: messageId, blockedByOther: blockDir.blockedByOther });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to deliver message',
    });
  }
});

const reactionSchema = z.object({
  emoji: z.enum(['❤️', '😂', '👍', '🔥']),
});

const safeMessageIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;

connectionsRouter.post(
  '/conversations/:conversationId/messages/:messageId/react',
  async (req: AuthenticatedRequest, res) => {
    const conversationId = String(req.params.conversationId || '').trim();
    const messageId = String(req.params.messageId || '').trim();
    if (!conversationId || !safeMessageIdRegex.test(messageId)) {
      res.status(400).json({ error: 'Invalid conversation or message ID' });
      return;
    }

    const parsed = reactionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid emoji reaction' });
      return;
    }

    const matchConn = await resolveAcceptedConversation(req.authUser!.id, conversationId);
    if (!matchConn) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    try {
      const reactions = await toggleMessageReactionOnConversation({
        conversationId,
        messageId,
        userUid: req.authUser!.firebaseUid,
        emoji: parsed.data.emoji,
      });
      if (reactions === null) {
        res.status(503).json({
          error: 'Firebase Admin SDK is not configured',
          code: 'FIREBASE_ADMIN_UNAVAILABLE',
        });
        return;
      }
      res.json({ reactions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update reaction',
      });
    }
  },
);

const createGoalSchema = z.object({
  title: z.string().min(2).max(160),
  status: z.enum(['in_progress', 'on_track', 'completed']).optional().default('in_progress'),
});

const updateGoalSchema = z.object({
  title: z.string().min(2).max(160).optional(),
  status: z.enum(['in_progress', 'on_track', 'completed']).optional(),
  checkin: z.boolean().optional(),
  checkinNote: z.string().max(240).optional(),
});

connectionsRouter.get('/conversations/:conversationId/goal', async (req: AuthenticatedRequest, res) => {
  const conversationId = String(req.params.conversationId || '').trim();
  const matchConn = await resolveAcceptedConversation(req.authUser!.id, conversationId);
  if (!matchConn) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  const goal = await getConversationGoal(conversationId);
  res.json({ goal });
});

connectionsRouter.post('/conversations/:conversationId/goal', async (req: AuthenticatedRequest, res) => {
  const conversationId = String(req.params.conversationId || '').trim();
  const parsed = createGoalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shared goal', details: parsed.error.flatten() });
    return;
  }

  const [matchConn, myProfile] = await Promise.all([
    resolveAcceptedConversation(req.authUser!.id, conversationId),
    getProfileByUserId(req.authUser!.id).catch(() => null),
  ]);
  if (!matchConn) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }

  const cleanTitle = sanitizeText(parsed.data.title, 160);
  if (cleanTitle.length < 2) {
    res.status(400).json({ error: 'Goal title is too short' });
    return;
  }

  const goal = await upsertConversationGoal({
    conversationId,
    title: cleanTitle,
    status: parsed.data.status,
    createdByUid: req.authUser!.firebaseUid,
    lastCheckinByUid: req.authUser!.firebaseUid,
    lastCheckinAt: new Date().toISOString(),
  });

  await saveSharedGoalOnConversation(conversationId, goal);

  if (isAiPersonaUid(matchConn.otherUser.firebaseUid)) {
    await attachAiPersonaToConversation({
      conversationId,
      aiUserId: matchConn.otherUser.userId,
      aiFirebaseUid: matchConn.otherUser.firebaseUid,
    }).catch(() => undefined);
    if (myProfile) {
      // Keep persona aware if they chat shortly
      await postHumanMessageToConversation({
        conversationId,
        senderUid: req.authUser!.firebaseUid,
        recipientUid: matchConn.otherUser.firebaseUid,
        text: `Set our weekly goal: ${cleanTitle}`,
      }).catch(() => undefined);
      await scheduleAiChatReply({
        conversationId,
        aiUid: matchConn.otherUser.firebaseUid,
        humanUid: req.authUser!.firebaseUid,
        humanDisplayName: myProfile.displayName,
      }).catch(() => undefined);
    }
  }

  res.status(201).json({ goal });
});

connectionsRouter.patch('/conversations/:conversationId/goal', async (req: AuthenticatedRequest, res) => {
  const conversationId = String(req.params.conversationId || '').trim();
  const parsed = updateGoalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid goal update', details: parsed.error.flatten() });
    return;
  }

  const [matchConn, existingGoal, myProfile] = await Promise.all([
    resolveAcceptedConversation(req.authUser!.id, conversationId),
    getConversationGoal(conversationId),
    getProfileByUserId(req.authUser!.id).catch(() => null),
  ]);

  if (!matchConn) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  if (!existingGoal) {
    res.status(404).json({ error: 'No shared goal set for this conversation yet' });
    return;
  }

  const nextTitle = parsed.data.title ? sanitizeText(parsed.data.title, 160) : existingGoal.title;
  const nextStatus = parsed.data.status ?? existingGoal.status;
  const nowIso = new Date().toISOString();

  const updated = await upsertConversationGoal({
    conversationId,
    title: nextTitle || existingGoal.title,
    status: nextStatus,
    createdByUid: existingGoal.createdByUid,
    lastCheckinByUid: parsed.data.checkin ? req.authUser!.firebaseUid : existingGoal.lastCheckinByUid,
    lastCheckinAt: parsed.data.checkin ? nowIso : existingGoal.lastCheckinAt,
  });

  await saveSharedGoalOnConversation(conversationId, updated);

  if (parsed.data.checkin) {
    const cleanNote = parsed.data.checkinNote ? sanitizeText(parsed.data.checkinNote, 240) : '';
    const statusLabel =
      nextStatus === 'completed'
        ? 'Completed'
        : nextStatus === 'on_track'
          ? 'On track'
          : 'In progress';
    const messageText = cleanNote
      ? `Goal check-in (${statusLabel}): ${cleanNote}`
      : `Quick check-in on "${updated.title}" — ${statusLabel.toLowerCase()}`;

    await postHumanMessageToConversation({
      conversationId,
      senderUid: req.authUser!.firebaseUid,
      recipientUid: matchConn.otherUser.firebaseUid,
      text: messageText,
    }).catch(() => undefined);

    if (isAiPersonaUid(matchConn.otherUser.firebaseUid)) {
      await attachAiPersonaToConversation({
        conversationId,
        aiUserId: matchConn.otherUser.userId,
        aiFirebaseUid: matchConn.otherUser.firebaseUid,
      }).catch(() => undefined);
      await scheduleAiChatReply({
        conversationId,
        aiUid: matchConn.otherUser.firebaseUid,
        humanUid: req.authUser!.firebaseUid,
        humanDisplayName: myProfile?.displayName ?? 'Friend',
      }).catch(() => undefined);
    }
  }

  res.json({ goal: updated });
});

connectionsRouter.delete('/conversations/:conversationId/goal', async (req: AuthenticatedRequest, res) => {
  const conversationId = String(req.params.conversationId || '').trim();
  const matchConn = await resolveAcceptedConversation(req.authUser!.id, conversationId);
  if (!matchConn) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  await deleteConversationGoal(conversationId);
  await saveSharedGoalOnConversation(conversationId, null);
  res.json({ deleted: true });
});
