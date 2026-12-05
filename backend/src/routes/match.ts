import { Router } from 'express';
import { z } from 'zod';
import {
  getDiscoveryPacing,
  getExcludedUserIdsForUser,
  getProfileByUserId,
  getSeenAiExposures,
  listDiscoverableAiCandidates,
  listDiscoverableCandidates,
  recordAiExposure,
  recordDiscoveryShown,
  recordSkippedProfile,
} from '../db/repository.js';
import { optionalAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  AiExhaustedError,
  isAuthOrConfigError,
  isQuotaOrRateLimitError,
} from '../services/ai/failover.js';
import { generateFemalePersonaMatch } from '../services/ai/personaChat.js';
import { createEmbeddingProvider, createExplanationProvider } from '../services/ai/providers.js';
import {
  buildProfileEmbeddingText,
  rankAndExplainMatches,
  selectNextMatchWithPacing,
} from '../services/matching.js';
import { sanitizeStringArray, sanitizeText } from '../utils/sanitize.js';

export const matchRouter = Router();

function resolveViewerKeys(req: AuthenticatedRequest): string[] {
  const keys: string[] = [];
  if (req.authUser?.id) {
    keys.push(`user:${req.authUser.id}`);
  }
  const clientId = String(req.header('x-findone-client-id') || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
  if (clientId) {
    keys.push(`client:${clientId}`);
  }
  if (keys.length === 0 && req.ip) {
    keys.push(`ip:${req.ip}`);
  }
  return keys;
}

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
  excludeUserIds: z.array(z.string().uuid()).max(200).optional().default([]),
});

/**
 * POST /api/match/discover
 * Returns one best-matched discoverable profile at a time:
 * 1. Real discoverable users from the database first.
 * 2. AI persona users (Gemini -> ChatGPT/OpenAI failover -> unseen stored AI profiles).
 * Never leaks external AI quota/rate-limit error strings to end users.
 */
matchRouter.post('/discover', optionalAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = discoverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid discovery request', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const authUser = req.authUser;
  const viewerKeys = resolveViewerKeys(req);
  const primaryViewerKey = viewerKeys[0] || 'anon';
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

  try {
    const [dbExcluded, profile, seenAi, pacing] = await Promise.all([
      authUser
        ? getExcludedUserIdsForUser(authUser.id).catch(() => new Set<string>())
        : Promise.resolve(new Set<string>()),
      authUser ? getProfileByUserId(authUser.id).catch(() => null) : Promise.resolve(null),
      getSeenAiExposures(viewerKeys).catch(() => ({
        userIds: [] as string[],
        displayNames: [] as string[],
      })),
      getDiscoveryPacing(primaryViewerKey).catch(() => ({
        viewerKey: primaryViewerKey,
        realShownSinceAi: 0,
        nextAiAfter: 2,
        totalRealShown: 0,
        totalAiShown: 0,
      })),
    ]);

    if (authUser) {
      excludedIds.add(authUser.id);
      queryAgeGroup = authUser.ageGroup;
      dbExcluded.forEach((id) => excludedIds.add(id));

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

    seenAi.userIds.forEach((id) => excludedIds.add(id));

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

    const matchQuery = {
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
    };

    const excludedList = Array.from(excludedIds);

    const findRealMatch = async () => {
      const realCandidates = await listDiscoverableCandidates(queryEmbedding, 60, excludedList);
      const realMatches = await rankAndExplainMatches({
        query: matchQuery,
        candidates: realCandidates,
        excludedUserIds: excludedIds,
        embeddingProvider,
        explanationProvider,
        limit: 1,
      });
      return realMatches[0] ?? null;
    };

    const findAiMatch = async () => {
      // 1. Serve instantly from unseen stored AI personas in DB when available
      const storedAiCandidates = await listDiscoverableAiCandidates(
        queryEmbedding,
        15,
        excludedList,
      ).catch(() => []);

      if (storedAiCandidates.length > 0) {
        const storedAiMatches = await rankAndExplainMatches({
          query: matchQuery,
          candidates: storedAiCandidates,
          excludedUserIds: excludedIds,
          embeddingProvider,
          explanationProvider,
          limit: 1,
        });
        const storedMatch = storedAiMatches[0] ?? null;
        if (storedMatch) {
          await recordAiExposure({
            viewerKeys,
            aiUserId: storedMatch.userId,
            aiDisplayName: storedMatch.displayName,
          }).catch(() => undefined);

          // Pre-warm one fresh persona in background when unseen AI pool runs low
          if (storedAiCandidates.length <= 3) {
            void generateFemalePersonaMatch({
              displayName: queryName,
              goalsText: queryGoals,
              experienceText: queryExp,
              interests: queryInterests,
              connectionPreferences: queryPrefs,
              excludedCount: excludedIds.size + seenAi.displayNames.length + 1,
              avoidNames: [...seenAi.displayNames, storedMatch.displayName],
            }).catch(() => undefined);
          }

          return storedMatch;
        }
      }

      // 2. Otherwise generate a fresh AI persona (Gemini -> ChatGPT/OpenAI failover)
      try {
        const generated = await generateFemalePersonaMatch({
          displayName: queryName,
          goalsText: queryGoals,
          experienceText: queryExp,
          interests: queryInterests,
          connectionPreferences: queryPrefs,
          excludedCount: excludedIds.size + seenAi.displayNames.length,
          avoidNames: seenAi.displayNames,
        });
        await recordAiExposure({
          viewerKeys,
          aiUserId: generated.userId,
          aiDisplayName: generated.persona.displayName,
        }).catch(() => undefined);
        return generated.match;
      } catch (aiErr) {
        if (
          aiErr instanceof AiExhaustedError ||
          isQuotaOrRateLimitError(aiErr) ||
          isAuthOrConfigError(aiErr)
        ) {
          console.warn(
            '[Match Discover AI Exhausted] Falling back cleanly:',
            aiErr instanceof Error ? aiErr.message.slice(0, 180) : aiErr,
          );
          return null;
        }
        console.warn(
          '[Match Discover AI Generation Error] Falling back cleanly:',
          aiErr instanceof Error ? aiErr.message.slice(0, 180) : aiErr,
        );
        return null;
      }
    };

    const selection = await selectNextMatchWithPacing({
      pacing,
      allowAi: queryAgeGroup !== 'minor_13_17',
      findRealMatch,
      findAiMatch,
    });

    if (selection.kind) {
      await recordDiscoveryShown(primaryViewerKey, selection.kind).catch(() => undefined);
    }

    res.json({
      match: selection.match,
      hasMore: Boolean(selection.match),
    });
  } catch (err) {
    console.error('[Match Discover Error]', err instanceof Error ? err.message : err);
    if (
      err instanceof AiExhaustedError ||
      isQuotaOrRateLimitError(err) ||
      isAuthOrConfigError(err)
    ) {
      res.json({ match: null, hasMore: false });
      return;
    }
    res.status(502).json({
      error: 'Unable to load matches right now. Please try again shortly.',
    });
  }
});

const skipSchema = z.object({
  targetUserId: z.string().uuid(),
});

matchRouter.post('/skip', optionalAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = skipSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid targetUserId' });
    return;
  }
  const viewerKeys = resolveViewerKeys(req);
  await Promise.all([
    req.authUser ? recordSkippedProfile(req.authUser.id, parsed.data.targetUserId) : Promise.resolve(),
    recordAiExposure({ viewerKeys, aiUserId: parsed.data.targetUserId }).catch(() => undefined),
  ]);
  res.json({ ok: true });
});
