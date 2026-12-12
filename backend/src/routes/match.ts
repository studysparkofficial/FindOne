import { Router } from 'express';
import { z } from 'zod';
import { resolveCountryName, resolveStateName } from '../data/locations.js';
import {
  clearSkippedProfiles,
  getDiscoveryPacing,
  getExclusionBreakdownForUser,
  getProfileByUserId,
  getSeenAiExposures,
  isAiPersonaUser,
  listDiscoverableAiCandidates,
  listDiscoverableCandidates,
  recordAiExposure,
  recordDiscoveryShown,
  recordSkippedProfile,
  resetDiscoveryPacingToReal,
} from '../db/repository.js';
import type { DiscoverFilters } from '../types/domain.js';
import { optionalAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  AiExhaustedError,
  isAuthOrConfigError,
  isQuotaOrRateLimitError,
} from '../services/ai/failover.js';
import { generateFemalePersonaMatch } from '../services/ai/personaChat.js';
import { createEmbeddingProvider, createExplanationProvider } from '../services/ai/providers.js';
import {
  computeUserEntitlement,
  // hasPremiumDiscoveryFilters,
} from '../services/entitlements.js';
import {
  buildProfileEmbeddingText,
  isAgeCompatible,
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

const discoverFiltersSchema = z
  .object({
    gender: z.enum(['female', 'male', 'non_binary']).optional(),
    roleStatus: z.enum(['student', 'worker', 'founder', 'freelancer']).optional(),
    commitmentLevel: z.enum(['casual', 'steady', 'deep']).optional(),
    availability: z.enum(['flexible', 'weekdays', 'weekends', 'evenings']).optional(),
    lookingFor: z.string().max(80).optional(),
    interest: z.string().max(60).optional(),
    country: z.string().max(80).optional(),
    state: z.string().max(80).optional(),
  })
  .optional();

const discoverSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  age: z.number().int().min(13).max(120).nullable().optional(),
  gender: z.enum(['female', 'male', 'non_binary', 'prefer_not_to_say', 'unspecified']).optional(),
  roleStatus: z.enum(['student', 'worker', 'founder', 'freelancer', 'unspecified']).optional(),
  goalsText: z.string().max(2000).optional(),
  experienceText: z.string().max(2000).optional().default(''),
  interests: z.array(z.string()).max(15).optional().default([]),
  connectionPreferences: z.array(z.string()).max(10).optional().default([]),
  commitmentLevel: z.enum(['casual', 'steady', 'deep', 'unspecified']).optional().default('unspecified'),
  availability: z.enum(['flexible', 'weekdays', 'weekends', 'evenings', 'unspecified']).optional().default('unspecified'),
  preferredLanguage: z.string().max(16).optional().default('en'),
  ageGroup: z.enum(['minor_13_17', 'adult_18_plus', 'unspecified']).optional().default('adult_18_plus'),
  excludeUserIds: z.array(z.string().uuid()).max(200).optional().default([]),
  includeAi: z.boolean().optional().default(false),
  filters: discoverFiltersSchema,
});

/**
 * POST /api/match/discover
 * Returns one best-matched discoverable profile at a time:
 * 1. Real discoverable users from the database ALWAYS come first.
 * 2. AI persona companions are only generated/returned when explicitly opted in via includeAi=true.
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
  let queryAgeGroup =
    typeof data.age === 'number'
      ? data.age < 18
        ? 'minor_13_17'
        : 'adult_18_plus'
      : data.ageGroup;
  let existingEmbedding: number[] | null = null;

  const baseExcludedIds = new Set<string>();
  const realExcludedIds = new Set<string>(data.excludeUserIds);

  try {
    const [exclusions, profile, seenAi, pacing] = await Promise.all([
      authUser
        ? getExclusionBreakdownForUser(authUser.id).catch(() => ({
            nonSkippedExcluded: new Set<string>(),
            skippedUserIds: new Set<string>(),
            allExcluded: new Set<string>(),
          }))
        : Promise.resolve({
            nonSkippedExcluded: new Set<string>(),
            skippedUserIds: new Set<string>(),
            allExcluded: new Set<string>(),
          }),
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
      baseExcludedIds.add(authUser.id);
      realExcludedIds.add(authUser.id);
      queryAgeGroup = authUser.ageGroup;
      exclusions.nonSkippedExcluded.forEach((id) => {
        baseExcludedIds.add(id);
        realExcludedIds.add(id);
      });
      exclusions.skippedUserIds.forEach((id) => {
        realExcludedIds.add(id);
      });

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

    const rawFilters = data.filters;
    const normalizedCountry = rawFilters?.country
      ? resolveCountryName(sanitizeText(rawFilters.country, 80))
      : undefined;
    const normalizedState = rawFilters?.state
      ? resolveStateName(normalizedCountry, sanitizeText(rawFilters.state, 80))
      : undefined;

    const activeFilters: DiscoverFilters | undefined = rawFilters
      ? {
          gender: rawFilters.gender,
          roleStatus: rawFilters.roleStatus,
          commitmentLevel: rawFilters.commitmentLevel,
          availability: rawFilters.availability,
          lookingFor: rawFilters.lookingFor ? sanitizeText(rawFilters.lookingFor, 80) : undefined,
          interest: rawFilters.interest ? sanitizeText(rawFilters.interest, 60) : undefined,
          country: normalizedCountry || undefined,
          state: normalizedState || undefined,
        }
      : undefined;
    const hasActiveFilters = Boolean(
      activeFilters &&
        (activeFilters.gender ||
          activeFilters.roleStatus ||
          activeFilters.commitmentLevel ||
          activeFilters.availability ||
          activeFilters.lookingFor ||
          activeFilters.interest ||
          activeFilters.country ||
          activeFilters.state),
    );
    const effectiveFilters = hasActiveFilters ? activeFilters : undefined;
    const entitlement = computeUserEntitlement(authUser ?? null);

    /* Premium filter paywall commented out for now
    if (hasPremiumDiscoveryFilters(effectiveFilters) && !entitlement.canUsePremiumFilters) {
      const teaserCandidates = await listDiscoverableCandidates(
        null,
        50,
        Array.from(baseExcludedIds),
        effectiveFilters,
      ).catch(() => []);
      const teaserCount = teaserCandidates.filter((c) =>
        isAgeCompatible(queryAgeGroup, c.ageGroup),
      ).length;
      res.status(402).json({
        error:
          'Your 3-day Free Explorer Trial has ended. Upgrade to FindOne Plus to filter by gender, country, or state.',
        code: 'PLUS_REQUIRED',
        upgradeRequired: true,
        entitlement,
        teaserCount,
      });
      return;
    }
    */

    const aiExcludedIds = new Set<string>(realExcludedIds);
    seenAi.userIds.forEach((id) => aiExcludedIds.add(id));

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
              profilePrompts: profile?.profilePrompts ?? [],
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
      profilePrompts: profile?.profilePrompts ?? [],
      embedding: queryEmbedding,
    };

    const realCandidatesPool = await listDiscoverableCandidates(
      queryEmbedding,
      120,
      Array.from(baseExcludedIds),
      effectiveFilters,
    );
    const ageCompatibleRealCandidates = realCandidatesPool.filter((c) =>
      isAgeCompatible(queryAgeGroup, c.ageGroup),
    );
    const unskippedRealCandidates = ageCompatibleRealCandidates.filter(
      (c) => !realExcludedIds.has(c.userId),
    );
    const skippedRealCount = ageCompatibleRealCandidates.filter((c) =>
      realExcludedIds.has(c.userId),
    ).length;
    const availableRealCount = unskippedRealCandidates.length;

    const findRealMatch = async () => {
      if (unskippedRealCandidates.length === 0) return null;
      const realMatches = await rankAndExplainMatches({
        query: matchQuery,
        candidates: unskippedRealCandidates,
        excludedUserIds: realExcludedIds,
        embeddingProvider,
        explanationProvider,
        limit: 1,
      });
      return realMatches[0] ?? null;
    };

    const aiExcludedList = Array.from(aiExcludedIds);

    const findAiMatch = async () => {
      // 1. Serve instantly from unseen stored AI personas in DB when available (matching filters)
      const storedAiCandidates = await listDiscoverableAiCandidates(
        queryEmbedding,
        15,
        aiExcludedList,
        effectiveFilters,
      ).catch(() => []);

      if (storedAiCandidates.length > 0) {
        const storedAiMatches = await rankAndExplainMatches({
          query: matchQuery,
          candidates: storedAiCandidates,
          excludedUserIds: aiExcludedIds,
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
              filters: effectiveFilters,
              excludedCount: aiExcludedIds.size + seenAi.displayNames.length + 1,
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
          filters: effectiveFilters,
          excludedCount: aiExcludedIds.size + seenAi.displayNames.length,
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
      matchSource: selection.kind,
      availableRealCount,
      skippedRealCount,
      canTryAi: queryAgeGroup !== 'minor_13_17',
      entitlement,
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
  const targetIsAi = await isAiPersonaUser(parsed.data.targetUserId).catch(() => false);
  await Promise.all([
    req.authUser ? recordSkippedProfile(req.authUser.id, parsed.data.targetUserId) : Promise.resolve(),
    targetIsAi
      ? recordAiExposure({ viewerKeys, aiUserId: parsed.data.targetUserId }).catch(() => undefined)
      : Promise.resolve(),
  ]);
  res.json({ ok: true });
});

matchRouter.post('/reset-skipped', optionalAuth, async (req: AuthenticatedRequest, res) => {
  const viewerKeys = resolveViewerKeys(req);
  const primaryViewerKey = viewerKeys[0] || 'anon';
  await Promise.all([
    req.authUser ? clearSkippedProfiles(req.authUser.id) : Promise.resolve(),
    resetDiscoveryPacingToReal(primaryViewerKey).catch(() => undefined),
  ]);
  res.json({ cleared: true });
});
