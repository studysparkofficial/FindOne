import { Router } from 'express';
import { z } from 'zod';
import {
  deleteUserAccount,
  getProfileByUserId,
  upsertProfile,
} from '../db/repository.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { createEmbeddingProvider } from '../services/ai/providers.js';
import { buildProfileEmbeddingText } from '../services/matching.js';
import { createPresignedMediaUpload } from '../services/gcs.js';
import { sanitizeStringArray, sanitizeText } from '../utils/sanitize.js';

export const profileRouter = Router();

profileRouter.use(requireAuth);

profileRouter.get('/me', async (req: AuthenticatedRequest, res) => {
  const user = req.authUser!;
  const profile = await getProfileByUserId(user.id);
  res.json({
    user: {
      id: user.id,
      firebaseUid: user.firebaseUid,
      email: user.email,
      emailVerified: user.emailVerified,
      ageGroup: user.ageGroup,
    },
    profile,
  });
});

const avatarUrlSchema = z
  .string()
  .max(200000)
  .refine(
    (val) =>
      val.startsWith('/api/media/') ||
      /^https?:\/\//i.test(val) ||
      /^data:image\/(jpeg|png|webp|gif);base64,/i.test(val),
    { message: 'Invalid avatar URL' },
  )
  .nullable()
  .optional()
  .default(null);

const upsertProfileSchema = z.object({
  displayName: z.string().min(1).max(80),
  avatarUrl: avatarUrlSchema,
  avatarType: z.enum(['uploaded', 'generated']).optional().default('generated'),
  goalsText: z.string().min(10).max(2000),
  experienceText: z.string().max(2000).optional().default(''),
  interests: z.array(z.string()).max(15).optional().default([]),
  connectionPreferences: z.array(z.string()).max(10).optional().default([]),
  commitmentLevel: z.enum(['casual', 'steady', 'deep', 'unspecified']).optional().default('unspecified'),
  availability: z.enum(['flexible', 'weekdays', 'weekends', 'evenings', 'unspecified']).optional().default('unspecified'),
  preferredLanguage: z.string().max(16).optional().default('en'),
  isDiscoverable: z.boolean().optional().default(true),
  consentDiscoverable: z.boolean(),
  consentAiMatching: z.boolean(),
  showOnlineStatus: z.boolean().optional().default(true),
});

profileRouter.put('/me', async (req: AuthenticatedRequest, res) => {
  const parsed = upsertProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile data', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const user = req.authUser!;
  const existing = await getProfileByUserId(user.id);

  const displayName = sanitizeText(data.displayName, 80);
  const goalsText = sanitizeText(data.goalsText, 2000);
  const experienceText = sanitizeText(data.experienceText, 2000);
  const interests = sanitizeStringArray(data.interests);
  const connectionPreferences = sanitizeStringArray(data.connectionPreferences, 10, 80);

  const semanticChanged =
    !existing ||
    existing.goalsText !== goalsText ||
    existing.experienceText !== experienceText ||
    existing.interests.join('|') !== interests.join('|') ||
    existing.connectionPreferences.join('|') !== connectionPreferences.join('|');

  let embedding: number[] | null = existing?.embedding ?? null;
  let embeddingModel: string | null = existing?.embeddingModel ?? null;

  if (semanticChanged && data.consentAiMatching) {
    const provider = createEmbeddingProvider();
    const text = buildProfileEmbeddingText({
      goalsText,
      experienceText,
      interests,
      connectionPreferences,
    });
    embedding = await provider.embed(text);
    embeddingModel = provider.name;
  }

  const updated = await upsertProfile(user.id, {
    displayName,
    avatarUrl: data.avatarUrl,
    avatarType: data.avatarType,
    goalsText,
    experienceText,
    interests,
    connectionPreferences,
    commitmentLevel: data.commitmentLevel,
    availability: data.availability,
    preferredLanguage: sanitizeText(data.preferredLanguage, 16) || 'en',
    isDiscoverable: data.isDiscoverable,
    consentDiscoverable: data.consentDiscoverable,
    consentAiMatching: data.consentAiMatching,
    showOnlineStatus: data.showOnlineStatus,
    embedding,
    embeddingModel,
  });

  res.json({ profile: updated });
});

const uploadUrlSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  contentLength: z.number().int().positive().max(5 * 1024 * 1024),
});

profileRouter.post('/avatar-upload-url', async (req: AuthenticatedRequest, res) => {
  const parsed = uploadUrlSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload metadata', details: parsed.error.flatten() });
    return;
  }

  try {
    const signed = await createPresignedMediaUpload({
      userId: req.authUser!.id,
      folder: 'avatars',
      contentType: parsed.data.contentType,
      contentLength: parsed.data.contentLength,
    });
    if (!signed) {
      res.status(503).json({
        error: 'Google Cloud Storage is not configured on the server.',
      });
      return;
    }
    res.json(signed);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

profileRouter.delete('/me', async (req: AuthenticatedRequest, res) => {
  await deleteUserAccount(req.authUser!.id);
  res.json({ deleted: true });
});
