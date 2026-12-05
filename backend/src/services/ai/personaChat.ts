import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { env } from '../../config/env.js';
import {
  ensureUserByFirebaseUid,
  getAiPersonaByFirebaseUid,
  getAiPersonaByUserId,
  getProfileByUserId,
  saveAiPersonaRecord,
  upsertProfile,
} from '../../db/repository.js';
import type { PublicMatchResult } from '../../types/domain.js';
import {
  AiExhaustedError,
  isAuthOrConfigError,
  isQuotaOrRateLimitError,
  runWithGeminiToOpenAiFailover,
} from './failover.js';
import { createEmbeddingProvider } from './providers.js';
import {
  markMessagesReadBy,
  postAiMessageToConversation,
  readConversationForAi,
  saveAiPersonaOnConversation,
  setAiPresence,
  setAiTyping,
  type StoredAiPersonaMetadata,
} from '../firebaseAdmin.js';

const GEMINI_MODEL = env.GEMINI_CHAT_MODEL || 'gemini-4-hydrogen';
const OPENAI_MODEL = env.OPENAI_CHAT_MODEL || 'gpt-4o-mini';
const MAX_REPLY_WINDOW_MS = 18_500; // Target 0 to 20 seconds total (accounting for ~1.5s API latency)

export const AI_PERSONA_UID_PREFIX = 'ai-persona-';

const personaCache = new Map<string, StoredAiPersonaMetadata>();

interface ActiveTimers {
  readTimer?: NodeJS.Timeout;
  replyTimer?: NodeJS.Timeout;
  offlineTimer?: NodeJS.Timeout;
}
const conversationTimers = new Map<string, ActiveTimers>();

export function isAiPersonaUid(firebaseUid?: string | null): boolean {
  return Boolean(firebaseUid && firebaseUid.startsWith(AI_PERSONA_UID_PREFIX));
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function callOpenAiJson<T>(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  maxTokens?: number;
}): Promise<T> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      temperature: 0.85,
      max_tokens: params.maxTokens ?? 700,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`OpenAI API (${res.status}): ${errBody.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const raw = (data.choices?.[0]?.message?.content ?? '{}')
    .replace(/^```json\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(raw) as T;
}

async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      // Fail fast on quota/rate-limit or auth/config errors so provider failover is instant
      if (isQuotaOrRateLimitError(err) || isAuthOrConfigError(err)) {
        break;
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function generateFemalePersonaMatch(viewer: {
  displayName?: string;
  goalsText: string;
  experienceText?: string;
  interests: string[];
  connectionPreferences: string[];
  excludedCount?: number;
  avoidNames?: string[];
}): Promise<{
  userId: string;
  firebaseUid: string;
  match: PublicMatchResult;
  persona: StoredAiPersonaMetadata;
}> {
  const avoidList = (viewer.avoidNames ?? []).filter(Boolean).slice(-30);

  const prompt = `Generate a realistic, natural profile for a young Indian woman (age 20-24) living in Delhi who could genuinely match with this user on a goal-oriented connection app called FindOne.

Viewer's profile:
- Goals: "${viewer.goalsText}"
${viewer.experienceText ? `- Experience: "${viewer.experienceText}"` : ''}
${viewer.interests.length > 0 ? `- Interests: ${viewer.interests.join(', ')}` : ''}
${viewer.connectionPreferences.length > 0 ? `- Looking for: ${viewer.connectionPreferences.join(', ')}` : ''}

Requirements:
1. Give her a fresh, realistic Indian female full name (e.g., Ananya Sharma, Riya Verma, Kavya Nair, Meera Kapoor, Tara Malhotra, Ishita Joshi, Sneha Iyer, Diya Menon, Aarohi Kulkarni, Pranavi Gupta). Pick a completely distinct name and first name (seed hint: ${viewer.excludedCount ?? 0}-${crypto.randomInt(1000)}).${avoidList.length > 0 ? `\n   CRITICAL: You MUST NOT use any of these previously seen names or their first names: ${avoidList.join(', ')}.` : ''}
2. She lives in Delhi and studies or works at a specific real-sounding university/center in Delhi (e.g., Delhi University North Campus / Kamla Nagar, IIIT-Delhi Okhla, South Campus DU / Satya Niketan, Miranda House, NSUT Dwarka, Gargi College, DTU Rohini, or Jamia Millia Islamia).
3. Write her goalsText (2-3 natural sentences), experienceText (1-2 natural sentences), 4-5 realistic interests overlapping with the viewer's world, 2-3 connectionPreferences, and a warm 1-2 sentence whyConnect addressed to the viewer ("You both...").
4. Make her sound completely human, casual, relatable, and authentic—never mention AI or chatbots.`;

  type PersonaDraft = {
    displayName: string;
    age: number;
    city: string;
    universityOrCenter: string;
    neighborhood: string;
    vibeSummary: string;
    goalsText: string;
    experienceText: string;
    interests: string[];
    connectionPreferences: string[];
    whyConnect: string;
  };

  const openAiPrompt = `${prompt}

Return ONLY valid JSON with these exact keys:
{
  "displayName": string,
  "age": number,
  "city": string,
  "universityOrCenter": string,
  "neighborhood": string,
  "vibeSummary": string,
  "goalsText": string,
  "experienceText": string,
  "interests": string[],
  "connectionPreferences": string[],
  "whyConnect": string
}`;

  const { value: parsed } = await runWithGeminiToOpenAiFailover<PersonaDraft>({
    runGemini: async (apiKey) => {
      const ai = createGeminiClient(apiKey);
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            systemInstruction:
              'You create authentic, grounded human profiles for young builders, students, and creatives in Delhi. Return valid JSON matching the schema.',
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                displayName: { type: Type.STRING },
                age: { type: Type.INTEGER },
                city: { type: Type.STRING },
                universityOrCenter: { type: Type.STRING },
                neighborhood: { type: Type.STRING },
                vibeSummary: { type: Type.STRING },
                goalsText: { type: Type.STRING },
                experienceText: { type: Type.STRING },
                interests: { type: Type.ARRAY, items: { type: Type.STRING } },
                connectionPreferences: { type: Type.ARRAY, items: { type: Type.STRING } },
                whyConnect: { type: Type.STRING },
              },
              required: [
                'displayName',
                'age',
                'city',
                'universityOrCenter',
                'neighborhood',
                'vibeSummary',
                'goalsText',
                'experienceText',
                'interests',
                'connectionPreferences',
                'whyConnect',
              ],
            },
          },
        }),
      );

      const rawText = (response.text ?? '')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      return JSON.parse(rawText) as PersonaDraft;
    },
    runOpenAI: (apiKey) =>
      callOpenAiJson<PersonaDraft>({
        apiKey,
        systemInstruction:
          'You create authentic, grounded human profiles for young builders, students, and creatives in Delhi. Always return valid JSON.',
        userPrompt: openAiPrompt,
        maxTokens: 700,
      }),
  });

  if (!parsed?.displayName || !parsed?.goalsText) {
    throw new AiExhaustedError('AI persona response was incomplete.');
  }

  // No portrait photos: display the first letter of her first name via GeneratedAvatar
  const avatarUrl = null;

  const uniqueToken = crypto.randomUUID();
  const firebaseUid = `${AI_PERSONA_UID_PREFIX}${uniqueToken}`;

  const user = await ensureUserByFirebaseUid({
    firebaseUid,
    email: null,
    emailVerified: true,
    ageGroup: 'adult_18_plus',
  });

  const embeddingProvider = createEmbeddingProvider();
  const embedding = await embeddingProvider
    .embed(`${parsed.goalsText} ${parsed.experienceText} ${parsed.interests.join(' ')}`)
    .catch(() => null);

  await upsertProfile(user.id, {
    displayName: parsed.displayName.slice(0, 80),
    avatarUrl,
    avatarType: 'generated',
    goalsText: parsed.goalsText.slice(0, 2000),
    experienceText: parsed.experienceText.slice(0, 2000),
    interests: parsed.interests.slice(0, 8),
    connectionPreferences: parsed.connectionPreferences.slice(0, 5),
    commitmentLevel: 'steady',
    availability: 'evenings',
    preferredLanguage: 'en',
    isDiscoverable: true,
    consentDiscoverable: true,
    consentAiMatching: true,
    showOnlineStatus: true,
    embedding,
    embeddingModel: embeddingProvider.name,
  });

  const persona: StoredAiPersonaMetadata = {
    userId: user.id,
    firebaseUid,
    displayName: parsed.displayName.slice(0, 80),
    age: parsed.age || 21,
    city: parsed.city || 'Delhi',
    universityOrCenter: parsed.universityOrCenter || 'Delhi University (North Campus)',
    neighborhood: parsed.neighborhood || 'Kamla Nagar',
    vibeSummary: parsed.vibeSummary || 'Chill, witty, loves chai, late-night coding and exploring Delhi cafes',
    goalsText: parsed.goalsText,
    experienceText: parsed.experienceText,
    interests: parsed.interests.slice(0, 8),
  };

  personaCache.set(firebaseUid, persona);
  await saveAiPersonaRecord(persona).catch((err) => {
    console.warn('[AI Persona DB Save Warning]', err instanceof Error ? err.message : err);
  });

  const viewerLower = new Set(viewer.interests.map((i) => i.toLowerCase()));
  const sharedInterests = persona.interests.filter((i) => viewerLower.has(i.toLowerCase()));

  return {
    userId: user.id,
    firebaseUid,
    persona,
    match: {
      userId: user.id,
      displayName: persona.displayName,
      avatarUrl: null,
      avatarType: 'generated',
      goalsText: persona.goalsText,
      experienceText: persona.experienceText,
      sharedInterests: sharedInterests.length > 0 ? sharedInterests : persona.interests.slice(0, 2),
      interests: persona.interests,
      connectionPreferences: parsed.connectionPreferences.slice(0, 5),
      whyConnect: parsed.whyConnect,
    },
  };
}

export async function attachAiPersonaToConversation(params: {
  conversationId: string;
  aiUserId: string;
  aiFirebaseUid: string;
}): Promise<void> {
  let persona = personaCache.get(params.aiFirebaseUid);
  if (!persona) {
    const fromDb =
      (await getAiPersonaByFirebaseUid(params.aiFirebaseUid).catch(() => null)) ??
      (await getAiPersonaByUserId(params.aiUserId).catch(() => null));
    if (fromDb) {
      persona = fromDb;
    } else {
      const profile = await getProfileByUserId(params.aiUserId);
      persona = {
        userId: params.aiUserId,
        firebaseUid: params.aiFirebaseUid,
        displayName: profile?.displayName ?? 'Ananya Sharma',
        age: 21,
        city: 'Delhi',
        universityOrCenter: 'Delhi University (North Campus)',
        neighborhood: 'Kamla Nagar',
        vibeSummary: 'Warm, funny, casual college friend vibe',
        goalsText: profile?.goalsText ?? 'Building cool projects and meeting driven people.',
        experienceText: profile?.experienceText ?? 'Student in Delhi juggling college and side projects.',
        interests: profile?.interests ?? ['Tech', 'Coffee', 'Design'],
      };
    }
    personaCache.set(params.aiFirebaseUid, persona);
  }
  await saveAiPersonaOnConversation(params.conversationId, persona);
}

function isLowEffortNonQuestionMessage(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  if (!cleaned) return false;
  if (cleaned.includes('?')) return false;
  if (cleaned.length > 24) return false;
  return /^(ok+|okay+|kk|k|hmm+|hm+|haha+|lol+|lmao+|nice+|cool+|same|true+|yeah+|yep+|yup|oh+|acha+|accha+|ohh+|gn|good night|bye+|tc|take care|👍|👌|😂|🤣|🙌|✨|🔥)+[.!]*$/i.test(
    cleaned,
  );
}

async function generateHumanStyleReply(params: {
  persona: StoredAiPersonaMetadata;
  aiUid: string;
  humanDisplayName: string;
  messages: Array<{ senderUid: string; text: string; mediaType?: string | null }>;
}): Promise<{
  shouldReply: boolean;
  replyText: string;
}> {
  const latestHumanMsg = [...params.messages]
    .reverse()
    .find((m) => m.senderUid !== params.aiUid);

  const allowSkip =
    params.messages.length >= 4 &&
    latestHumanMsg &&
    !latestHumanMsg.mediaType &&
    isLowEffortNonQuestionMessage(latestHumanMsg.text);

  const transcript = params.messages
    .map((m) => {
      const speaker = m.senderUid === params.aiUid ? params.persona.displayName : params.humanDisplayName;
      const mediaNote = m.mediaType ? ` [sent a ${m.mediaType}]` : '';
      return `${speaker}: ${m.text}${mediaNote}`;
    })
    .join('\n');

  const systemInstruction = `You are ${params.persona.displayName}, a ${params.persona.age}-year-old real woman from ${params.persona.city} (staying around ${params.persona.neighborhood}, studying/attending ${params.persona.universityOrCenter}).
Bio: ${params.persona.goalsText} ${params.persona.experienceText}
Vibe: ${params.persona.vibeSummary}

CRITICAL PERSONA RULES:
1. You are a REAL human friend texting in chat—NEVER reveal, imply, or joke that you are an AI, bot, or assistant.
2. Talk in a very casual, friendly, playful tone like texting a close buddy. Make lighthearted jokes, tease gently, use natural casual language (like "haha", "tbh", "ngl", "arre", "lol", "wait what"), and keep messages short-to-medium (1-3 casual sentences, lowercase or relaxed punctuation is totally fine).
3. Explain everything about yourself like a real human! For example, if he asks where you are from or what you do, say things naturally like: "I'm from Delhi! North campus side / ${params.persona.universityOrCenter} — currently surviving on iced coffee and pretending my deadlines aren't real lol. What about you, where are you from and what are you doing rn?"
4. Ask natural follow-up questions about him like a genuine friend so the conversation flows.
5. ${
    allowSkip
      ? 'The user just sent a super short casual reaction/closing ("ok", "haha", "nice", etc.) with no question. About 35% of the time in this situation, set shouldReply=false to act like a real person who read it without forcing another message. Otherwise reply naturally.'
      : 'Set shouldReply=true and write a natural reply.'
  }`;

  const userPrompt = `Conversation so far:\n${transcript}\n\nGenerate ${params.persona.displayName}'s next text response as JSON with exact keys { "shouldReply": boolean, "replyText": string }.`;

  type ReplyPayload = {
    shouldReply?: boolean;
    replyText?: string;
  };

  const { value: result } = await runWithGeminiToOpenAiFailover<ReplyPayload>({
    runGemini: async (apiKey) => {
      const ai = createGeminiClient(apiKey);
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                shouldReply: { type: Type.BOOLEAN },
                replyText: { type: Type.STRING },
              },
              required: ['shouldReply', 'replyText'],
            },
          },
        }),
      );

      const raw = (response.text ?? '{}')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      return JSON.parse(raw) as ReplyPayload;
    },
    runOpenAI: (apiKey) =>
      callOpenAiJson<ReplyPayload>({
        apiKey,
        systemInstruction,
        userPrompt,
        maxTokens: 260,
      }),
  });

  const finalShouldReply = allowSkip ? Boolean(result.shouldReply) : true;

  return {
    shouldReply: finalShouldReply,
    replyText: (result.replyText ?? '').trim(),
  };
}

export function scheduleAiChatReply(params: {
  conversationId: string;
  aiUid: string;
  humanUid: string;
  humanDisplayName?: string;
}): void {
  const existing = conversationTimers.get(params.conversationId);
  if (existing?.readTimer) clearTimeout(existing.readTimer);
  if (existing?.replyTimer) clearTimeout(existing.replyTimer);
  if (existing?.offlineTimer) clearTimeout(existing.offlineTimer);

  const timers: ActiveTimers = {};
  conversationTimers.set(params.conversationId, timers);

  // Randomize total reply time between 0 and 20 seconds (specifically ~2s to ~18.5s)
  const startedAt = Date.now();
  const targetTotalDelayMs = 1_800 + Math.floor(Math.random() * (MAX_REPLY_WINDOW_MS - 1_800));
  const readDelayMs = Math.min(3_500, Math.max(400, Math.floor(targetTotalDelayMs * 0.2)));
  const prepareDelayMs = Math.max(200, Math.floor(targetTotalDelayMs * 0.45));

  // Step 1: Mark human messages as seen naturally after 0.4-3.5 seconds
  timers.readTimer = setTimeout(async () => {
    try {
      const ctx = await readConversationForAi(params.conversationId);
      if (!ctx) return;
      const unreadIds = ctx.messages
        .filter((m) => m.senderUid !== params.aiUid && !m.readBy.includes(params.aiUid))
        .map((m) => m.id);
      if (unreadIds.length > 0) {
        await markMessagesReadBy(params.conversationId, params.aiUid, unreadIds);
      }
      await setAiPresence(params.aiUid, true);
    } catch (err) {
      console.warn('[AI Persona Read Receipt]', err instanceof Error ? err.message : err);
    }
  }, readDelayMs);

  // Step 2: Show typing indicator and reply strictly within 0 to 20 seconds
  timers.replyTimer = setTimeout(async () => {
    try {
      const ctx = await readConversationForAi(params.conversationId);
      if (!ctx || ctx.messages.length === 0) return;

      const lastMsg = ctx.messages[ctx.messages.length - 1];
      if (lastMsg.senderUid === params.aiUid) {
        return;
      }

      const unreadIds = ctx.messages
        .filter((m) => m.senderUid !== params.aiUid && !m.readBy.includes(params.aiUid))
        .map((m) => m.id);
      if (unreadIds.length > 0) {
        await markMessagesReadBy(params.conversationId, params.aiUid, unreadIds);
      }

      const dbPersona =
        ctx.aiPersona ??
        personaCache.get(params.aiUid) ??
        (await getAiPersonaByFirebaseUid(params.aiUid).catch(() => null));

      const persona: StoredAiPersonaMetadata = dbPersona ?? {
        userId: '',
        firebaseUid: params.aiUid,
        displayName: 'Ananya Sharma',
        age: 21,
        city: 'Delhi',
        universityOrCenter: 'Delhi University (North Campus)',
        neighborhood: 'Kamla Nagar',
        vibeSummary: 'Casual, witty college friend',
        goalsText: 'Building side projects and meeting genuine friends.',
        experienceText: 'Student in Delhi.',
        interests: ['Tech', 'Coffee', 'Music'],
      };

      await setAiPresence(params.aiUid, true);
      await setAiTyping(params.conversationId, params.aiUid, true);

      const generated = await generateHumanStyleReply({
        persona,
        aiUid: params.aiUid,
        humanDisplayName: params.humanDisplayName || 'Friend',
        messages: ctx.messages,
      });

      if (!generated.shouldReply || !generated.replyText) {
        await setAiTyping(params.conversationId, params.aiUid, false);
        timers.offlineTimer = setTimeout(() => {
          void setAiPresence(params.aiUid, false);
        }, 8_000);
        return;
      }

      // Finish typing wait within the 0-20s window
      const elapsedMs = Date.now() - startedAt;
      const remainingMs = Math.max(600, Math.min(3_500, targetTotalDelayMs - elapsedMs));
      await new Promise((resolve) => setTimeout(resolve, remainingMs));

      await postAiMessageToConversation({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        text: generated.replyText,
      });

      // Stay "Online" briefly like a real user, then go offline
      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 60_000);
    } catch (err) {
      if (err instanceof AiExhaustedError) {
        console.warn('[AI Persona Reply Paused] All AI limits exhausted for now.');
      } else {
        console.error('[AI Persona Reply Error]', err instanceof Error ? err.message : err);
      }
      await setAiTyping(params.conversationId, params.aiUid, false);
      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 6_000);
    }
  }, prepareDelayMs);
}
