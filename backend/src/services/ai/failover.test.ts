import { afterEach, describe, expect, it } from 'vitest';
import {
  AiExhaustedError,
  resetAllAiCooldowns,
  runWithGeminiToOpenAiFailover,
} from './failover.js';

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetAllAiCooldowns();
});

describe('AI Gemini -> ChatGPT Failover', () => {
  it('switches from Gemini to ChatGPT/OpenAI when Gemini returns RESOURCE_EXHAUSTED', async () => {
    process.env.GEMINI_API_KEY = 'gm-key-1';
    process.env.OPENAI_API_KEY = 'sk-openai-1';

    let geminiCalls = 0;
    let openAiCalls = 0;

    const result = await runWithGeminiToOpenAiFailover({
      runGemini: async () => {
        geminiCalls++;
        throw new Error(
          'Gemini API (RESOURCE_EXHAUSTED): Quota exceeded for metric generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20',
        );
      },
      runOpenAI: async (key) => {
        openAiCalls++;
        return `chatgpt-ok:${key}`;
      },
    });

    expect(geminiCalls).toBe(1);
    expect(openAiCalls).toBe(1);
    expect(result).toEqual({ value: 'chatgpt-ok:sk-openai-1', provider: 'openai' });

    // Next call skips the cooled-down Gemini key and uses OpenAI immediately
    const second = await runWithGeminiToOpenAiFailover({
      runGemini: async () => {
        geminiCalls++;
        return 'should-not-run-during-cooldown';
      },
      runOpenAI: async () => {
        openAiCalls++;
        return 'chatgpt-second';
      },
    });
    expect(geminiCalls).toBe(1);
    expect(openAiCalls).toBe(2);
    expect(second.provider).toBe('openai');
  });

  it('cycles through multiple ChatGPT keys when one hits rate limit', async () => {
    process.env.GEMINI_API_KEY = '';
    process.env.OPENAI_API_KEY = 'sk-key-1, sk-key-2';

    const result = await runWithGeminiToOpenAiFailover({
      runGemini: async () => 'gemini',
      runOpenAI: async (key) => {
        if (key === 'sk-key-1') {
          throw new Error('OpenAI API (429): rate_limit_exceeded');
        }
        return `used:${key}`;
      },
    });

    expect(result).toEqual({ value: 'used:sk-key-2', provider: 'openai' });
  });

  it('throws AiExhaustedError cleanly when both Gemini and ChatGPT are exhausted', async () => {
    process.env.GEMINI_API_KEY = 'gm-key-1';
    process.env.OPENAI_API_KEY = 'sk-key-1';

    await expect(
      runWithGeminiToOpenAiFailover({
        runGemini: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED');
        },
        runOpenAI: async () => {
          throw new Error('429 insufficient_quota');
        },
      }),
    ).rejects.toBeInstanceOf(AiExhaustedError);
  });

  it('resumes Gemini automatically once cooldown resets', async () => {
    process.env.GEMINI_API_KEY = 'gm-key-1';
    process.env.OPENAI_API_KEY = 'sk-key-1';

    await runWithGeminiToOpenAiFailover({
      runGemini: async () => {
        throw new Error('429 RESOURCE_EXHAUSTED');
      },
      runOpenAI: async () => 'fallback',
    });

    resetAllAiCooldowns();

    const recovered = await runWithGeminiToOpenAiFailover({
      runGemini: async () => 'gemini-recovered',
      runOpenAI: async () => 'fallback',
    });

    expect(recovered).toEqual({ value: 'gemini-recovered', provider: 'gemini' });
  });
});
