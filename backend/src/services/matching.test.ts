import { describe, expect, it } from 'vitest';
import type { DiscoverableCandidate } from '../types/domain.js';
import { sanitizeProfilePrompts } from '../utils/sanitize.js';
import {
  LocalExplanationProvider,
  LocalSemanticEmbeddingProvider,
} from './ai/providers.js';
import {
  buildProfileEmbeddingText,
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
    age: 24,
    ageGroup: 'adult_18_plus',
    gender: 'female',
    roleStatus: 'student',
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
    profilePrompts: [
      { question: 'Currently obsessed with...', answer: 'Voice-first productivity apps' },
    ],
    activeToday: true,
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

  it('excludes self, blocked/skipped users, and incompatible age groups, and propagates metadata', async () => {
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
        commitmentLevel: 'steady',
        availability: 'weekends',
        activeToday: true,
        profilePrompts: [{ question: 'Ask me about...', answer: 'Edge inference' }],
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
    expect(results[0].activeToday).toBe(true);
    expect(results[0].commitmentLevel).toBe('steady');
    expect(results[0].availability).toBe('weekends');
    expect(results[0].profilePrompts).toEqual([
      { question: 'Ask me about...', answer: 'Edge inference' },
    ]);
  });

  it('prioritizes real users (3/5) and mixes 2/5 AI users across a 5-card cycle with safe fallbacks', async () => {
    const realMatch = {
      userId: 'real-1',
      displayName: 'Real User',
      avatarUrl: null,
      avatarType: 'generated' as const,
      age: 23,
      gender: 'female' as const,
      roleStatus: 'student' as const,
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
      displayName: 'Aarav Mehta',
      gender: 'male' as const,
      whyConnect: 'AI match',
    };

    const kinds: Array<'real' | 'ai' | null> = [];
    for (let i = 0; i < 5; i++) {
      const res = await selectNextMatchWithPacing({
        pacing: { realShownSinceAi: 0, nextAiAfter: 2, totalRealShown: i, totalAiShown: 0 },
        allowAi: true,
        findRealMatch: async () => realMatch,
        findAiMatch: async () => aiMatch,
      });
      kinds.push(res.kind);
    }
    // Slots 0, 1, 3 = real (3/5), Slots 2, 4 = ai (2/5)
    expect(kinds).toEqual(['real', 'real', 'ai', 'real', 'ai']);

    // On an AI slot when AI is unavailable, falls back to real user
    const aiUnavailableFallback = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 2, nextAiAfter: 2, totalRealShown: 2, totalAiShown: 0 },
      allowAi: true,
      findRealMatch: async () => realMatch,
      findAiMatch: async () => null,
    });
    expect(aiUnavailableFallback.kind).toBe('real');

    // On a real slot when no unskipped real users remain, falls back to AI for adults
    const realExhaustedFallback = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 0, nextAiAfter: 2, totalRealShown: 0, totalAiShown: 0 },
      allowAi: true,
      findRealMatch: async () => null,
      findAiMatch: async () => aiMatch,
    });
    expect(realExhaustedFallback.kind).toBe('ai');

    // Minor account (allowAi: false) -> never shows AI on any slot
    const minorSafe = await selectNextMatchWithPacing({
      pacing: { realShownSinceAi: 2, nextAiAfter: 2, totalRealShown: 2, totalAiShown: 0 },
      allowAi: false,
      findRealMatch: async () => null,
      findAiMatch: async () => aiMatch,
    });
    expect(minorSafe).toEqual({ match: null, kind: null });
  });

  it('sanitizes profile prompts and includes them in embedding text', () => {
    const cleaned = sanitizeProfilePrompts([
      { question: 'Currently obsessed with...', answer: '  Systems design \u0007 ' },
      { question: 'currently obsessed with...', answer: 'Duplicate question' },
      { question: 'Empty answer', answer: '   ' },
      { question: 'Ask me about...', answer: 'React performance' },
      { question: 'Extra 3', answer: 'Chess' },
      { question: 'Extra 4 (capped)', answer: 'Ignored' },
    ]);

    expect(cleaned).toEqual([
      { question: 'Currently obsessed with...', answer: 'Systems design' },
      { question: 'Ask me about...', answer: 'React performance' },
      { question: 'Extra 3', answer: 'Chess' },
    ]);

    const embeddingInput = buildProfileEmbeddingText({
      goalsText: 'Launch a developer tool',
      interests: ['TypeScript'],
      profilePrompts: cleaned,
    });
    expect(embeddingInput).toContain('Currently obsessed with...: Systems design');
  });
});
