import { env } from '../../config/env.js';

export const EMBEDDING_DIMENSION = 1536;

export interface EmbeddingProvider {
  readonly name: string;
  embed(text: string): Promise<number[]>;
}

export interface MatchExplanationInput {
  viewer: {
    displayName?: string;
    goalsText: string;
    experienceText?: string;
    interests: string[];
    connectionPreferences: string[];
    profilePrompts?: Array<{ question: string; answer: string }>;
  };
  candidate: {
    displayName: string;
    goalsText: string;
    experienceText?: string;
    interests: string[];
    connectionPreferences: string[];
    profilePrompts?: Array<{ question: string; answer: string }>;
  };
  sharedInterests: string[];
}

export interface ExplanationProvider {
  readonly name: string;
  explainMatch(input: MatchExplanationInput): Promise<string>;
  generateConversationStarters(input: MatchExplanationInput): Promise<string[]>;
}

function l2Normalize(vec: number[]): number[] {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i];
  }
  const denom = Math.sqrt(norm) || 1;
  return vec.map((v) => v / denom);
}

function padOrTruncate(vec: number[], targetDim = EMBEDDING_DIMENSION): number[] {
  if (vec.length === targetDim) return l2Normalize(vec);
  const out = new Array<number>(targetDim).fill(0);
  const len = Math.min(vec.length, targetDim);
  for (let i = 0; i < len; i++) {
    out[i] = vec[i];
  }
  return l2Normalize(out);
}

function fnv1aHash(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic local semantic embedding provider using weighted word tokens
 * and character n-grams projected into 1536 dimensions.
 * Used in development/tests when external AI keys are not configured.
 */
export class LocalSemanticEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'local-semantic-v1';

  async embed(text: string): Promise<number[]> {
    const vec = new Array<number>(EMBEDDING_DIMENSION).fill(0);
    const normalized = text.toLowerCase().normalize('NFKC');
    const tokens = normalized.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2);

    for (const token of tokens) {
      const idx = fnv1aHash(token) % EMBEDDING_DIMENSION;
      const sign = (fnv1aHash(token, 97) & 1) === 0 ? 1 : -1;
      vec[idx] += sign * 2.0;

      // Add character 3-grams for cross-morphological / multilingual resilience
      if (token.length >= 3) {
        for (let i = 0; i <= token.length - 3; i++) {
          const gram = token.slice(i, i + 3);
          const gIdx = fnv1aHash(gram, 5381) % EMBEDDING_DIMENSION;
          const gSign = (fnv1aHash(gram, 131) & 1) === 0 ? 1 : -1;
          vec[gIdx] += gSign * 0.6;
        }
      }
    }
    return l2Normalize(vec);
  }
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.name = `openai:${model}`;
  }

  async embed(text: string): Promise<number[]> {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: text.slice(0, 8000),
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI embedding error (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as { data: Array<{ embedding: number[] }> };
    return padOrTruncate(data.data[0].embedding);
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.name = `gemini:${model}`;
  }

  async embed(text: string): Promise<number[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:embedContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: { parts: [{ text: text.slice(0, 8000) }] },
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini embedding error (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as { embedding: { values: number[] } };
    return padOrTruncate(data.embedding.values);
  }
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'want', 'have', 'from', 'into',
  'about', 'your', 'someone', 'equally', 'who', 'are', 'you', 'will', 'would',
  'like', 'love', 'find', 'also', 'more', 'build', 'making', 'become', 'learning',
  'currently', 'working', 'years', 'year', 'para', 'con', 'una', 'que',
]);

function extractMeaningfulTerms(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .normalize('NFKC')
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 4 && !STOP_WORDS.has(w)),
    ),
  );
}

/**
 * Grounded local explanation generator. Strictly references only information
 * actually present in both profiles — never fabricates interests or facts.
 */
export class LocalExplanationProvider implements ExplanationProvider {
  readonly name = 'local-grounded-v1';

  async explainMatch(input: MatchExplanationInput): Promise<string> {
    const parts: string[] = [];

    if (input.sharedInterests.length > 0) {
      const listed = input.sharedInterests.slice(0, 3).join(', ');
      parts.push(`You both share an interest in ${listed}`);
    } else {
      const viewerTerms = new Set(extractMeaningfulTerms(input.viewer.goalsText));
      const candidateTerms = extractMeaningfulTerms(input.candidate.goalsText);
      const overlap = candidateTerms.filter((t) => viewerTerms.has(t)).slice(0, 3);
      if (overlap.length > 0) {
        parts.push(`Your ambitions both touch on ${overlap.join(', ')}`);
      }
    }

    const viewerPrefs = new Set(input.viewer.connectionPreferences.map((p) => p.toLowerCase()));
    const sharedPrefs = input.candidate.connectionPreferences.filter((p) =>
      viewerPrefs.has(p.toLowerCase()),
    );
    if (sharedPrefs.length > 0) {
      parts.push(`and you are both open to connecting with ${sharedPrefs[0].toLowerCase()}`);
    } else if (input.candidate.connectionPreferences.length > 0) {
      parts.push(
        `and ${input.candidate.displayName} is looking for ${input.candidate.connectionPreferences[0].toLowerCase()}`,
      );
    }

    if (parts.length === 0) {
      return `Your stated goals align closely with what ${input.candidate.displayName} is working toward right now.`;
    }

    return `${parts.join(' ')}.`.replace(/\s+\./g, '.');
  }

  async generateConversationStarters(input: MatchExplanationInput): Promise<string[]> {
    const starters: string[] = [];
    if (input.sharedInterests.length > 0) {
      starters.push(`What first drew you to ${input.sharedInterests[0]}?`);
    }
    starters.push(`What is the biggest goal you are currently working toward?`);
    if (input.candidate.experienceText && input.candidate.experienceText.trim().length > 0) {
      starters.push(`How has your journey so far shaped what you want to build next?`);
    }
    return starters.slice(0, 3);
  }
}

function formatPromptFacts(prompts?: Array<{ question: string; answer: string }>): string {
  if (!prompts || prompts.length === 0) return '';
  return prompts
    .slice(0, 2)
    .map((p) => `${p.question}: "${p.answer}"`)
    .join(' | ');
}

function buildStrictPrompt(input: MatchExplanationInput, mode: 'explain' | 'starters'): string {
  const shared = input.sharedInterests.length > 0 ? input.sharedInterests.join(', ') : 'None explicitly listed';
  const viewerPromptsText = formatPromptFacts(input.viewer.profilePrompts);
  const candidatePromptsText = formatPromptFacts(input.candidate.profilePrompts);
  const baseFacts = [
    `Person A goals: "${input.viewer.goalsText}"`,
    input.viewer.experienceText ? `Person A experience: "${input.viewer.experienceText}"` : '',
    input.viewer.interests.length ? `Person A interests: ${input.viewer.interests.join(', ')}` : '',
    input.viewer.connectionPreferences.length
      ? `Person A looking for: ${input.viewer.connectionPreferences.join(', ')}`
      : '',
    viewerPromptsText ? `Person A prompts: ${viewerPromptsText}` : '',
    `Person B (${input.candidate.displayName}) goals: "${input.candidate.goalsText}"`,
    input.candidate.experienceText ? `Person B experience: "${input.candidate.experienceText}"` : '',
    input.candidate.interests.length ? `Person B interests: ${input.candidate.interests.join(', ')}` : '',
    input.candidate.connectionPreferences.length
      ? `Person B looking for: ${input.candidate.connectionPreferences.join(', ')}`
      : '',
    candidatePromptsText ? `Person B prompts: ${candidatePromptsText}` : '',
    `Explicitly shared interests: ${shared}`,
  ]
    .filter(Boolean)
    .join('\n');

  if (mode === 'explain') {
    return `You are writing a warm, concise 1-2 sentence explanation for FindOne titled "Why you two might connect", addressed to Person A ("You both...").
STRICT RULE: Base your response ONLY on the facts provided below. Never invent, assume, or extrapolate any personal details, hobbies, or goals not explicitly stated. Do not mention compatibility percentages.

${baseFacts}`;
  }

  return `Generate 3 short, warm, natural conversation starter questions Person A could ask ${input.candidate.displayName}, based ONLY on the facts below. Return ONLY a JSON array of 3 strings. Never fabricate facts.

${baseFacts}`;
}

export class OpenAIExplanationProvider implements ExplanationProvider {
  readonly name: string;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.name = `openai:${model}`;
  }

  private async complete(prompt: string): Promise<string> {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.3,
        max_tokens: 180,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI chat error (${res.status})`);
    }
    const data = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    return data.choices[0]?.message?.content?.trim() ?? '';
  }

  async explainMatch(input: MatchExplanationInput): Promise<string> {
    return this.complete(buildStrictPrompt(input, 'explain'));
  }

  async generateConversationStarters(input: MatchExplanationInput): Promise<string[]> {
    const raw = await this.complete(buildStrictPrompt(input, 'starters'));
    try {
      const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim());
      if (Array.isArray(parsed)) {
        return parsed.filter((s): s is string => typeof s === 'string').slice(0, 3);
      }
    } catch {
      // Fallback to line splitting if model didn't emit strict JSON
    }
    return raw
      .split('\n')
      .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
  }
}

export class GeminiExplanationProvider implements ExplanationProvider {
  readonly name: string;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.name = `gemini:${model}`;
  }

  private async complete(prompt: string): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 200 },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini chat error (${res.status})`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  }

  async explainMatch(input: MatchExplanationInput): Promise<string> {
    return this.complete(buildStrictPrompt(input, 'explain'));
  }

  async generateConversationStarters(input: MatchExplanationInput): Promise<string[]> {
    const raw = await this.complete(buildStrictPrompt(input, 'starters'));
    try {
      const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim());
      if (Array.isArray(parsed)) {
        return parsed.filter((s): s is string => typeof s === 'string').slice(0, 3);
      }
    } catch {
      // Fallback
    }
    return raw
      .split('\n')
      .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
  }
}

export class FailoverEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  private readonly local = new LocalSemanticEmbeddingProvider();

  constructor(private readonly prefer: 'gemini-first' | 'openai-first') {
    this.name = prefer === 'openai-first' ? 'failover:openai-gemini-local' : 'failover:gemini-openai-local';
  }

  async embed(text: string): Promise<number[]> {
    const {
      runWithGeminiToOpenAiFailover,
      getGeminiApiKeys,
      getOpenAiApiKeys,
    } = await import('./failover.js');

    if (getGeminiApiKeys().length === 0 && getOpenAiApiKeys().length === 0) {
      return this.local.embed(text);
    }

    try {
      const res = await runWithGeminiToOpenAiFailover({
        prefer: this.prefer,
        runGemini: (key) =>
          new GeminiEmbeddingProvider(key, env.GEMINI_EMBEDDING_MODEL).embed(text),
        runOpenAI: (key) =>
          new OpenAIEmbeddingProvider(key, env.OPENAI_EMBEDDING_MODEL).embed(text),
      });
      return res.value;
    } catch {
      return this.local.embed(text);
    }
  }
}

export class FailoverExplanationProvider implements ExplanationProvider {
  readonly name: string;
  private readonly local = new LocalExplanationProvider();

  constructor(private readonly prefer: 'gemini-first' | 'openai-first') {
    this.name = prefer === 'openai-first' ? 'failover:openai-gemini-local' : 'failover:gemini-openai-local';
  }

  async explainMatch(input: MatchExplanationInput): Promise<string> {
    const {
      runWithGeminiToOpenAiFailover,
      getGeminiApiKeys,
      getOpenAiApiKeys,
    } = await import('./failover.js');

    if (getGeminiApiKeys().length === 0 && getOpenAiApiKeys().length === 0) {
      return this.local.explainMatch(input);
    }

    try {
      const res = await runWithGeminiToOpenAiFailover({
        prefer: this.prefer,
        runGemini: (key) =>
          new GeminiExplanationProvider(key, env.GEMINI_CHAT_MODEL).explainMatch(input),
        runOpenAI: (key) =>
          new OpenAIExplanationProvider(key, env.OPENAI_CHAT_MODEL).explainMatch(input),
      });
      return res.value || (await this.local.explainMatch(input));
    } catch {
      return this.local.explainMatch(input);
    }
  }

  async generateConversationStarters(input: MatchExplanationInput): Promise<string[]> {
    const {
      runWithGeminiToOpenAiFailover,
      getGeminiApiKeys,
      getOpenAiApiKeys,
    } = await import('./failover.js');

    if (getGeminiApiKeys().length === 0 && getOpenAiApiKeys().length === 0) {
      return this.local.generateConversationStarters(input);
    }

    try {
      const res = await runWithGeminiToOpenAiFailover({
        prefer: this.prefer,
        runGemini: (key) =>
          new GeminiExplanationProvider(
            key,
            env.GEMINI_CHAT_MODEL,
          ).generateConversationStarters(input),
        runOpenAI: (key) =>
          new OpenAIExplanationProvider(
            key,
            env.OPENAI_CHAT_MODEL,
          ).generateConversationStarters(input),
      });
      return res.value.length > 0
        ? res.value
        : this.local.generateConversationStarters(input);
    } catch {
      return this.local.generateConversationStarters(input);
    }
  }
}

export function createEmbeddingProvider(): EmbeddingProvider {
  if (env.AI_EMBEDDING_PROVIDER === 'openai') {
    return new FailoverEmbeddingProvider('openai-first');
  }
  if (env.AI_EMBEDDING_PROVIDER === 'gemini') {
    return new FailoverEmbeddingProvider('gemini-first');
  }
  return new LocalSemanticEmbeddingProvider();
}

export function createExplanationProvider(): ExplanationProvider {
  if (env.AI_EXPLANATION_PROVIDER === 'openai') {
    return new FailoverExplanationProvider('openai-first');
  }
  if (env.AI_EXPLANATION_PROVIDER === 'gemini') {
    return new FailoverExplanationProvider('gemini-first');
  }
  return new LocalExplanationProvider();
}
