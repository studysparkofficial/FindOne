import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { env } from '../../config/env.js';
import {
  claimDueAiChatSchedule,
  claimDueProactiveAiChat,
  ensureUserByFirebaseUid,
  getAiChatSchedule,
  getAiPersonaByFirebaseUid,
  getAiPersonaByUserId,
  getProfileByUserId,
  listDueAiChatSchedules,
  listDueProactiveAiChats,
  saveAiPersonaRecord,
  upsertAiChatSchedule,
  upsertProfile,
  type AiChatScheduleRecord,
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

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callOpenAiJson<T>(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<T> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(params.timeoutMs ?? 8_000),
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
      const response = await withTimeout(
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
        7_500,
        'Gemini persona generation',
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
        timeoutMs: 7_500,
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

const processingConversations = new Set<string>();
let schedulerInterval: NodeJS.Timeout | null = null;

function isLowEffortNonQuestionMessage(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  if (!cleaned) return false;
  if (cleaned.includes('?')) return false;
  if (cleaned.length > 24) return false;
  return /^(ok+|okay+|kk|k|hmm+|hm+|haha+|lol+|lmao+|nice+|cool+|same|true+|yeah+|yep+|yup|oh+|acha+|accha+|ohh+|gn|good night|bye+|tc|take care|👍|👌|😂|🤣|🙌|✨|🔥)+[.!]*$/i.test(
    cleaned,
  );
}

/**
 * Cleans LLM output so replies never look robotic:
 * - Strips parentheses (...), square brackets [...], curly braces {...}, and *roleplay* actions
 * - Replaces em-dashes and markdown formatting
 * - Trims overly long paragraphs down to 1-2 short natural texting sentences
 */
export function sanitizeHumanReplyText(raw: string): string {
  let text = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\*[^*\n]{1,60}\*/g, ' ')
    .replace(/[—–]/g, ', ')
    .replace(/--+/g, ', ')
    .replace(/[*_`#>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+([,!?])/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  // Trim overly long multi-sentence paragraphs to at most 1-2 short texting lines
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length > 2) {
    text = sentences[0].length >= 80 ? sentences[0] : `${sentences[0]} ${sentences[1]}`;
  } else if (sentences.length === 2 && sentences[0].length + sentences[1].length > 155) {
    text = sentences[0];
  }

  if (text.length > 165) {
    const sliced = text.slice(0, 165);
    const lastSpace = sliced.lastIndexOf(' ');
    text = (lastSpace > 70 ? sliced.slice(0, lastSpace) : sliced).replace(/[,;:\s]+$/, '');
  }

  return text.trim();
}

/**
 * Picks a realistic offline window:
 * - Half the time 1 to 2 hours
 * - Half the time 2 to 3 hours
 */
export function pickOfflineDurationMs(rand: () => number = Math.random): number {
  const twoToThreeHours = rand() >= 0.5;
  const minMinutes = twoToThreeHours ? 120 : 60;
  const maxMinutes = twoToThreeHours ? 180 : 120;
  const minutes = minMinutes + Math.floor(rand() * (maxMinutes - minMinutes));
  const extraSeconds = Math.floor(rand() * 60);
  return (minutes * 60 + extraSeconds) * 1000;
}

export function pickSessionReplyLimit(rand: () => number = Math.random): number {
  const options = [1, 2, 2, 3, 3, 4];
  const idx = Math.min(options.length - 1, Math.floor(rand() * options.length));
  return options[idx];
}

export function splitIntoHumanBubbles(
  text: string,
  rand: () => number = Math.random,
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (
    sentences.length === 2 &&
    sentences[0].length <= 60 &&
    sentences[1].length <= 60 &&
    rand() < 0.16
  ) {
    return [sentences[0], sentences[1]];
  }
  return [clean];
}

const IST_OFFSET_MS = 330 * 60 * 1000;

export function isQuietHoursIst(nowMs: number = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const hour = ist.getUTCHours();
  return hour >= 1 && hour < 7;
}

/**
 * Avoid sending unsolicited proactive check-ins during late night (1:00 AM - 7:00 AM IST).
 * Any scheduled check-in landing in that window shifts to ~08:05 - 09:15 AM IST that morning.
 */
export function deferOutOfQuietHours(
  targetMs: number,
  rand: () => number = Math.random,
): number {
  const istMs = targetMs + IST_OFFSET_MS;
  const ist = new Date(istMs);
  const hour = ist.getUTCHours();
  if (hour < 1 || hour >= 7) {
    return targetMs;
  }

  const morningMinutes = 8 * 60 + 5 + Math.floor(rand() * 70);
  const startOfIstDayMs = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate(),
    0,
    0,
    0,
    0,
  );
  return startOfIstDayMs + morningMinutes * 60_000 - IST_OFFSET_MS;
}

/**
 * Silent connection opener: 8 to 22 minutes after matching without an intro message.
 */
export function pickInitialProactiveDelayMs(rand: () => number = Math.random): number {
  const minutes = 8 + Math.floor(rand() * 14);
  const extraSeconds = Math.floor(rand() * 60);
  return (minutes * 60 + extraSeconds) * 1000;
}

/**
 * Conversational follow-up after pause:
 * - First check-in: 4 to 12 hours
 * - Second & final check-in: 8 to 18 hours
 */
export function pickFollowUpProactiveDelayMs(
  proactiveCount: number,
  rand: () => number = Math.random,
): number {
  if (proactiveCount <= 0) {
    const minutes = 4 * 60 + Math.floor(rand() * 8 * 60);
    return minutes * 60_000;
  }
  const minutes = 8 * 60 + Math.floor(rand() * 10 * 60);
  return minutes * 60_000;
}

export interface ScheduleDecision {
  status: 'available' | 'offline';
  offlineUntilIso: string | null;
  sessionRepliesSent: number;
  sessionReplyLimit: number;
  pendingReplyAtIso: string;
  returnedFromOffline: boolean;
  isOfflineDelay: boolean;
  delayMs: number;
  proactiveCount: 0;
  nextProactiveAtIso: null;
}

export function computeReplyScheduleDecision(params: {
  existing: AiChatScheduleRecord | null;
  nowMs?: number;
  rand?: () => number;
}): ScheduleDecision {
  const nowMs = params.nowMs ?? Date.now();
  const rand = params.rand ?? Math.random;
  const existing = params.existing;

  if (!existing) {
    const delayMs = 4_500 + Math.floor(rand() * 11_500);
    return {
      status: 'available',
      offlineUntilIso: null,
      sessionRepliesSent: 0,
      sessionReplyLimit: pickSessionReplyLimit(rand),
      pendingReplyAtIso: new Date(nowMs + delayMs).toISOString(),
      returnedFromOffline: false,
      isOfflineDelay: false,
      delayMs,
      proactiveCount: 0,
      nextProactiveAtIso: null,
    };
  }

  const offlineUntilMs = existing.offlineUntil ? new Date(existing.offlineUntil).getTime() : 0;
  if (existing.status === 'offline' && offlineUntilMs > nowMs) {
    const existingPendingMs = existing.pendingReplyAt
      ? new Date(existing.pendingReplyAt).getTime()
      : 0;
    const targetMs =
      existingPendingMs > nowMs
        ? existingPendingMs
        : offlineUntilMs + 15_000 + Math.floor(rand() * 75_000);
    return {
      status: 'offline',
      offlineUntilIso: existing.offlineUntil,
      sessionRepliesSent: existing.sessionRepliesSent,
      sessionReplyLimit: existing.sessionReplyLimit,
      pendingReplyAtIso: new Date(targetMs).toISOString(),
      returnedFromOffline: true,
      isOfflineDelay: true,
      delayMs: Math.max(1_000, targetMs - nowMs),
      proactiveCount: 0,
      nextProactiveAtIso: null,
    };
  }

  const wasOffline = existing.status === 'offline';
  const delayMs = 5_000 + Math.floor(rand() * 12_500);
  return {
    status: 'available',
    offlineUntilIso: null,
    sessionRepliesSent: wasOffline ? 0 : existing.sessionRepliesSent,
    sessionReplyLimit: wasOffline ? pickSessionReplyLimit(rand) : existing.sessionReplyLimit,
    pendingReplyAtIso: new Date(nowMs + delayMs).toISOString(),
    returnedFromOffline: wasOffline || existing.returnedFromOffline,
    isOfflineDelay: false,
    delayMs,
    proactiveCount: 0,
    nextProactiveAtIso: null,
  };
}

async function generateHumanStyleReply(params: {
  persona: StoredAiPersonaMetadata;
  aiUid: string;
  humanDisplayName: string;
  messages: Array<{ senderUid: string; text: string; mediaType?: string | null }>;
  returningFromOffline?: boolean;
  goingOfflineAfterThis?: boolean;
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
      const speaker =
        m.senderUid === params.aiUid ? params.persona.displayName : params.humanDisplayName;
      const mediaNote = m.mediaType ? ` sent a ${m.mediaType}` : '';
      return `${speaker}: ${m.text}${mediaNote}`;
    })
    .join('\n');

  const offlineHint = params.returningFromOffline
    ? '\n- You were away from your phone for a couple of hours and just saw their message now. You can optionally drop a super brief casual note like sorry just saw this or was stuck in class, then reply normally.'
    : '';
  const signOffHint = params.goingOfflineAfterThis
    ? '\n- You are about to get busy and go offline for a bit after this reply. Keep it short and natural, or optionally mention gotta go for a bit / ttyl.'
    : '';

  const systemInstruction = `You are ${params.persona.displayName}, a ${params.persona.age}-year-old real woman from ${params.persona.city}, living near ${params.persona.neighborhood} and going to ${params.persona.universityOrCenter}.
About you: ${params.persona.goalsText} ${params.persona.experienceText}
Personality: ${params.persona.vibeSummary}

STRICT TEXTING STYLE RULES:
1. You are a real person texting on a chat app. Never reveal, hint, or joke about being an AI or bot.
2. Keep every reply SHORT like real WhatsApp or Instagram DMs: 3 to 16 words most of the time, 1 short sentence or casual phrase. Only write 2 tiny sentences if answering a direct question. Never write paragraphs or long explanations.
3. NEVER use brackets or parentheses of any kind, NEVER use asterisks, NEVER use em-dashes, and NEVER use bullet lists.
4. Text naturally in a relaxed, lowercase or casual tone. Do not force a question at the end of every single reply; only ask something back when it genuinely fits, around half the time.
5. Share real-sounding everyday details naturally when asked, like north campus side, stuck with assignments, grabbing chai, etc.${offlineHint}${signOffHint}
6. ${
    allowSkip
      ? 'The user only sent a tiny casual reaction like ok, haha, or nice with no question. About 45% of the time, set shouldReply=false so it feels like a real person who just read it and moved on.'
      : 'Set shouldReply=true and write one short natural text.'
  }`;

  const userPrompt = `Conversation so far:\n${transcript}\n\nReply as ${params.persona.displayName} in JSON: { "shouldReply": boolean, "replyText": string }. Remember: very short text, zero brackets or parentheses.`;

  type ReplyPayload = {
    shouldReply?: boolean;
    replyText?: string;
  };

  const { value: result } = await runWithGeminiToOpenAiFailover<ReplyPayload>({
    runGemini: async (apiKey) => {
      const ai = createGeminiClient(apiKey);
      const response = await withTimeout(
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
        8_000,
        'Gemini chat reply',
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
        maxTokens: 120,
        timeoutMs: 8_000,
      }),
  });

  const finalShouldReply = allowSkip ? Boolean(result.shouldReply) : true;
  const cleanedText = sanitizeHumanReplyText(result.replyText ?? '');

  return {
    shouldReply: finalShouldReply && cleanedText.length > 0,
    replyText: cleanedText,
  };
}

async function generateProactiveCheckIn(params: {
  persona: StoredAiPersonaMetadata;
  aiUid: string;
  humanDisplayName: string;
  messages: Array<{ senderUid: string; text: string; mediaType?: string | null }>;
  proactiveNumber: number;
}): Promise<string> {
  const isSilentOpener = params.messages.length === 0;
  const transcript = params.messages
    .slice(-10)
    .map((m) => {
      const speaker =
        m.senderUid === params.aiUid ? params.persona.displayName : params.humanDisplayName;
      const mediaNote = m.mediaType ? ` sent a ${m.mediaType}` : '';
      return `${speaker}: ${m.text}${mediaNote}`;
    })
    .join('\n');

  const scenarioNote = isSilentOpener
    ? `You and ${params.humanDisplayName} just matched on FindOne a little while ago, and neither of you has messaged yet. Send a friendly, low-key first text (3 to 14 words) like saying hey and casually referencing one of your shared worlds (${params.persona.interests.slice(0, 3).join(', ') || 'college/projects'}).`
    : params.proactiveNumber === 1
      ? `The chat went quiet a few hours ago. Send ONE casual, warm check-in (4 to 15 words) that naturally picks up the last topic or asks how their day/project is going. Don't sound needy or pushy.`
      : `Send ONE brief, casual second note (4 to 14 words) like sharing a quick random thought about ${params.persona.interests[0] || 'coffee'} or college, with zero pressure to reply.`;

  const systemInstruction = `You are ${params.persona.displayName}, a ${params.persona.age}-year-old real woman from ${params.persona.city}, living near ${params.persona.neighborhood} and going to ${params.persona.universityOrCenter}.
About you: ${params.persona.goalsText}
Personality: ${params.persona.vibeSummary}

STRICT TEXTING STYLE RULES:
1. You are a real person texting on a chat app. Never reveal or hint at being an AI or bot.
2. Write ONE super short natural message (3 to 15 words).
3. NEVER use brackets or parentheses of any kind, NEVER use asterisks, NEVER use em-dashes, and NEVER use bullet lists.
4. Casual lowercase or relaxed human tone.`;

  const userPrompt = `${transcript ? `Recent chat:\n${transcript}\n\n` : ''}${scenarioNote}

Return JSON: { "messageText": string }`;

  type ProactivePayload = {
    messageText?: string;
  };

  const { value: result } = await runWithGeminiToOpenAiFailover<ProactivePayload>({
    runGemini: async (apiKey) => {
      const ai = createGeminiClient(apiKey);
      const response = await withTimeout(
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
                messageText: { type: Type.STRING },
              },
              required: ['messageText'],
            },
          },
        }),
        8_000,
        'Gemini proactive check-in',
      );
      const raw = (response.text ?? '{}')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      return JSON.parse(raw) as ProactivePayload;
    },
    runOpenAI: (apiKey) =>
      callOpenAiJson<ProactivePayload>({
        apiKey,
        systemInstruction,
        userPrompt,
        maxTokens: 100,
        timeoutMs: 8_000,
      }),
  });

  return sanitizeHumanReplyText(result.messageText ?? '');
}

async function resolvePersonaForConversation(
  ctx: NonNullable<Awaited<ReturnType<typeof readConversationForAi>>>,
  aiUid: string,
): Promise<StoredAiPersonaMetadata> {
  const dbPersona =
    ctx.aiPersona ??
    personaCache.get(aiUid) ??
    (await getAiPersonaByFirebaseUid(aiUid).catch(() => null));

  return (
    dbPersona ?? {
      userId: '',
      firebaseUid: aiUid,
      displayName: 'Ananya Sharma',
      age: 21,
      city: 'Delhi',
      universityOrCenter: 'Delhi University (North Campus)',
      neighborhood: 'Kamla Nagar',
      vibeSummary: 'Casual, witty college friend',
      goalsText: 'Building side projects and meeting genuine friends.',
      experienceText: 'Student in Delhi.',
      interests: ['Tech', 'Coffee', 'Music'],
    }
  );
}

async function executeScheduledAiReply(params: {
  conversationId: string;
  aiUid: string;
  humanUid: string;
  humanDisplayName: string;
  scheduleSnapshot?: AiChatScheduleRecord | null;
}): Promise<void> {
  if (processingConversations.has(params.conversationId)) return;
  processingConversations.add(params.conversationId);

  const timers = conversationTimers.get(params.conversationId) ?? {};
  conversationTimers.set(params.conversationId, timers);
  if (timers.offlineTimer) {
    clearTimeout(timers.offlineTimer);
    timers.offlineTimer = undefined;
  }

  try {
    const ctx = await readConversationForAi(params.conversationId);
    if (!ctx || ctx.messages.length === 0) return;

    const lastMsg = ctx.messages[ctx.messages.length - 1];
    if (lastMsg.senderUid === params.aiUid) {
      return;
    }

    const schedule =
      params.scheduleSnapshot ?? (await getAiChatSchedule(params.conversationId).catch(() => null));
    const wasOfflineReturn =
      Boolean(schedule?.returnedFromOffline) || schedule?.status === 'offline';
    const currentSent = wasOfflineReturn ? 0 : (schedule?.sessionRepliesSent ?? 0);
    const currentLimit = wasOfflineReturn
      ? pickSessionReplyLimit()
      : (schedule?.sessionReplyLimit ?? 3);
    const goingOfflineAfterThis = currentSent + 1 >= currentLimit;

    await setAiPresence(params.aiUid, true);

    const unreadIds = ctx.messages
      .filter((m) => m.senderUid !== params.aiUid && !m.readBy.includes(params.aiUid))
      .map((m) => m.id);
    if (unreadIds.length > 0) {
      await markMessagesReadBy(params.conversationId, params.aiUid, unreadIds);
    }

    const persona = await resolvePersonaForConversation(ctx, params.aiUid);

    await setAiTyping(params.conversationId, params.aiUid, true);

    const generated = await generateHumanStyleReply({
      persona,
      aiUid: params.aiUid,
      humanDisplayName: params.humanDisplayName || 'Friend',
      messages: ctx.messages,
      returningFromOffline: wasOfflineReturn,
      goingOfflineAfterThis,
    });

    const lastHumanMsgAt = schedule?.lastHumanMsgAt ?? new Date().toISOString();

    if (!generated.shouldReply || !generated.replyText) {
      await setAiTyping(params.conversationId, params.aiUid, false);
      const offlineDurationMs = goingOfflineAfterThis ? pickOfflineDurationMs() : 0;
      const offlineUntil = goingOfflineAfterThis
        ? new Date(Date.now() + offlineDurationMs).toISOString()
        : null;
      const followUpBaseMs =
        Date.now() + Math.max(offlineDurationMs + 60 * 60_000, pickFollowUpProactiveDelayMs(0));

      await upsertAiChatSchedule({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        humanDisplayName: params.humanDisplayName || 'Friend',
        status: goingOfflineAfterThis ? 'offline' : 'available',
        offlineUntil,
        sessionRepliesSent: goingOfflineAfterThis ? 0 : currentSent,
        sessionReplyLimit: goingOfflineAfterThis ? pickSessionReplyLimit() : currentLimit,
        pendingReplyAt: null,
        returnedFromOffline: false,
        proactiveCount: 0,
        nextProactiveAt: new Date(deferOutOfQuietHours(followUpBaseMs)).toISOString(),
        lastHumanMsgAt,
      }).catch(() => undefined);

      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 6_000);
      return;
    }

    const bubbles = splitIntoHumanBubbles(generated.replyText);
    const typingPauseMs = 1_100 + Math.floor(Math.random() * 1_900);
    await new Promise((resolve) => setTimeout(resolve, typingPauseMs));

    await postAiMessageToConversation({
      conversationId: params.conversationId,
      aiUid: params.aiUid,
      humanUid: params.humanUid,
      text: bubbles[0],
    });

    if (bubbles.length === 2) {
      await setAiTyping(params.conversationId, params.aiUid, true);
      await new Promise((resolve) => setTimeout(resolve, 950 + Math.floor(Math.random() * 650)));
      await postAiMessageToConversation({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        text: bubbles[1],
      });
    }

    if (goingOfflineAfterThis) {
      const offlineDurationMs = pickOfflineDurationMs();
      const offlineUntilMs = Date.now() + offlineDurationMs;
      const followUpMs = deferOutOfQuietHours(
        Math.max(offlineUntilMs + 60 * 60_000, Date.now() + pickFollowUpProactiveDelayMs(0)),
      );
      await upsertAiChatSchedule({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        humanDisplayName: params.humanDisplayName || 'Friend',
        status: 'offline',
        offlineUntil: new Date(offlineUntilMs).toISOString(),
        sessionRepliesSent: 0,
        sessionReplyLimit: pickSessionReplyLimit(),
        pendingReplyAt: null,
        returnedFromOffline: false,
        proactiveCount: 0,
        nextProactiveAt: new Date(followUpMs).toISOString(),
        lastHumanMsgAt,
      }).catch(() => undefined);

      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 8_000 + Math.floor(Math.random() * 7_000));
    } else {
      const followUpMs = deferOutOfQuietHours(Date.now() + pickFollowUpProactiveDelayMs(0));
      await upsertAiChatSchedule({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        humanDisplayName: params.humanDisplayName || 'Friend',
        status: 'available',
        offlineUntil: null,
        sessionRepliesSent: currentSent + 1,
        sessionReplyLimit: currentLimit,
        pendingReplyAt: null,
        returnedFromOffline: false,
        proactiveCount: 0,
        nextProactiveAt: new Date(followUpMs).toISOString(),
        lastHumanMsgAt,
      }).catch(() => undefined);

      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 35_000 + Math.floor(Math.random() * 20_000));
    }
  } catch (err) {
    if (err instanceof AiExhaustedError) {
      console.warn('[AI Persona Reply Paused] All AI limits exhausted for now.');
    } else {
      console.error('[AI Persona Reply Error]', err instanceof Error ? err.message : err);
    }
    await setAiTyping(params.conversationId, params.aiUid, false);
    timers.offlineTimer = setTimeout(() => {
      void setAiPresence(params.aiUid, false);
    }, 5_000);
  } finally {
    processingConversations.delete(params.conversationId);
  }
}

async function executeProactiveCheckIn(schedule: AiChatScheduleRecord): Promise<void> {
  if (processingConversations.has(schedule.conversationId)) return;
  processingConversations.add(schedule.conversationId);

  const timers = conversationTimers.get(schedule.conversationId) ?? {};
  conversationTimers.set(schedule.conversationId, timers);
  if (timers.offlineTimer) {
    clearTimeout(timers.offlineTimer);
    timers.offlineTimer = undefined;
  }

  try {
    // Do not send unsolicited overnight messages between 1 AM and 7 AM IST
    if (isQuietHoursIst(Date.now())) {
      await upsertAiChatSchedule({
        ...schedule,
        nextProactiveAt: new Date(deferOutOfQuietHours(Date.now())).toISOString(),
      }).catch(() => undefined);
      return;
    }

    const ctx = await readConversationForAi(schedule.conversationId);
    if (!ctx) return;

    // Count consecutive trailing messages sent by AI without a human response
    let trailingAiCount = 0;
    for (let i = ctx.messages.length - 1; i >= 0; i--) {
      if (ctx.messages[i].senderUid === schedule.aiUid) {
        trailingAiCount++;
      } else {
        break;
      }
    }

    // Strict cap: max 2 unreturned AI messages total before stopping completely
    if (trailingAiCount >= 2 || schedule.proactiveCount >= 2) {
      await upsertAiChatSchedule({
        ...schedule,
        nextProactiveAt: null,
      }).catch(() => undefined);
      return;
    }

    const persona = await resolvePersonaForConversation(ctx, schedule.aiUid);

    await setAiPresence(schedule.aiUid, true);

    const unreadIds = ctx.messages
      .filter((m) => m.senderUid !== schedule.aiUid && !m.readBy.includes(schedule.aiUid))
      .map((m) => m.id);
    if (unreadIds.length > 0) {
      await markMessagesReadBy(schedule.conversationId, schedule.aiUid, unreadIds);
    }

    await setAiTyping(schedule.conversationId, schedule.aiUid, true);

    let textToSend = '';
    const lastMsg = ctx.messages[ctx.messages.length - 1];
    if (lastMsg && lastMsg.senderUid !== schedule.aiUid) {
      const reply = await generateHumanStyleReply({
        persona,
        aiUid: schedule.aiUid,
        humanDisplayName: schedule.humanDisplayName || 'Friend',
        messages: ctx.messages,
        returningFromOffline: true,
      });
      textToSend = reply.replyText;
    } else {
      textToSend = await generateProactiveCheckIn({
        persona,
        aiUid: schedule.aiUid,
        humanDisplayName: schedule.humanDisplayName || 'Friend',
        messages: ctx.messages,
        proactiveNumber: schedule.proactiveCount + 1,
      });
    }

    if (!textToSend) {
      await setAiTyping(schedule.conversationId, schedule.aiUid, false);
      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(schedule.aiUid, false);
      }, 6_000);
      return;
    }

    await new Promise((resolve) =>
      setTimeout(resolve, 1_100 + Math.floor(Math.random() * 1_600)),
    );

    await postAiMessageToConversation({
      conversationId: schedule.conversationId,
      aiUid: schedule.aiUid,
      humanUid: schedule.humanUid,
      text: textToSend,
    });

    const newProactiveCount = schedule.proactiveCount + 1;
    // If this was a silent-connection opener (messages.length === 0) or the 1st follow-up,
    // allow at most one 2nd follow-up 8-18h later half the time, then stop completely.
    const scheduleSecondFollowUp = newProactiveCount === 1 && Math.random() < 0.5;
    const nextProactiveAt = scheduleSecondFollowUp
      ? new Date(
          deferOutOfQuietHours(Date.now() + pickFollowUpProactiveDelayMs(1)),
        ).toISOString()
      : null;

    await upsertAiChatSchedule({
      conversationId: schedule.conversationId,
      aiUid: schedule.aiUid,
      humanUid: schedule.humanUid,
      humanDisplayName: schedule.humanDisplayName || 'Friend',
      status: 'available',
      offlineUntil: null,
      sessionRepliesSent: 0,
      sessionReplyLimit: pickSessionReplyLimit(),
      pendingReplyAt: null,
      returnedFromOffline: false,
      proactiveCount: newProactiveCount,
      nextProactiveAt,
      lastHumanMsgAt: schedule.lastHumanMsgAt,
    }).catch(() => undefined);

    timers.offlineTimer = setTimeout(() => {
      void setAiPresence(schedule.aiUid, false);
    }, 12_000 + Math.floor(Math.random() * 13_000));
  } catch (err) {
    if (err instanceof AiExhaustedError) {
      console.warn('[AI Proactive Check-In Paused] All AI limits exhausted for now.');
    } else {
      console.error('[AI Proactive Check-In Error]', err instanceof Error ? err.message : err);
    }
    await setAiTyping(schedule.conversationId, schedule.aiUid, false);
    timers.offlineTimer = setTimeout(() => {
      void setAiPresence(schedule.aiUid, false);
    }, 5_000);
  } finally {
    processingConversations.delete(schedule.conversationId);
  }
}

export async function processDueAiReplies(): Promise<void> {
  const nowMs = Date.now();
  const due = await listDueAiChatSchedules(nowMs).catch(() => []);
  for (const item of due) {
    const claimed = await claimDueAiChatSchedule(item.conversationId, nowMs).catch(() => false);
    if (!claimed) continue;
    void executeScheduledAiReply({
      conversationId: item.conversationId,
      aiUid: item.aiUid,
      humanUid: item.humanUid,
      humanDisplayName: item.humanDisplayName,
      scheduleSnapshot: item,
    });
  }

  if (!isQuietHoursIst(nowMs)) {
    const dueProactive = await listDueProactiveAiChats(nowMs).catch(() => []);
    for (const item of dueProactive) {
      const claimed = await claimDueProactiveAiChat(item.conversationId, nowMs).catch(() => false);
      if (!claimed) continue;
      void executeProactiveCheckIn(item);
    }
  }
}

export function startAiChatScheduler(): void {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    void processDueAiReplies();
  }, 15_000);
  if (typeof schedulerInterval.unref === 'function') {
    schedulerInterval.unref();
  }
}

export function stopAiChatScheduler(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}

export async function scheduleInitialProactiveOpener(params: {
  conversationId: string;
  aiUid: string;
  humanUid: string;
  humanDisplayName?: string;
}): Promise<void> {
  const existing = await getAiChatSchedule(params.conversationId).catch(() => null);
  if (existing) return;

  const targetMs = deferOutOfQuietHours(Date.now() + pickInitialProactiveDelayMs());
  await upsertAiChatSchedule({
    conversationId: params.conversationId,
    aiUid: params.aiUid,
    humanUid: params.humanUid,
    humanDisplayName: params.humanDisplayName || 'Friend',
    status: 'available',
    offlineUntil: null,
    sessionRepliesSent: 0,
    sessionReplyLimit: pickSessionReplyLimit(),
    pendingReplyAt: null,
    returnedFromOffline: false,
    proactiveCount: 0,
    nextProactiveAt: new Date(targetMs).toISOString(),
    lastHumanMsgAt: null,
  }).catch(() => undefined);

  void setAiPresence(params.aiUid, false);
}

export async function scheduleAiChatReply(params: {
  conversationId: string;
  aiUid: string;
  humanUid: string;
  humanDisplayName?: string;
}): Promise<void> {
  const existingTimer = conversationTimers.get(params.conversationId);
  if (existingTimer?.readTimer) clearTimeout(existingTimer.readTimer);
  if (existingTimer?.replyTimer) clearTimeout(existingTimer.replyTimer);

  const timers: ActiveTimers = {
    offlineTimer: existingTimer?.offlineTimer,
  };
  conversationTimers.set(params.conversationId, timers);

  const nowMs = Date.now();
  const existingSchedule = await getAiChatSchedule(params.conversationId).catch(() => null);
  const decision = computeReplyScheduleDecision({ existing: existingSchedule, nowMs });

  const savedSchedule = await upsertAiChatSchedule({
    conversationId: params.conversationId,
    aiUid: params.aiUid,
    humanUid: params.humanUid,
    humanDisplayName: params.humanDisplayName || 'Friend',
    status: decision.status,
    offlineUntil: decision.offlineUntilIso,
    sessionRepliesSent: decision.sessionRepliesSent,
    sessionReplyLimit: decision.sessionReplyLimit,
    pendingReplyAt: decision.pendingReplyAtIso,
    returnedFromOffline: decision.returnedFromOffline,
    proactiveCount: 0,
    nextProactiveAt: null,
    lastHumanMsgAt: new Date(nowMs).toISOString(),
  }).catch(() => null);

  // If AI is in a 1-3 hour offline window, keep her offline (do NOT mark read yet) and answer later
  if (decision.isOfflineDelay) {
    if (timers.offlineTimer) {
      clearTimeout(timers.offlineTimer);
      timers.offlineTimer = undefined;
    }
    void setAiTyping(params.conversationId, params.aiUid, false);
    void setAiPresence(params.aiUid, false);
    return;
  }

  // She is active: read in 1-3.2s, debounce >= 3.2s so rapid back-to-back texts batch into 1 reply
  const targetTotalDelayMs = Math.min(MAX_REPLY_WINDOW_MS, Math.max(5_200, decision.delayMs));
  const readDelayMs = Math.min(3_200, Math.max(800, Math.floor(targetTotalDelayMs * 0.25)));
  const prepareDelayMs = Math.max(3_200, targetTotalDelayMs - 2_200);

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

  timers.replyTimer = setTimeout(async () => {
    const claimed = await claimDueAiChatSchedule(
      params.conversationId,
      Date.now() + 5_000,
    ).catch(() => true);
    if (!claimed) return;
    await executeScheduledAiReply({
      conversationId: params.conversationId,
      aiUid: params.aiUid,
      humanUid: params.humanUid,
      humanDisplayName: params.humanDisplayName || 'Friend',
      scheduleSnapshot: savedSchedule,
    });
  }, prepareDelayMs);
}
