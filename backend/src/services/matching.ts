import { matchingWeights } from '../config/env.js';
import { formatPublicLocation } from '../data/locations.js';
import type {
  AgeGroup,
  Availability,
  CommitmentLevel,
  DiscoverableCandidate,
  Gender,
  MatchingWeights,
  ProfilePrompt,
  PublicMatchResult,
  RoleStatus,
} from '../types/domain.js';
import type { EmbeddingProvider, ExplanationProvider } from './ai/providers.js';

export interface MatchQueryInput {
  userId?: string;
  ageGroup?: AgeGroup;
  displayName?: string;
  goalsText: string;
  experienceText?: string;
  interests?: string[];
  connectionPreferences?: string[];
  commitmentLevel?: CommitmentLevel;
  availability?: Availability;
  preferredLanguage?: string;
  profilePrompts?: ProfilePrompt[];
  embedding?: number[] | null;
}

export interface ScoredCandidate {
  candidate: DiscoverableCandidate;
  score: number;
  sharedInterests: string[];
}

export function buildProfileEmbeddingText(input: {
  goalsText: string;
  experienceText?: string;
  interests?: string[];
  connectionPreferences?: string[];
  roleStatus?: RoleStatus;
  profilePrompts?: ProfilePrompt[];
}): string {
  const parts = [`Goals and ambitions: ${input.goalsText.trim()}`];
  if (input.roleStatus && input.roleStatus !== 'unspecified') {
    const roleLabel =
      input.roleStatus === 'worker'
        ? 'Working professional'
        : input.roleStatus.charAt(0).toUpperCase() + input.roleStatus.slice(1);
    parts.push(`Current role: ${roleLabel}`);
  }
  if (input.experienceText && input.experienceText.trim()) {
    parts.push(`Experience and background: ${input.experienceText.trim()}`);
  }
  if (input.interests && input.interests.length > 0) {
    parts.push(`Interests: ${input.interests.join(', ')}`);
  }
  if (input.connectionPreferences && input.connectionPreferences.length > 0) {
    parts.push(`Looking for: ${input.connectionPreferences.join(', ')}`);
  }
  if (input.profilePrompts && input.profilePrompts.length > 0) {
    const promptLines = input.profilePrompts
      .filter((p) => p.question.trim() && p.answer.trim())
      .map((p) => `${p.question.trim()}: ${p.answer.trim()}`);
    if (promptLines.length > 0) {
      parts.push(`Prompts: ${promptLines.join(' | ')}`);
    }
  }
  return parts.join('\n');
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  // Clamp to [0, 1] for ranking
  return Math.max(0, Math.min(1, dot / denom));
}

export function isAgeCompatible(a: AgeGroup, b: AgeGroup): boolean {
  // Never match minors (13-17) with adults (18+)
  if (a === 'minor_13_17' && b === 'adult_18_plus') return false;
  if (a === 'adult_18_plus' && b === 'minor_13_17') return false;
  // Unspecified cannot match with minor_13_17 for safety
  if (a === 'minor_13_17' && b === 'unspecified') return false;
  if (a === 'unspecified' && b === 'minor_13_17') return false;
  return true;
}

export function computeSharedInterests(a: string[], b: string[]): string[] {
  const mapA = new Map<string, string>();
  for (const item of a) {
    const key = item.trim().toLowerCase();
    if (key) mapA.set(key, item.trim());
  }
  const shared: string[] = [];
  const seen = new Set<string>();
  for (const item of b) {
    const key = item.trim().toLowerCase();
    if (mapA.has(key) && !seen.has(key)) {
      seen.add(key);
      shared.push(mapA.get(key)!);
    }
  }
  return shared;
}

function commitmentScore(a: CommitmentLevel, b: CommitmentLevel): number | null {
  if (a === 'unspecified' || b === 'unspecified') return null;
  const order: Record<Exclude<CommitmentLevel, 'unspecified'>, number> = {
    casual: 0,
    steady: 1,
    deep: 2,
  };
  const diff = Math.abs(order[a] - order[b]);
  if (diff === 0) return 1.0;
  if (diff === 1) return 0.6;
  return 0.2;
}

function availabilityScore(a: Availability, b: Availability): number | null {
  if (a === 'unspecified' || b === 'unspecified') return null;
  if (a === b) return 1.0;
  if (a === 'flexible' || b === 'flexible') return 0.85;
  return 0.35;
}

function experienceScore(a?: string, b?: string): number | null {
  const cleanA = (a ?? '').trim().toLowerCase();
  const cleanB = (b ?? '').trim().toLowerCase();
  if (!cleanA || !cleanB) return null;

  const tokensA = new Set(cleanA.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3));
  const tokensB = new Set(cleanB.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return 0.5;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const union = tokensA.size + tokensB.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  // Reward having shared domain background while keeping baseline compatibility
  return Math.min(1, 0.35 + jaccard * 1.3);
}

/**
 * Computes weighted compatibility score while gracefully handling missing optional
 * fields by re-normalizing only the active weights.
 */
export function computeWeightedMatchScore(
  query: MatchQueryInput,
  candidate: DiscoverableCandidate,
  vectorSimilarity: number,
  weights: MatchingWeights = matchingWeights,
): { score: number; sharedInterests: string[] } {
  const activeComponents: Array<{ weight: number; value: number }> = [
    { weight: weights.goal, value: Math.max(0, Math.min(1, vectorSimilarity)) },
  ];

  const queryInterests = query.interests ?? [];
  const sharedInterests = computeSharedInterests(queryInterests, candidate.interests);

  if (queryInterests.length > 0 && candidate.interests.length > 0) {
    const unionCount = new Set([
      ...queryInterests.map((i) => i.toLowerCase()),
      ...candidate.interests.map((i) => i.toLowerCase()),
    ]).size;
    const interestSim = unionCount > 0 ? sharedInterests.length / unionCount : 0;
    activeComponents.push({ weight: weights.interests, value: interestSim });
  }

  const comm = commitmentScore(
    query.commitmentLevel ?? 'unspecified',
    candidate.commitmentLevel,
  );
  if (comm !== null) {
    activeComponents.push({ weight: weights.commitment, value: comm });
  }

  const exp = experienceScore(query.experienceText, candidate.experienceText);
  if (exp !== null) {
    activeComponents.push({ weight: weights.experience, value: exp });
  }

  const avail = availabilityScore(query.availability ?? 'unspecified', candidate.availability);
  if (avail !== null) {
    activeComponents.push({ weight: weights.availability, value: avail });
  }

  const totalActiveWeight = activeComponents.reduce((sum, c) => sum + c.weight, 0);
  if (totalActiveWeight === 0) {
    return { score: 0, sharedInterests };
  }

  const weightedSum = activeComponents.reduce(
    (sum, c) => sum + (c.weight / totalActiveWeight) * c.value,
    0,
  );

  return { score: weightedSum, sharedInterests };
}

export async function rankAndExplainMatches(params: {
  query: MatchQueryInput;
  candidates: DiscoverableCandidate[];
  excludedUserIds: Set<string>;
  embeddingProvider: EmbeddingProvider;
  explanationProvider: ExplanationProvider;
  limit?: number;
  weights?: MatchingWeights;
}): Promise<PublicMatchResult[]> {
  const {
    query,
    candidates,
    excludedUserIds,
    embeddingProvider,
    explanationProvider,
    limit = 1,
    weights = matchingWeights,
  } = params;

  const queryEmbedding =
    query.embedding && query.embedding.length > 0
      ? query.embedding
      : await embeddingProvider.embed(buildProfileEmbeddingText(query));

  const queryAgeGroup: AgeGroup = query.ageGroup ?? 'adult_18_plus';
  const scored: ScoredCandidate[] = [];

  for (const candidate of candidates) {
    if (query.userId && candidate.userId === query.userId) continue;
    if (excludedUserIds.has(candidate.userId)) continue;
    if (!isAgeCompatible(queryAgeGroup, candidate.ageGroup)) continue;

    let sim = candidate.vectorSimilarity;
    if (typeof sim !== 'number') {
      const candidateEmbedding =
        candidate.embedding && candidate.embedding.length > 0
          ? candidate.embedding
          : await embeddingProvider.embed(buildProfileEmbeddingText(candidate));
      sim = cosineSimilarity(queryEmbedding, candidateEmbedding);
    }

    const { score, sharedInterests } = computeWeightedMatchScore(
      query,
      candidate,
      sim,
      weights,
    );

    scored.push({ candidate, score, sharedInterests });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit);

  const results: PublicMatchResult[] = [];
  for (const item of top) {
    const whyConnect = await explanationProvider.explainMatch({
      viewer: {
        displayName: query.displayName,
        goalsText: query.goalsText,
        experienceText: query.experienceText,
        interests: query.interests ?? [],
        connectionPreferences: query.connectionPreferences ?? [],
        profilePrompts: query.profilePrompts ?? [],
      },
      candidate: {
        displayName: item.candidate.displayName,
        goalsText: item.candidate.goalsText,
        experienceText: item.candidate.experienceText,
        interests: item.candidate.interests,
        connectionPreferences: item.candidate.connectionPreferences,
        profilePrompts: item.candidate.profilePrompts ?? [],
      },
      sharedInterests: item.sharedInterests,
    });

    const publicLocation = formatPublicLocation({
      country: item.candidate.country,
      state: item.candidate.state,
      locationVisibility: item.candidate.locationVisibility,
      ageGroup: item.candidate.ageGroup,
    });

    results.push({
      userId: item.candidate.userId,
      displayName: item.candidate.displayName,
      avatarUrl: item.candidate.avatarUrl,
      avatarType: item.candidate.avatarType,
      age: item.candidate.age ?? null,
      gender: (item.candidate.gender ?? 'unspecified') as Gender,
      roleStatus: (item.candidate.roleStatus ?? 'unspecified') as RoleStatus,
      country: publicLocation.country,
      state: publicLocation.state,
      regionVerified: Boolean(item.candidate.regionVerified),
      goalsText: item.candidate.goalsText,
      experienceText: item.candidate.experienceText,
      sharedInterests: item.sharedInterests,
      interests: item.candidate.interests,
      connectionPreferences: item.candidate.connectionPreferences,
      commitmentLevel: item.candidate.commitmentLevel,
      availability: item.candidate.availability,
      profilePrompts: item.candidate.profilePrompts ?? [],
      activeToday: Boolean(item.candidate.activeToday),
      whyConnect,
    });
  }

  return results;
}

export interface PacingSelectionParams {
  pacing: {
    realShownSinceAi: number;
    nextAiAfter: number;
    totalRealShown?: number;
    totalAiShown?: number;
  };
  allowAi: boolean;
  findRealMatch: () => Promise<PublicMatchResult | null>;
  findAiMatch: () => Promise<PublicMatchResult | null>;
}

export async function selectNextMatchWithPacing(
  params: PacingSelectionParams,
): Promise<{ match: PublicMatchResult | null; kind: 'real' | 'ai' | null }> {
  const totalShown =
    (params.pacing.totalRealShown ?? 0) + (params.pacing.totalAiShown ?? 0);
  const slot = totalShown % 5;
  // 5-card cycle: [Real, Real, AI, Real, AI] -> main priority is Real (3/5), with 2/5 AI.
  const isAiSlot = params.allowAi && (slot === 2 || slot === 4);

  if (isAiSlot) {
    const aiMatch = await params.findAiMatch();
    if (aiMatch) {
      return { match: aiMatch, kind: 'ai' };
    }
    const realFallback = await params.findRealMatch();
    if (realFallback) {
      return { match: realFallback, kind: 'real' };
    }
    return { match: null, kind: null };
  }

  const realMatch = await params.findRealMatch();
  if (realMatch) {
    return { match: realMatch, kind: 'real' };
  }

  if (params.allowAi) {
    const aiFallback = await params.findAiMatch();
    if (aiFallback) {
      return { match: aiFallback, kind: 'ai' };
    }
  }

  return { match: null, kind: null };
}
