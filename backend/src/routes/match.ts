import { Router } from 'express';
import { z } from 'zod';
import {
  getExcludedUserIdsForUser,
  getProfileByUserId,
  listDiscoverableCandidates,
  recordSkippedProfile,
} from '../db/repository.js';
import { optionalAuth, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { createEmbeddingProvider, createExplanationProvider } from '../services/ai/providers.js';
import { buildProfileEmbeddingText, rankAndExplainMatches } from '../services/matching.js';
import { sanitizeStringArray, sanitizeText } from '../utils/sanitize.js';

export const matchRouter = Router();

const discoverSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  goalsText: z.string().min(10).max(2000).optional(),
  experienceText: z.string().max(2000).optional().default(''),
  interests: z.array(z.string()).max(15).optional().default([]),
  connectionPreferences: z.array(z.string()).max(10).optional().default([]),
  commitmentLevel: z.enum(['casual', 'steady', 'deep', 'unspecified']).optional().default('unspecified'),
  availability: z.enum(['flexible', 'weekdays', 'weekends', 'evenings', 'unspecified']).optional().default('unspecified'),
  preferredLanguage: z.string().max(16).optional().default('en'),
  ageGroup: z.enum(['minor_13_17', 'adult_18_plus', 'unspecified']).optional().default('adult_18_plus'),
  excludeUserIds: z.array(z.string().uuid()).max(100).optional().default([]),
});

/**
 * POST /api/match/discover
 * Returns one best-matched discoverable profile at a time.
 * Works for anonymous onboarding users (without exposing their info) and authenticated users.
 */
matchRouter.post('/discover', optionalAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = discoverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid discovery request', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const authUser = req.authUser;
  let queryGoals = data.goalsText ? sanitizeText(data.goalsText, 2000) : '';
  let queryExp = sanitizeText(data.experienceText, 2000);
  let queryInterests = sanitizeStringArray(data.interests);
  let queryPrefs = sanitizeStringArray(data.connectionPreferences);
  let queryName = data.displayName ? sanitizeText(data.displayName, 80) : undefined;
  let queryCommitment = data.commitmentLevel;
  let queryAvailability = data.availability;
  let queryAgeGroup = data.ageGroup;
  let existingEmbedding: number[] | null = null;

  const excludedIds = new Set<string>(data.excludeUserIds);

  if (authUser) {
    queryAgeGroup = authUser.ageGroup;
    const dbExcluded = await getExcludedUserIdsForUser(authUser.id);
    dbExcluded.forEach((id) => excludedIds.add(id));

    const profile = await getProfileByUserId(authUser.id);
    if (profile && !queryGoals) {
      queryGoals = profile.goalsText;
      queryExp = profile.experienceText;
      queryInterests = profile.interests;
      queryPrefs = profile.connectionPreferences;
      queryName = profile.displayName;
      queryCommitment = profile.commitmentLevel;
      queryAvailability = profile.availability;
      existingEmbedding = profile.embedding;
    }
  }

  if (!queryGoals || queryGoals.length < 10) {
    res.status(400).json({ error: 'Please share your goals and ambitions (at least 10 characters).' });
    return;
  }

  try {
    const embeddingProvider = createEmbeddingProvider();
    const explanationProvider = createExplanationProvider();

    const queryEmbedding =
      existingEmbedding && existingEmbedding.length > 0
        ? existingEmbedding
        : await embeddingProvider.embed(
            buildProfileEmbeddingText({
              goalsText: queryGoals,
              experienceText: queryExp,
              interests: queryInterests,
              connectionPreferences: queryPrefs,
            }),
          );

    const candidates = await listDiscoverableCandidates(queryEmbedding, 60);
    const matches = await rankAndExplainMatches({
      query: {
        userId: authUser?.id,
        ageGroup: queryAgeGroup,
        displayName: queryName,
        goalsText: queryGoals,
        experienceText: queryExp,
        interests: queryInterests,
        connectionPreferences: queryPrefs,
        commitmentLevel: queryCommitment,
        availability: queryAvailability,
        embedding: queryEmbedding,
      },
      candidates,
      excludedUserIds: excludedIds,
      embeddingProvider,
      explanationProvider,
      limit: 1,
    });

    res.json({
      match: matches[0] ?? null,
      hasMore: matches.length > 0,
    });
  } catch (err) {
    console.error('[Match Discover Error]', err instanceof Error ? err.message : err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to run AI matching right now',
    });
  }
});

const skipSchema = z.object({
  targetUserId: z.string().uuid(),
});

matchRouter.post('/skip', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = skipSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid targetUserId' });
    return;
  }
  await recordSkippedProfile(req.authUser!.id, parsed.data.targetUserId);
  res.json({ ok: true });
});
