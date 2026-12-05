import { env } from '../../config/env.js';

export class AiExhaustedError extends Error {
  constructor(message = 'All configured AI provider limits are currently reached.') {
    super(message);
    this.name = 'AiExhaustedError';
  }
}

const keyCooldowns = new Map<string, number>();

function splitApiKeys(...rawValues: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const raw of rawValues) {
    if (!raw) continue;
    const parts = raw
      .split(/[\r\n,;]+/)
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter((s) => s.length >= 8);
    for (const part of parts) {
      if (!seen.has(part)) {
        seen.add(part);
        keys.push(part);
      }
    }
  }
  return keys;
}

export function getGeminiApiKeys(): string[] {
  return splitApiKeys(
    process.env.GEMINI_API_KEY,
    env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEYS,
    env.GEMINI_API_KEYS,
  );
}

export function getOpenAiApiKeys(): string[] {
  return splitApiKeys(
    process.env.OPENAI_API_KEY,
    env.OPENAI_API_KEY,
    process.env.CHATGPT_API_KEY,
    env.CHATGPT_API_KEY,
    process.env.OPENAI_API_KEYS,
    env.OPENAI_API_KEYS,
  );
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /RESOURCE_EXHAUSTED|insufficient_quota|rate_limit_exceeded|exceeded your current quota|quota exceeded|too many requests|\b429\b/i.test(
    msg,
  );
}

export function isAuthOrConfigError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /API_KEY_INVALID|API key not valid|invalid_api_key|Incorrect API key|PERMISSION_DENIED|NOT_FOUND|\b401\b|\b403\b|\b404\b/i.test(
    msg,
  );
}

function parseRetryCooldownMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err);
  // Look for "retry in 42s" or "retry in 22h..." — cap cooldown at 15 minutes so key
  // auto-resumes promptly once limits reset.
  const secMatch = msg.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    const ms = Math.ceil(Number(secMatch[1]) * 1000);
    return Math.min(15 * 60_000, Math.max(30_000, ms));
  }
  if (/per day|free_tier_requests|insufficient_quota|\d+h\d+m/i.test(msg)) {
    return 15 * 60_000;
  }
  return 2 * 60_000;
}

function cooldownKey(provider: 'gemini' | 'openai', key: string): string {
  return `${provider}:${key.slice(0, 12)}:${key.length}`;
}

export function isKeyInCooldown(provider: 'gemini' | 'openai', key: string): boolean {
  const id = cooldownKey(provider, key);
  const until = keyCooldowns.get(id);
  if (!until) return false;
  if (Date.now() >= until) {
    keyCooldowns.delete(id);
    return false;
  }
  return true;
}

export function markKeyCooldown(provider: 'gemini' | 'openai', key: string, err: unknown): void {
  const id = cooldownKey(provider, key);
  if (isQuotaOrRateLimitError(err)) {
    keyCooldowns.set(id, Date.now() + parseRetryCooldownMs(err));
  } else if (isAuthOrConfigError(err)) {
    keyCooldowns.set(id, Date.now() + 5 * 60_000);
  }
}

export function resetAllAiCooldowns(): void {
  keyCooldowns.clear();
}

export interface FailoverResult<T> {
  value: T;
  provider: 'gemini' | 'openai';
}

export async function runWithGeminiToOpenAiFailover<T>(params: {
  runGemini: (apiKey: string) => Promise<T>;
  runOpenAI: (apiKey: string) => Promise<T>;
  prefer?: 'gemini-first' | 'openai-first';
}): Promise<FailoverResult<T>> {
  const prefer = params.prefer ?? 'gemini-first';
  const geminiKeys = getGeminiApiKeys();
  const openaiKeys = getOpenAiApiKeys();

  const tryGemini = async (): Promise<FailoverResult<T> | null> => {
    for (const key of geminiKeys) {
      if (isKeyInCooldown('gemini', key)) continue;
      try {
        const value = await params.runGemini(key);
        return { value, provider: 'gemini' };
      } catch (err) {
        markKeyCooldown('gemini', key, err);
        console.warn(
          '[AI Failover] Gemini key unavailable, trying next/fallback:',
          err instanceof Error ? err.message.slice(0, 160) : String(err),
        );
      }
    }
    return null;
  };

  const tryOpenAI = async (): Promise<FailoverResult<T> | null> => {
    for (const key of openaiKeys) {
      if (isKeyInCooldown('openai', key)) continue;
      try {
        const value = await params.runOpenAI(key);
        return { value, provider: 'openai' };
      } catch (err) {
        markKeyCooldown('openai', key, err);
        console.warn(
          '[AI Failover] ChatGPT/OpenAI key unavailable, trying next/fallback:',
          err instanceof Error ? err.message.slice(0, 160) : String(err),
        );
      }
    }
    return null;
  };

  if (prefer === 'openai-first') {
    const oa = await tryOpenAI();
    if (oa) return oa;
    const gm = await tryGemini();
    if (gm) return gm;
  } else {
    const gm = await tryGemini();
    if (gm) return gm;
    const oa = await tryOpenAI();
    if (oa) return oa;
  }

  throw new AiExhaustedError();
}
