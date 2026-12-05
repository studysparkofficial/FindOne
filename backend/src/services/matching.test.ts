import { describe, expect, it } from 'vitest';
import type { DiscoverableCandidate } from '../types/domain.js';
import { LocalExplanationProvider, LocalSemanticEmbeddingProvider } from './ai/providers.js';
import {
  computeWeightedMatchScore,
  cosineSimilarity,
  isAgeCompatible,
  rankAndExplainMatches,
  selectNextMatchWithPacing,
} from './matching.js';

function makeCandidate(overrides: Partial<DiscoverableCandidate> = {}): DiscoverableCandidate {
  return {
    userId: 'cand-1',
    firebaseUid: 'fb-cand-1',
    ageGroup: 'adult_18_plus',
    displayName: 'Elena',
    avatarUrl: null,
    avatarType: 'generated',
    goalsText: 'I want to become an AI engineer and build a startup.',
    experienceText: '2 years building TypeScript web applications.',
    interests: ['Artificial Intelligence', 'Startups'],
    connectionPreferences: ['A startup co-founder'],
    commitmentLevel: 'deep',
    availability: 'evenings',
    preferredLanguage: 'en',
    showOnlineStatus: true,
    embedding: null,
    ...overrides,
  };
}

describe('AI Matching Engine', () => {
  it('computes high cosine similarity for semantically aligned multilingual or similar goals', async () => {
    const embedder = new LocalSemanticEmbeddingProvider();
    const a = await embedder.embed('I want to become an AI engineer and launch a technology startup.');
    const b = await embedder.embed('Building a startup around artificial intelligence and machine learning engineering.');
    const c = await embedder.embed('Training for a marathon and baking sourdough bread.');

    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c));
  });

  it('re-normalizes weights gracefully when optional fields are missing', () => {
    const candidate = makeCandidate({
      interests: [],
      commitmentLevel: 'unspecified',
      availability: 'unspecified',
      experienceText: '',
    });

    const { score } = computeWeightedMatchScore(
      {
        goalsText: 'Build an AI startup',
        interests: [],
        commitmentLevel: 'unspecified',
        availability: 'unspecified',
      },
      candidate,
      0.8,
    );

    // Only goal weight (0.50) is active, so normalized weight = 1.0 -> score == 0.8
    expect(score).toBeCloseTo(0.8, 5);
  });

  it('enforces age-appropriate matching', () => {
    expect(isAgeCompatible('minor_13_17', 'adult_18_plus')).toBe(false);
    expect(isAgeCompatible('adult_18_plus', 'minor_13_17')).toBe(false);
    expect(isAgeCompatible('minor_13_17', 'minor_13_17')).toBe(true);
    expect(isAgeCompatible('adult_18_plus', 'adult_18_plus')).toBe(true);
  });

  it('excludes self, blocked/skipped users, and incompatible age groups, and grounds explanations', async () => {
    const embedder = new LocalSemanticEmbeddingProvider();
    const explainer = new LocalExplanationProvider();

    const candidates: DiscoverableCandidate[] = [
      makeCandidate({ userId: 'self-id', displayName: 'Self' }),
      makeCandidate({ userId: 'blocked-id', displayName: 'Blocked' }),
      makeCandidate({ userId: 'minor-id', ageGroup: 'minor_13_17', displayName: 'Minor' }),
      makeCandidate({
        userId: 'best-id',
        displayName: 'Maya',
        goalsText: 'Become an AI engineer and build an ethical startup.',
        interests: ['Artificial Intelligence', 'Startups'],
      }),
    ];

    const results = await rankAndExplainMatches({
      query: {
        userId: 'self-id',
        ageGroup: 'adult_18_plus',
        goalsText: 'I want to become an AI engineer and build my own startup.',
        interests: ['Artificial Intelligence', 'Startups'],
        connectionPreferences: ['A startup co-founder'],
      },
      candidates,
      excludedUserIds: new Set(['blocked-id']),
      embeddingProvider: embedder,
      explanationProvider: explainer,
      limit: 1,
    });

    expect(results).toHaveLength(1);
    expect(results[0].userId).toBe('best-id');
    expect(results[0].sharedInterests).toEqual(['Artificial Intelligence', 'Startups']);
    expect(results[0].whyConnect).toContain('Artificial Intelligence');
  });

  it('shows 2-3 real users before interleaving an AI user, with safe mutual fallbacks', async () => {
    const realMatch = {
      userId: 'real-1',
      displayName: 'Real User',
      avatarUrl: null,
      avatarType: 'generated' as const,
      goalsText: 'Build something real',
      experienceText: '',
      sharedInterests: [],
      interests: [],
      connectionPreferences: [],
      whyConnect: 'Real match',
    };
    const aiMatch = {
      ...realMatch,
      userId: 'ai-1',
      displayName: 'Ananya Sharma',
      whyConnect: 'AI match',
    };

    // Real turns (0, 1 < threshold 2) -> real user
    const first = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 0, nextAiAfter: 2 },
      allowAi: true,
      findRealMatch: async () => realMatch,
      findAiMatch: async () => aiMatch,
    });
    expect(first.kind).toBe('real');

    // Real streak hits threshold (2 >= 2) -> AI user
    const aiTurn = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 2, nextAiAfter: 2 },
      allowAi: true,
      findRealMatch: async () => realMatch,
      findAiMatch: async () => aiMatch,
    });
    expect(aiTurn.kind).toBe('ai');

    // AI turn when AI unavailable -> falls back to real user
    const aiUnavailableFallback = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 2, nextAiAfter: 2 },
      allowAi: true,
      findRealMatch: async () => realMatch,
      findAiMatch: async () => null,
    });
    expect(aiUnavailableFallback.kind).toBe('real');

    // Minor account (allowAi: false) -> never shows AI even if threshold passed or no real left
    const minorSafe = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 3, nextAiAfter: 2 },
      allowAi: false,
      findRealMatch: async () => null,
      findAiMatch: async () => aiMatch,
    });
    expect(minorSafe).toEqual({ match: null, kind: null });
  });
});
