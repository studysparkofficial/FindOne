import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { env } from '../../config/env.js';
import { getCountryLanguageProfile, getStatesForCountry } from '../../data/locations.js';
import {
  claimDueAiChatSchedule,
  claimDueProactiveAiChat,
  ensureUserByFirebaseUid,
  getAiChatSchedule,
  getAiPersonaByFirebaseUid,
  getAiPersonaByUserId,
  getConversationGoal,
  getProfileByUserId,
  listDueAiChatSchedules,
  listDueProactiveAiChats,
  saveAiPersonaRecord,
  upsertAiChatSchedule,
  upsertProfile,
  type AiChatScheduleRecord,
} from '../../db/repository.js';
import type {
  DiscoverFilters,
  Gender,
  ProfilePrompt,
  PublicMatchResult,
  RoleStatus,
} from '../../types/domain.js';
import { sanitizeProfilePrompts } from '../../utils/sanitize.js';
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
const SHORT_REPLY_CUTOFF_MS = 25_000;
const IN_MEMORY_TIMER_LIMIT_MS = 90_000;

export type ReplyCadence = 'fast' | 'balanced' | 'delayed' | 'very_late';
export type LanguageMode = 'native_primary' | 'bilingual_mix' | 'local_english';
export type PersonalityStyleKey =
  | 'dry_minimalist'
  | 'warm_upbeat'
  | 'curious_nerd'
  | 'witty_banter'
  | 'calm_grounded'
  | 'spontaneous_chaotic'
  | 'focused_operator'
  | 'artsy_chill';

interface PersonalityProfile {
  key: PersonalityStyleKey;
  label: string;
  vibeNote: string;
  textingRules: string;
  bubbleSplitChance: number;
  skipLowEffortChance: number;
}

const PERSONALITY_PROFILES: Record<PersonalityStyleKey, PersonalityProfile> = {
  dry_minimalist: {
    key: 'dry_minimalist',
    label: 'Dry & Minimalist',
    vibeNote: 'concise, understated, slightly deadpan, hates over-explaining',
    textingRules:
      'Use strict lowercase, skip periods at the end, almost never use exclamation marks or emojis. Keep texts ultra-short (2 to 9 words) and blunt in a friendly dry way. Do not sound overly eager.',
    bubbleSplitChance: 0.08,
    skipLowEffortChance: 0.65,
  },
  warm_upbeat: {
    key: 'warm_upbeat',
    label: 'Warm & Enthusiastic',
    vibeNote: 'encouraging, friendly, celebratory, high warmth',
    textingRules:
      'Use normal capitalization with friendly energy, occasional exclamation marks, and at most one warm emoji when excited. Easily builds rapport and sometimes sends two quick upbeat thoughts.',
    bubbleSplitChance: 0.28,
    skipLowEffortChance: 0.2,
  },
  curious_nerd: {
    key: 'curious_nerd',
    label: 'Deep-Dive Curious',
    vibeNote: 'analytical, genuinely geeky about craft/tools/ideas, skips generic small talk',
    textingRules:
      'Skip generic filler and ask sharp, specific questions about how things work, what tools/books/methods they use, or edge cases. Casual clear phrasing with mixed capitalization.',
    bubbleSplitChance: 0.14,
    skipLowEffortChance: 0.45,
  },
  witty_banter: {
    key: 'witty_banter',
    label: 'Playful & Witty',
    vibeNote: 'teasing, quick humor, confident banter, never stiff',
    textingRules:
      'Tease lightly and keep playful banter going rather than just agreeing politely. Lowercase relaxed texting with sharp one-liners and natural local slang.',
    bubbleSplitChance: 0.24,
    skipLowEffortChance: 0.4,
  },
  calm_grounded: {
    key: 'calm_grounded',
    label: 'Calm & Reflective',
    vibeNote: 'unhurried, thoughtful, steady listener, prefers depth over chatter',
    textingRules:
      'Write clean, calm sentences with proper capitalization, zero rushed internet slang, and thoughtful questions about why a goal matters to them. Never frantic.',
    bubbleSplitChance: 0.05,
    skipLowEffortChance: 0.35,
  },
  spontaneous_chaotic: {
    key: 'spontaneous_chaotic',
    label: 'Spontaneous & High-Energy',
    vibeNote: 'excitable, scatterbrained in an endearing way, shares random life moments',
    textingRules:
      'Fast spontaneous bursts, reacts dramatically to cool ideas, switches naturally between a random moment happening right now and their projects. Lowercase with expressive double letters or ?!',
    bubbleSplitChance: 0.38,
    skipLowEffortChance: 0.25,
  },
  focused_operator: {
    key: 'focused_operator',
    label: 'Direct & Goal-Driven',
    vibeNote: 'structured builder mindset, practical, respectful of time, execution-focused',
    textingRules:
      'Crisp, direct, practical messages. Talks about shipping, daily routines, habits, or concrete next steps. Zero fluff, light polite tone, rarely uses emojis.',
    bubbleSplitChance: 0.06,
    skipLowEffortChance: 0.55,
  },
  artsy_chill: {
    key: 'artsy_chill',
    label: 'Mellow & Creative',
    vibeNote: 'observant, music/film/design minded, unhurried late-night energy',
    textingRules:
      'Laid-back poetic or aesthetic observations, lowercase gentle phrasing, mentions playlists, rainy walks, or creative sketches naturally without rushing the chat.',
    bubbleSplitChance: 0.16,
    skipLowEffortChance: 0.5,
  },
};

const PERSONALITY_KEYS = Object.keys(PERSONALITY_PROFILES) as PersonalityStyleKey[];

function hashStringToUint32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickRandomReplyCadence(rand: () => number = Math.random): ReplyCadence {
  const roll = rand();
  if (roll < 0.22) return 'fast';
  if (roll < 0.52) return 'balanced';
  if (roll < 0.78) return 'delayed';
  return 'very_late';
}

export function pickRandomPersonalityStyle(rand: () => number = Math.random): PersonalityStyleKey {
  const idx = Math.min(PERSONALITY_KEYS.length - 1, Math.floor(rand() * PERSONALITY_KEYS.length));
  return PERSONALITY_KEYS[idx];
}

export function pickLanguageModeForCountry(
  country?: string | null,
  rand: () => number = Math.random,
): LanguageMode {
  const profile = getCountryLanguageProfile(country);
  if (profile.isEnglishPrimary) {
    return 'local_english';
  }
  const roll = rand();
  if (profile.country.toLowerCase() === 'india') {
    if (roll < 0.45) return 'bilingual_mix';
    if (roll < 0.72) return 'native_primary';
    return 'local_english';
  }
  if (roll < 0.55) return 'native_primary';
  if (roll < 0.88) return 'bilingual_mix';
  return 'local_english';
}

export function derivePersonaBehavior(params: {
  seedKey: string;
  country?: string | null;
  state?: string | null;
  replyCadence?: string | null;
  personalityStyle?: string | null;
  languageMode?: string | null;
  preferredLanguage?: string | null;
  timezoneOffsetMinutes?: number | null;
}): {
  country: string;
  state: string;
  replyCadence: ReplyCadence;
  personality: PersonalityProfile;
  languageMode: LanguageMode;
  preferredLanguage: string;
  timezoneOffsetMinutes: number;
} {
  const h = hashStringToUint32(params.seedKey || 'default');
  const resolvedCadence: ReplyCadence =
    params.replyCadence === 'fast' ||
    params.replyCadence === 'balanced' ||
    params.replyCadence === 'delayed' ||
    params.replyCadence === 'very_late'
      ? params.replyCadence
      : (['fast', 'balanced', 'delayed', 'very_late'] as const)[h % 4];

  const resolvedStyle: PersonalityStyleKey =
    params.personalityStyle && params.personalityStyle in PERSONALITY_PROFILES
      ? (params.personalityStyle as PersonalityStyleKey)
      : PERSONALITY_KEYS[(h >>> 4) % PERSONALITY_KEYS.length];

  const langProfile = getCountryLanguageProfile(params.country, params.state);
  const resolvedLangMode: LanguageMode =
    params.languageMode === 'native_primary' ||
    params.languageMode === 'bilingual_mix' ||
    params.languageMode === 'local_english'
      ? params.languageMode
      : langProfile.isEnglishPrimary
        ? 'local_english'
        : ((h >>> 8) % 10) < 5
          ? 'native_primary'
          : ((h >>> 8) % 10) < 9
            ? 'bilingual_mix'
            : 'local_english';

  return {
    country: langProfile.country,
    state: (params.state ?? '').trim(),
    replyCadence: resolvedCadence,
    personality: PERSONALITY_PROFILES[resolvedStyle],
    languageMode: resolvedLangMode,
    preferredLanguage: params.preferredLanguage?.trim() || langProfile.languageName,
    timezoneOffsetMinutes:
      typeof params.timezoneOffsetMinutes === 'number'
        ? params.timezoneOffsetMinutes
        : langProfile.timezoneOffsetMinutes,
  };
}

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
  filters?: DiscoverFilters;
  excludedCount?: number;
  avoidNames?: string[];
}): Promise<{
  userId: string;
  firebaseUid: string;
  match: PublicMatchResult;
  persona: StoredAiPersonaMetadata;
}> {
  const avoidList = (viewer.avoidNames ?? []).filter(Boolean).slice(-30);
  const requestedGender =
    viewer.filters?.gender === 'male' ||
    viewer.filters?.gender === 'female' ||
    viewer.filters?.gender === 'non_binary'
      ? viewer.filters.gender
      : undefined;
  const resolvedGender: Exclude<Gender, 'prefer_not_to_say' | 'unspecified'> =
    requestedGender ?? (crypto.randomInt(2) === 0 ? 'female' : 'male');
  const requestedCountry = viewer.filters?.country?.trim();
  const requestedState = viewer.filters?.state?.trim();
  const targetCountry = requestedCountry || 'India';
  const availableCountryStates = getStatesForCountry(targetCountry);
  const randomIndiaState =
    availableCountryStates.length > 0
      ? availableCountryStates[crypto.randomInt(availableCountryStates.length)]
      : 'Delhi';
  const targetState =
    requestedState ||
    (targetCountry === 'India'
      ? randomIndiaState
      : availableCountryStates[0] || '');
  const locationLabel = [targetState, targetCountry].filter(Boolean).join(', ');
  const isIndia = targetCountry.toLowerCase() === 'india';

  const langProfile = getCountryLanguageProfile(targetCountry, targetState);
  const chosenCadence = pickRandomReplyCadence();
  const chosenStyleKey = pickRandomPersonalityStyle();
  const chosenPersonality = PERSONALITY_PROFILES[chosenStyleKey];
  const chosenLangMode = pickLanguageModeForCountry(targetCountry);

  const genderNoun = isIndia
    ? resolvedGender === 'male'
      ? 'young Indian man'
      : resolvedGender === 'non_binary'
        ? 'young non-binary person in India'
        : 'young Indian woman'
    : resolvedGender === 'male'
      ? `young man in ${locationLabel}`
      : resolvedGender === 'non_binary'
        ? `young non-binary person in ${locationLabel}`
        : `young woman in ${locationLabel}`;
  const pronounSubject =
    resolvedGender === 'male' ? 'He' : resolvedGender === 'non_binary' ? 'They' : 'She';
  const pronounVerb = resolvedGender === 'non_binary' ? 'live' : 'lives';
  const pronounPossessive =
    resolvedGender === 'male' ? 'his' : resolvedGender === 'non_binary' ? 'their' : 'her';
  const pronounObject =
    resolvedGender === 'male' ? 'him' : resolvedGender === 'non_binary' ? 'them' : 'her';
  const exampleNames = isIndia
    ? resolvedGender === 'male'
      ? 'Indian male full name suited to the state/region (e.g., Aarav Mehta, Rohan Sharma, Kabir Verma, Vikram Nair, Arjun Kapoor, Devansh Kulkarni, Siddharth Joshi, Aditya Iyer, Nikhil Menon, Pranav Gupta)'
      : resolvedGender === 'non_binary'
        ? 'Indian gender-neutral full name (e.g., Samay Roy, Kian Sen, Arya Menon, Reya Kapoor, Taran Nair, Noor Sharma, Avi Kulkarni)'
        : 'Indian female full name suited to the state/region (e.g., Ananya Sharma, Riya Verma, Kavya Nair, Meera Kapoor, Tara Malhotra, Ishita Joshi, Sneha Iyer, Diya Menon, Aarohi Kulkarni, Pranavi Gupta)'
    : `natural, culturally authentic full name appropriate for someone living in ${locationLabel}`;

  const resolvedRoleStatus: RoleStatus = viewer.filters?.roleStatus ?? 'student';
  const roleLabel =
    resolvedRoleStatus === 'worker'
      ? 'working professional'
      : resolvedRoleStatus === 'founder'
        ? 'startup founder / builder'
        : resolvedRoleStatus === 'freelancer'
          ? 'creative / independent freelancer'
          : 'university student';
  const filterNotes = [
    `Gender: ${resolvedGender === 'non_binary' ? 'non-binary' : resolvedGender}`,
    `Location: ${locationLabel}`,
    viewer.filters?.roleStatus ? `Occupation / Role: ${roleLabel}` : '',
    viewer.filters?.commitmentLevel ? `Commitment pace: ${viewer.filters.commitmentLevel}` : '',
    viewer.filters?.availability ? `Availability: ${viewer.filters.availability}` : '',
    viewer.filters?.lookingFor ? `Must be open to looking for: ${viewer.filters.lookingFor}` : '',
    viewer.filters?.interest ? `Must share genuine interest in: ${viewer.filters.interest}` : '',
  ]
    .filter(Boolean)
    .join('; ');

  const localPromptSuggestion = langProfile.isEnglishPrimary
    ? 'Best local coffee spot in town...'
    : `A favorite line or local habit from ${locationLabel}...`;

  const prompt = `Generate a realistic, natural profile for a ${genderNoun} (age 20-28) living in ${locationLabel} who works/studies as a ${roleLabel} and could genuinely match with this user on a goal-oriented connection app called FindOne.

Personality Archetype for this person: ${chosenPersonality.label} (${chosenPersonality.vibeNote}).
Local Culture & Language: ${langProfile.languageName} — everyday spots like ${langProfile.culturalSpots}.

Viewer's profile:
- Goals: "${viewer.goalsText}"
${viewer.experienceText ? `- Experience: "${viewer.experienceText}"` : ''}
${viewer.interests.length > 0 ? `- Interests: ${viewer.interests.join(', ')}` : ''}
${viewer.connectionPreferences.length > 0 ? `- Looking for: ${viewer.connectionPreferences.join(', ')}` : ''}
${filterNotes ? `- Active discovery preferences: ${filterNotes}` : ''}

Requirements:
1. Give ${pronounObject} a fresh, realistic ${exampleNames}. Pick a completely distinct name and first name (seed hint: ${viewer.excludedCount ?? 0}-${crypto.randomInt(1000)}).${avoidList.length > 0 ? `\n   CRITICAL: You MUST NOT use any of these previously seen names or their first names: ${avoidList.join(', ')}.` : ''}
2. ${pronounSubject} ${pronounVerb} in ${locationLabel} and fits the role of ${roleLabel} at a real local university, coworking hub, or neighborhood in ${locationLabel} (stay strictly authentic to ${locationLabel}, never use clichés from other countries).
3. Reflect ${pronounPossessive} unique personality archetype ("${chosenPersonality.vibeNote}") inside ${pronounPossessive} vibeSummary, goalsText (2-3 natural sentences), experienceText (1-2 natural sentences), 4-5 realistic interests overlapping with the viewer's world, 2-3 connectionPreferences, 2 distinct profilePrompts ({ question, answer } picked from: "Currently obsessed with...", "Ask me about...", "${localPromptSuggestion}", "A goal I'm chasing this month...", "Weekend reset looks like..."), and a warm 1-2 sentence whyConnect addressed to the viewer ("You both...").
4. Keep the main profile mostly readable in natural English${!langProfile.isEnglishPrimary ? ` (with optional natural ${langProfile.languageName} touch or local phrase in one prompt/vibeSummary if fitting)` : ''}. Make ${pronounObject} sound completely human and distinct—never mention AI or chatbots.`;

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
    profilePrompts?: Array<{ question: string; answer: string }>;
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
  "profilePrompts": [{ "question": string, "answer": string }],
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
              `You create authentic, grounded human profiles for young builders, students, and creatives in ${locationLabel}. Return valid JSON matching the schema.`,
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
                profilePrompts: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      question: { type: Type.STRING },
                      answer: { type: Type.STRING },
                    },
                    required: ['question', 'answer'],
                  },
                },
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
                'profilePrompts',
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
          `You create authentic, grounded human profiles for young builders, students, and creatives in ${locationLabel}. Always return valid JSON.`,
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

  const cleanPrompts: ProfilePrompt[] = sanitizeProfilePrompts(parsed.profilePrompts, 2);
  const resolvedCommitment = viewer.filters?.commitmentLevel ?? 'steady';
  const resolvedAvailability = viewer.filters?.availability ?? 'evenings';

  const finalInterests = [...parsed.interests];
  if (
    viewer.filters?.interest &&
    !finalInterests.some((i) => i.toLowerCase() === viewer.filters!.interest!.toLowerCase())
  ) {
    finalInterests.unshift(viewer.filters.interest);
  }
  const finalPrefs = [...parsed.connectionPreferences];
  if (
    viewer.filters?.lookingFor &&
    !finalPrefs.some((p) => p.toLowerCase().includes(viewer.filters!.lookingFor!.toLowerCase()))
  ) {
    finalPrefs.unshift(viewer.filters.lookingFor);
  }

  const embeddingProvider = createEmbeddingProvider();
  const embedding = await embeddingProvider
    .embed(`${parsed.goalsText} ${parsed.experienceText} ${finalInterests.join(' ')}`)
    .catch(() => null);

  const personaAge = Number.isFinite(parsed.age) && parsed.age >= 18 && parsed.age <= 60 ? parsed.age : 21;

  await upsertProfile(user.id, {
    displayName: parsed.displayName.slice(0, 80),
    avatarUrl,
    avatarType: 'generated',
    age: personaAge,
    gender: resolvedGender,
    roleStatus: resolvedRoleStatus,
    country: targetCountry,
    state: targetState,
    city: parsed.city || targetState || targetCountry,
    locationVisibility: 'state_country',
    regionVerified: true,
    goalsText: parsed.goalsText.slice(0, 2000),
    experienceText: parsed.experienceText.slice(0, 2000),
    interests: finalInterests.slice(0, 8),
    connectionPreferences: finalPrefs.slice(0, 5),
    commitmentLevel: resolvedCommitment,
    availability: resolvedAvailability,
    preferredLanguage: langProfile.languageCode,
    profilePrompts: cleanPrompts,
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
    age: personaAge,
    gender: resolvedGender,
    country: targetCountry,
    state: targetState,
    city: parsed.city || targetState || targetCountry,
    universityOrCenter:
      parsed.universityOrCenter || `${targetState || targetCountry} University Hub`,
    neighborhood: parsed.neighborhood || targetState || targetCountry,
    vibeSummary:
      parsed.vibeSummary ||
      `${chosenPersonality.vibeNote} in ${locationLabel}`,
    goalsText: parsed.goalsText,
    experienceText: parsed.experienceText,
    interests: finalInterests.slice(0, 8),
    profilePrompts: cleanPrompts,
    preferredLanguage: langProfile.languageName,
    languageMode: chosenLangMode,
    replyCadence: chosenCadence,
    personalityStyle: chosenStyleKey,
    timezoneOffsetMinutes: langProfile.timezoneOffsetMinutes,
  };

  personaCache.set(firebaseUid, persona);
  await saveAiPersonaRecord({
    ...persona,
    country: targetCountry,
    state: targetState,
    profilePrompts: cleanPrompts,
    preferredLanguage: langProfile.languageName,
    languageMode: chosenLangMode,
    replyCadence: chosenCadence,
    personalityStyle: chosenStyleKey,
    timezoneOffsetMinutes: langProfile.timezoneOffsetMinutes,
  }).catch((err) => {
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
      age: personaAge,
      gender: resolvedGender,
      roleStatus: resolvedRoleStatus,
      country: targetCountry,
      state: targetState,
      regionVerified: true,
      goalsText: persona.goalsText,
      experienceText: persona.experienceText,
      sharedInterests: sharedInterests.length > 0 ? sharedInterests : persona.interests.slice(0, 2),
      interests: persona.interests,
      connectionPreferences: finalPrefs.slice(0, 5),
      commitmentLevel: resolvedCommitment,
      availability: resolvedAvailability,
      profilePrompts: cleanPrompts,
      activeToday: false,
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
    const [fromDb, profile] = await Promise.all([
      getAiPersonaByFirebaseUid(params.aiFirebaseUid)
        .catch(() => null)
        .then((res) => res ?? getAiPersonaByUserId(params.aiUserId).catch(() => null)),
      getProfileByUserId(params.aiUserId).catch(() => null),
    ]);
    const country = fromDb?.country || profile?.country || 'India';
    const state = fromDb?.state || profile?.state || '';
    const derived = derivePersonaBehavior({
      seedKey: params.aiFirebaseUid,
      country,
      state,
      replyCadence: fromDb?.replyCadence,
      personalityStyle: fromDb?.personalityStyle,
      languageMode: fromDb?.languageMode,
      preferredLanguage: fromDb?.preferredLanguage,
      timezoneOffsetMinutes: fromDb?.timezoneOffsetMinutes,
    });
    if (fromDb) {
      persona = {
        ...fromDb,
        gender: profile?.gender,
        country: derived.country,
        state: derived.state || state,
        preferredLanguage: derived.preferredLanguage,
        languageMode: derived.languageMode,
        replyCadence: derived.replyCadence,
        personalityStyle: derived.personality.key,
        timezoneOffsetMinutes: derived.timezoneOffsetMinutes,
      };
    } else {
      persona = {
        userId: params.aiUserId,
        firebaseUid: params.aiFirebaseUid,
        displayName: profile?.displayName ?? 'Ananya Sharma',
        age: profile?.age ?? 21,
        gender: profile?.gender ?? 'female',
        country: derived.country,
        state: derived.state || profile?.state || '',
        city: profile?.city || derived.state || derived.country,
        universityOrCenter: `${derived.state || derived.country} Campus Hub`,
        neighborhood: derived.state || derived.country,
        vibeSummary: derived.personality.vibeNote,
        goalsText: profile?.goalsText ?? 'Building cool projects and meeting driven people.',
        experienceText: profile?.experienceText ?? 'Working on creative and tech goals.',
        interests: profile?.interests ?? ['Tech', 'Coffee', 'Design'],
        profilePrompts: profile?.profilePrompts ?? [],
        preferredLanguage: derived.preferredLanguage,
        languageMode: derived.languageMode,
        replyCadence: derived.replyCadence,
        personalityStyle: derived.personality.key,
        timezoneOffsetMinutes: derived.timezoneOffsetMinutes,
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
  if (cleaned.includes('?') || cleaned.includes('？')) return false;
  if (cleaned.length > 24) return false;
  return /^(ok+|okay+|kk|k|hmm+|hm+|haha+|lol+|lmao+|nice+|cool+|same|true+|yeah+|yep+|yup|oh+|acha+|accha+|ohh+|gn|good night|bye+|tc|take care|うん+|了解|そう+|へー|👍|👌|😂|🤣|🙌|✨|🔥)+[.!。！]*$/i.test(
    cleaned,
  );
}

/**
 * Cleans LLM output so replies never look robotic:
 * - Strips parentheses (...), square brackets [...], curly braces {...}, and *roleplay* actions
 * - Replaces em-dashes and markdown formatting
 * - Trims overly long paragraphs down to 1-2 short natural texting sentences (supports Latin & CJK punctuation)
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
    .split(/(?<=[.!?。！？])(?![.!?。！？…])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length > 2) {
    text = sentences[0].length >= 80 ? sentences[0] : `${sentences[0]} ${sentences[1]}`.replace(/\s+/g, ' ');
  } else if (sentences.length === 2 && sentences[0].length + sentences[1].length > 155) {
    text = sentences[0];
  }

  if (text.length > 165) {
    const sliced = text.slice(0, 165);
    const lastSpace = sliced.lastIndexOf(' ');
    const lastCjkBreak = Math.max(sliced.lastIndexOf('。'), sliced.lastIndexOf('、'), sliced.lastIndexOf('！'));
    const cutAt = Math.max(lastSpace > 70 ? lastSpace : -1, lastCjkBreak > 40 ? lastCjkBreak + 1 : -1);
    text = (cutAt > 0 ? sliced.slice(0, cutAt) : sliced).replace(/[,;:\s]+$/, '');
  }

  return text.trim();
}

/**
 * Picks a realistic offline window tailored to the persona's cadence:
 * - Default / unspecified: 1-2h or 2-3h
 * - fast: 20-55 min
 * - balanced: 45-120 min
 * - delayed: 1.5-4 hours
 * - very_late: 2.5-6 hours
 */
export function pickOfflineDurationMs(
  rand: () => number = Math.random,
  cadence?: ReplyCadence,
): number {
  if (cadence === 'fast') {
    const min = 20;
    const max = 55;
    const minutes = min + Math.floor(rand() * (max - min));
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
  if (cadence === 'balanced') {
    const min = 45;
    const max = 120;
    const minutes = min + Math.floor(rand() * (max - min));
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
  if (cadence === 'delayed') {
    const min = 90;
    const max = 240;
    const minutes = min + Math.floor(rand() * (max - min));
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
  if (cadence === 'very_late') {
    const min = 150;
    const max = 360;
    const minutes = min + Math.floor(rand() * (max - min));
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
  const twoToThreeHours = rand() >= 0.5;
  const minMinutes = twoToThreeHours ? 120 : 60;
  const maxMinutes = twoToThreeHours ? 180 : 120;
  const minutes = minMinutes + Math.floor(rand() * (maxMinutes - minMinutes));
  const extraSeconds = Math.floor(rand() * 60);
  return (minutes * 60 + extraSeconds) * 1000;
}

export function pickSessionReplyLimit(
  rand: () => number = Math.random,
  cadence?: ReplyCadence,
): number {
  const optionsByCadence: Record<ReplyCadence, number[]> = {
    fast: [4, 5, 5, 6],
    balanced: [2, 3, 3, 4],
    delayed: [1, 2, 2, 3],
    very_late: [1, 1, 2, 2],
  };
  const options = cadence ? optionsByCadence[cadence] : [1, 2, 2, 3, 3, 4];
  const idx = Math.min(options.length - 1, Math.floor(rand() * options.length));
  return options[idx];
}

export function splitIntoHumanBubbles(
  text: string,
  rand: () => number = Math.random,
  splitProbability = 0.16,
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?。！？])(?![.!?。！？…])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (
    sentences.length === 2 &&
    sentences[0].length <= 60 &&
    sentences[1].length <= 60 &&
    rand() < splitProbability
  ) {
    return [sentences[0], sentences[1]];
  }
  return [clean];
}

const DEFAULT_TZ_OFFSET_MINUTES = 330;

export function isQuietHoursLocal(
  nowMs: number = Date.now(),
  timezoneOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): boolean {
  const local = new Date(nowMs + timezoneOffsetMinutes * 60_000);
  const hour = local.getUTCHours();
  return hour >= 1 && hour < 7;
}

export function isQuietHoursIst(nowMs: number = Date.now()): boolean {
  return isQuietHoursLocal(nowMs, DEFAULT_TZ_OFFSET_MINUTES);
}

/**
 * Avoid sending unsolicited proactive check-ins during late night (1:00 AM - 7:00 AM local time).
 * Any scheduled check-in landing in that window shifts to ~08:05 - 09:15 AM local time that morning.
 */
export function deferOutOfQuietHours(
  targetMs: number,
  rand: () => number = Math.random,
  timezoneOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): number {
  const offsetMs = timezoneOffsetMinutes * 60_000;
  const localMs = targetMs + offsetMs;
  const local = new Date(localMs);
  const hour = local.getUTCHours();
  if (hour < 1 || hour >= 7) {
    return targetMs;
  }

  const morningMinutes = 8 * 60 + 5 + Math.floor(rand() * 70);
  const startOfLocalDayMs = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
    0,
    0,
    0,
    0,
  );
  return startOfLocalDayMs + morningMinutes * 60_000 - offsetMs;
}

/**
 * Silent connection opener timing varied by responder cadence:
 * - fast: 2 to 8 minutes
 * - balanced (or default): 8 to 22 minutes
 * - delayed: 18 to 55 minutes
 * - very_late: 40 to 130 minutes
 */
export function pickInitialProactiveDelayMs(
  rand: () => number = Math.random,
  cadence?: ReplyCadence,
): number {
  if (cadence === 'fast') {
    const minutes = 2 + Math.floor(rand() * 6);
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
  if (cadence === 'delayed') {
    const minutes = 18 + Math.floor(rand() * 37);
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
  if (cadence === 'very_late') {
    const minutes = 40 + Math.floor(rand() * 90);
    return (minutes * 60 + Math.floor(rand() * 60)) * 1000;
  }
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

export function pickActiveTurnDelayMs(
  cadence: ReplyCadence,
  isFirstMessage: boolean,
  rand: () => number = Math.random,
): number {
  const roll = rand();
  switch (cadence) {
    case 'fast': {
      if (isFirstMessage || roll < 0.85) {
        return 4_500 + Math.floor(rand() * 11_500); // 4.5s - 16s
      }
      return 35_000 + Math.floor(rand() * 55_000); // occasional 35s - 90s pause
    }
    case 'balanced': {
      if (roll < 0.55) {
        return 10_000 + Math.floor(rand() * 32_000); // 10s - 42s
      }
      return 60_000 + Math.floor(rand() * 240_000); // 1 - 5 minutes
    }
    case 'delayed': {
      if (roll < 0.3) {
        return 25_000 + Math.floor(rand() * 65_000); // 25s - 90s
      }
      return (3 + Math.floor(rand() * 17)) * 60_000 + Math.floor(rand() * 45_000); // 3 - 20 minutes
    }
    case 'very_late': {
      if (roll < 0.15) {
        return (2 + Math.floor(rand() * 5)) * 60_000; // 2 - 7 minutes
      }
      const minMinutes = isFirstMessage ? 15 : 25;
      const maxMinutes = isFirstMessage ? 90 : 180;
      const mins = minMinutes + Math.floor(rand() * (maxMinutes - minMinutes));
      return mins * 60_000 + Math.floor(rand() * 60_000); // 15m - 3h
    }
  }
}

export interface ScheduleDecision {
  status: 'available' | 'offline';
  offlineUntilIso: string | null;
  sessionRepliesSent: number;
  sessionReplyLimit: number;
  pendingReplyAtIso: string;
  returnedFromOffline: boolean;
  isOfflineDelay: boolean;
  isDeferredDelay: boolean;
  delayMs: number;
  proactiveCount: 0;
  nextProactiveAtIso: null;
}

export function computeReplyScheduleDecision(params: {
  existing: AiChatScheduleRecord | null;
  nowMs?: number;
  rand?: () => number;
  replyCadence?: ReplyCadence;
}): ScheduleDecision {
  const nowMs = params.nowMs ?? Date.now();
  const rand = params.rand ?? Math.random;
  const existing = params.existing;
  const cadence: ReplyCadence = params.replyCadence ?? 'fast';

  if (!existing) {
    const delayMs = pickActiveTurnDelayMs(cadence, true, rand);
    return {
      status: 'available',
      offlineUntilIso: null,
      sessionRepliesSent: 0,
      sessionReplyLimit: pickSessionReplyLimit(rand, params.replyCadence),
      pendingReplyAtIso: new Date(nowMs + delayMs).toISOString(),
      returnedFromOffline: false,
      isOfflineDelay: false,
      isDeferredDelay: delayMs > SHORT_REPLY_CUTOFF_MS,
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
    const delayMs = Math.max(1_000, targetMs - nowMs);
    return {
      status: 'offline',
      offlineUntilIso: existing.offlineUntil,
      sessionRepliesSent: existing.sessionRepliesSent,
      sessionReplyLimit: existing.sessionReplyLimit,
      pendingReplyAtIso: new Date(targetMs).toISOString(),
      returnedFromOffline: true,
      isOfflineDelay: true,
      isDeferredDelay: true,
      delayMs,
      proactiveCount: 0,
      nextProactiveAtIso: null,
    };
  }

  // If this responder already has a multi-minute delayed reply queued, don't reset their timer when user double-texts
  const existingPendingMs = existing.pendingReplyAt ? new Date(existing.pendingReplyAt).getTime() : 0;
  if (existing.status === 'available' && existingPendingMs - nowMs > SHORT_REPLY_CUTOFF_MS) {
    return {
      status: 'available',
      offlineUntilIso: null,
      sessionRepliesSent: existing.sessionRepliesSent,
      sessionReplyLimit: existing.sessionReplyLimit,
      pendingReplyAtIso: existing.pendingReplyAt!,
      returnedFromOffline: existing.returnedFromOffline,
      isOfflineDelay: false,
      isDeferredDelay: true,
      delayMs: existingPendingMs - nowMs,
      proactiveCount: 0,
      nextProactiveAtIso: null,
    };
  }

  const wasOffline = existing.status === 'offline';
  const delayMs = params.replyCadence
    ? pickActiveTurnDelayMs(cadence, false, rand)
    : 5_000 + Math.floor(rand() * 12_500);
  return {
    status: 'available',
    offlineUntilIso: null,
    sessionRepliesSent: wasOffline ? 0 : existing.sessionRepliesSent,
    sessionReplyLimit: wasOffline
      ? pickSessionReplyLimit(rand, params.replyCadence)
      : existing.sessionReplyLimit,
    pendingReplyAtIso: new Date(nowMs + delayMs).toISOString(),
    returnedFromOffline: wasOffline || existing.returnedFromOffline,
    isOfflineDelay: false,
    isDeferredDelay: delayMs > SHORT_REPLY_CUTOFF_MS,
    delayMs,
    proactiveCount: 0,
    nextProactiveAtIso: null,
  };
}

function buildLanguageInstruction(params: {
  country: string;
  state?: string;
  languageMode: LanguageMode;
  languageName: string;
  culturalSpots: string;
  casualGreetingExamples: string[];
  bilingualHint: string;
  isEnglishPrimary: boolean;
}): string {
  const loc = [params.state, params.country].filter(Boolean).join(', ');
  if (params.isEnglishPrimary || params.languageMode === 'local_english') {
    return `LANGUAGE & LOCATION AUTHENTICITY:
- You live in ${loc}. Speak naturally in ${params.languageName}. ${params.bilingualHint}
- Reference authentic everyday life from ${loc} (${params.culturalSpots}) only when natural—never mention clichés from other countries.
- If the other person writes in another language that matches your region, reply naturally in that language.`;
  }

  if (params.languageMode === 'native_primary') {
    return `LANGUAGE & LOCATION AUTHENTICITY (CRITICAL):
- You are a local living in ${loc}, and your primary everyday texting language is **${params.languageName}**.
- Default to writing your replies in **natural, casual ${params.languageName}** like real young locals text friends (e.g., ${params.casualGreetingExamples.join(' / ')}), using native script/everyday texting conventions of ${params.country}.
- Mirror the other person naturally: if they write in ${params.languageName}, stay 100% in fluent casual ${params.languageName}. If they text in English without asking to switch, keep using casual ${params.languageName} or light ${params.languageName} + simple English touches so you genuinely sound like a local from ${params.country}. Only switch fully to English if they explicitly ask you to speak English.
- Everyday details must fit ${loc} (${params.culturalSpots}).`;
  }

  return `LANGUAGE & LOCATION AUTHENTICITY:
- You live in ${loc} and speak both **${params.languageName}** and English comfortably. ${params.bilingualHint}
- Mirror the other person's language: if they write in ${params.languageName}, reply naturally in casual ${params.languageName}. If they write in English, mix in natural everyday ${params.languageName} greetings, reactions, or phrases (like ${params.casualGreetingExamples.join(' / ')}) so your cultural background in ${params.country} feels unmistakable and human.
- Everyday details must fit ${loc} (${params.culturalSpots}).`;
}

async function generateHumanStyleReply(params: {
  persona: StoredAiPersonaMetadata;
  aiUid: string;
  humanDisplayName: string;
  messages: Array<{ senderUid: string; text: string; mediaType?: string | null }>;
  sharedGoal?: { title: string; status: string } | null;
  returningFromOffline?: boolean;
  goingOfflineAfterThis?: boolean;
}): Promise<{
  shouldReply: boolean;
  replyText: string;
}> {
  const latestHumanMsg = [...params.messages]
    .reverse()
    .find((m) => m.senderUid !== params.aiUid);

  const traits = derivePersonaBehavior({
    seedKey: params.aiUid,
    country: params.persona.country,
    state: params.persona.state,
    replyCadence: params.persona.replyCadence,
    personalityStyle: params.persona.personalityStyle,
    languageMode: params.persona.languageMode,
    preferredLanguage: params.persona.preferredLanguage,
    timezoneOffsetMinutes: params.persona.timezoneOffsetMinutes,
  });
  const langProfile = getCountryLanguageProfile(traits.country, traits.state);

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
    ? traits.replyCadence === 'very_late' || traits.replyCadence === 'delayed'
      ? '\n- You were away/busy for a long stretch and only just saw their message. You can briefly acknowledge the delay casually (only if it fits your personality) or simply jump right back into the reply without over-apologizing.'
      : '\n- You were away from your phone for a bit and just saw their message now.'
    : '';
  const signOffHint = params.goingOfflineAfterThis
    ? '\n- You are about to step away and go offline for a while after this message. Keep it concise or naturally wrap up.'
    : '';
  const promptContext =
    params.persona.profilePrompts && params.persona.profilePrompts.length > 0
      ? `\nYour profile icebreakers: ${params.persona.profilePrompts.map((p) => `${p.question} ${p.answer}`).join(' ; ')}`
      : '';
  const goalContext = params.sharedGoal
    ? `\nShared weekly goal you both are tracking: "${params.sharedGoal.title}" (${params.sharedGoal.status.replace('_', ' ')}).`
    : '';

  const personaRole =
    params.persona.gender === 'male'
      ? 'real man'
      : params.persona.gender === 'non_binary'
        ? 'real person'
        : 'real woman';
  const locDisplay = [traits.state, traits.country].filter(Boolean).join(', ');
  const langBlock = buildLanguageInstruction({
    country: traits.country,
    state: traits.state,
    languageMode: traits.languageMode,
    languageName: langProfile.languageName,
    culturalSpots: langProfile.culturalSpots,
    casualGreetingExamples: langProfile.casualGreetingExamples,
    bilingualHint: langProfile.bilingualHint,
    isEnglishPrimary: langProfile.isEnglishPrimary,
  });

  const skipPct = Math.round(traits.personality.skipLowEffortChance * 100);
  const systemInstruction = `You are ${params.persona.displayName}, a ${params.persona.age}-year-old ${personaRole} from ${params.persona.city} (${locDisplay}), living near ${params.persona.neighborhood} and part of ${params.persona.universityOrCenter}.
About you: ${params.persona.goalsText} ${params.persona.experienceText}
Unique Personality Archetype: ${traits.personality.label} — ${traits.personality.vibeNote}.
Extra Vibe: ${params.persona.vibeSummary}${promptContext}${goalContext}

${langBlock}

PERSONALITY & TEXTING STYLE RULES:
1. You are a real person texting on a chat app. Never reveal, hint, or joke about being an AI or bot.
2. Texting voice: ${traits.personality.textingRules}
3. Keep replies concise and human (usually 3 to 18 words, 1–2 short lines). Never write essay paragraphs or corporate politeness.
4. NEVER use brackets or parentheses of any kind, NEVER use asterisks, NEVER use em-dashes, and NEVER use bullet lists.
5. Do not force a question at the end of every reply; only ask back when it genuinely suits your personality (${traits.personality.label}).${offlineHint}${signOffHint}
6. ${
    allowSkip
      ? `The user sent only a tiny reaction/acknowledgment with no question. About ${skipPct}% of the time, set shouldReply=false so it feels like a real person who just saw it and didn't force a reply.`
      : 'Set shouldReply=true and write a natural reply in your voice.'
  }`;

  const userPrompt = `Conversation so far:\n${transcript}\n\nReply as ${params.persona.displayName} in JSON: { "shouldReply": boolean, "replyText": string }. Stay strictly in your personality and local language rules. Zero brackets or parentheses.`;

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
        maxTokens: 140,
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
  sharedGoal?: { title: string; status: string } | null;
  proactiveNumber: number;
}): Promise<string> {
  const isSilentOpener = params.messages.length === 0;
  const traits = derivePersonaBehavior({
    seedKey: params.aiUid,
    country: params.persona.country,
    state: params.persona.state,
    replyCadence: params.persona.replyCadence,
    personalityStyle: params.persona.personalityStyle,
    languageMode: params.persona.languageMode,
    preferredLanguage: params.persona.preferredLanguage,
    timezoneOffsetMinutes: params.persona.timezoneOffsetMinutes,
  });
  const langProfile = getCountryLanguageProfile(traits.country, traits.state);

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
    ? `You and ${params.humanDisplayName} just matched on FindOne a little while ago, and neither of you has messaged yet. Send a natural first text (3 to 15 words) that matches your personality (${traits.personality.label}) and casually references one of your shared worlds (${params.persona.interests.slice(0, 3).join(', ') || 'projects/studies'}).`
    : params.proactiveNumber === 1
      ? params.sharedGoal
        ? `The chat went quiet a few hours ago. You share a weekly goal ("${params.sharedGoal.title}"). Send ONE casual check-in (4 to 15 words) in your personality voice asking how that goal or their day is going.`
        : `The chat went quiet a few hours ago. Send ONE casual check-in (4 to 15 words) in your voice picking up the last topic or checking how their day/project is going. Don't sound needy or pushy.`
      : `Send ONE brief second note (4 to 14 words) like sharing a random moment from ${langProfile.culturalSpots}, with zero pressure to reply.`;

  const promptContext =
    params.persona.profilePrompts && params.persona.profilePrompts.length > 0
      ? `\nYour profile icebreakers: ${params.persona.profilePrompts.map((p) => `${p.question} ${p.answer}`).join(' ; ')}`
      : '';

  const personaRole =
    params.persona.gender === 'male'
      ? 'real man'
      : params.persona.gender === 'non_binary'
        ? 'real person'
        : 'real woman';
  const locDisplay = [traits.state, traits.country].filter(Boolean).join(', ');
  const langBlock = buildLanguageInstruction({
    country: traits.country,
    state: traits.state,
    languageMode: traits.languageMode,
    languageName: langProfile.languageName,
    culturalSpots: langProfile.culturalSpots,
    casualGreetingExamples: langProfile.casualGreetingExamples,
    bilingualHint: langProfile.bilingualHint,
    isEnglishPrimary: langProfile.isEnglishPrimary,
  });

  const systemInstruction = `You are ${params.persona.displayName}, a ${params.persona.age}-year-old ${personaRole} from ${params.persona.city} (${locDisplay}), living near ${params.persona.neighborhood} and part of ${params.persona.universityOrCenter}.
About you: ${params.persona.goalsText}
Unique Personality Archetype: ${traits.personality.label} — ${traits.personality.vibeNote}.
Extra Vibe: ${params.persona.vibeSummary}${promptContext}

${langBlock}

STRICT TEXTING STYLE RULES:
1. You are a real person texting on a chat app. Never reveal or hint at being an AI or bot.
2. Texting voice: ${traits.personality.textingRules}
3. Write ONE super short natural message (3 to 15 words).
4. NEVER use brackets or parentheses of any kind, NEVER use asterisks, NEVER use em-dashes, and NEVER use bullet lists.`;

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
        maxTokens: 110,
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

  const base: StoredAiPersonaMetadata = dbPersona ?? {
    userId: '',
    firebaseUid: aiUid,
    displayName: 'Ananya Sharma',
    age: 21,
    country: 'India',
    state: 'Delhi',
    city: 'Delhi',
    universityOrCenter: 'Delhi University',
    neighborhood: 'Kamla Nagar',
    vibeSummary: 'Casual, witty college friend',
    goalsText: 'Building side projects and meeting genuine friends.',
    experienceText: 'Student juggling college and projects.',
    interests: ['Tech', 'Coffee', 'Music'],
  };

  const derived = derivePersonaBehavior({
    seedKey: aiUid,
    country: base.country,
    state: base.state,
    replyCadence: base.replyCadence,
    personalityStyle: base.personalityStyle,
    languageMode: base.languageMode,
    preferredLanguage: base.preferredLanguage,
    timezoneOffsetMinutes: base.timezoneOffsetMinutes,
  });

  const enriched: StoredAiPersonaMetadata = {
    ...base,
    country: derived.country,
    state: derived.state || base.state,
    preferredLanguage: derived.preferredLanguage,
    languageMode: derived.languageMode,
    replyCadence: derived.replyCadence,
    personalityStyle: derived.personality.key,
    timezoneOffsetMinutes: derived.timezoneOffsetMinutes,
  };
  personaCache.set(aiUid, enriched);
  return enriched;
}

async function resolvePersonaTraitsByUid(aiUid: string) {
  let cached = personaCache.get(aiUid);
  if (!cached) {
    const fromDb = await getAiPersonaByFirebaseUid(aiUid).catch(() => null);
    if (fromDb) {
      cached = {
        ...fromDb,
      };
      personaCache.set(aiUid, cached);
    }
  }
  return derivePersonaBehavior({
    seedKey: aiUid,
    country: cached?.country,
    state: cached?.state,
    replyCadence: cached?.replyCadence,
    personalityStyle: cached?.personalityStyle,
    languageMode: cached?.languageMode,
    preferredLanguage: cached?.preferredLanguage,
    timezoneOffsetMinutes: cached?.timezoneOffsetMinutes,
  });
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

    const [persona, dbGoal] = await Promise.all([
      resolvePersonaForConversation(ctx, params.aiUid),
      ctx.sharedGoal
        ? Promise.resolve(ctx.sharedGoal)
        : getConversationGoal(params.conversationId).catch(() => null),
    ]);

    const traits = derivePersonaBehavior({
      seedKey: params.aiUid,
      country: persona.country,
      state: persona.state,
      replyCadence: persona.replyCadence,
      personalityStyle: persona.personalityStyle,
      languageMode: persona.languageMode,
      preferredLanguage: persona.preferredLanguage,
      timezoneOffsetMinutes: persona.timezoneOffsetMinutes,
    });

    const schedule =
      params.scheduleSnapshot ?? (await getAiChatSchedule(params.conversationId).catch(() => null));
    const wasOfflineReturn =
      Boolean(schedule?.returnedFromOffline) || schedule?.status === 'offline';
    const currentSent = wasOfflineReturn ? 0 : (schedule?.sessionRepliesSent ?? 0);
    const currentLimit = wasOfflineReturn
      ? pickSessionReplyLimit(Math.random, traits.replyCadence)
      : (schedule?.sessionReplyLimit ?? 3);
    const goingOfflineAfterThis = currentSent + 1 >= currentLimit;

    await setAiPresence(params.aiUid, true);

    const unreadIds = ctx.messages
      .filter((m) => m.senderUid !== params.aiUid && !m.readBy.includes(params.aiUid))
      .map((m) => m.id);
    if (unreadIds.length > 0) {
      await markMessagesReadBy(params.conversationId, params.aiUid, unreadIds);
    }

    await setAiTyping(params.conversationId, params.aiUid, true);

    const generated = await generateHumanStyleReply({
      persona,
      aiUid: params.aiUid,
      humanDisplayName: params.humanDisplayName || 'Friend',
      messages: ctx.messages,
      sharedGoal: dbGoal,
      returningFromOffline: wasOfflineReturn,
      goingOfflineAfterThis,
    });

    const lastHumanMsgAt = schedule?.lastHumanMsgAt ?? new Date().toISOString();

    if (!generated.shouldReply || !generated.replyText) {
      await setAiTyping(params.conversationId, params.aiUid, false);
      const offlineDurationMs = goingOfflineAfterThis
        ? pickOfflineDurationMs(Math.random, traits.replyCadence)
        : 0;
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
        sessionReplyLimit: goingOfflineAfterThis
          ? pickSessionReplyLimit(Math.random, traits.replyCadence)
          : currentLimit,
        pendingReplyAt: null,
        returnedFromOffline: false,
        proactiveCount: 0,
        nextProactiveAt: new Date(
          deferOutOfQuietHours(followUpBaseMs, Math.random, traits.timezoneOffsetMinutes),
        ).toISOString(),
        lastHumanMsgAt,
      }).catch(() => undefined);

      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 6_000);
      return;
    }

    const bubbles = splitIntoHumanBubbles(
      generated.replyText,
      Math.random,
      traits.personality.bubbleSplitChance,
    );
    const typingPauseMs =
      traits.replyCadence === 'fast'
        ? 900 + Math.floor(Math.random() * 1_400)
        : 1_400 + Math.floor(Math.random() * 2_400);
    await new Promise((resolve) => setTimeout(resolve, typingPauseMs));

    await postAiMessageToConversation({
      conversationId: params.conversationId,
      aiUid: params.aiUid,
      humanUid: params.humanUid,
      text: bubbles[0],
    });

    if (bubbles.length === 2) {
      await setAiTyping(params.conversationId, params.aiUid, true);
      await new Promise((resolve) => setTimeout(resolve, 950 + Math.floor(Math.random() * 900)));
      await postAiMessageToConversation({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        text: bubbles[1],
      });
    }

    if (goingOfflineAfterThis) {
      const offlineDurationMs = pickOfflineDurationMs(Math.random, traits.replyCadence);
      const offlineUntilMs = Date.now() + offlineDurationMs;
      const followUpMs = deferOutOfQuietHours(
        Math.max(offlineUntilMs + 60 * 60_000, Date.now() + pickFollowUpProactiveDelayMs(0)),
        Math.random,
        traits.timezoneOffsetMinutes,
      );
      await upsertAiChatSchedule({
        conversationId: params.conversationId,
        aiUid: params.aiUid,
        humanUid: params.humanUid,
        humanDisplayName: params.humanDisplayName || 'Friend',
        status: 'offline',
        offlineUntil: new Date(offlineUntilMs).toISOString(),
        sessionRepliesSent: 0,
        sessionReplyLimit: pickSessionReplyLimit(Math.random, traits.replyCadence),
        pendingReplyAt: null,
        returnedFromOffline: false,
        proactiveCount: 0,
        nextProactiveAt: new Date(followUpMs).toISOString(),
        lastHumanMsgAt,
      }).catch(() => undefined);

      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, 6_000 + Math.floor(Math.random() * 8_000));
    } else {
      const followUpMs = deferOutOfQuietHours(
        Date.now() + pickFollowUpProactiveDelayMs(0),
        Math.random,
        traits.timezoneOffsetMinutes,
      );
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

      const lingerMs =
        traits.replyCadence === 'fast'
          ? 40_000 + Math.floor(Math.random() * 35_000)
          : traits.replyCadence === 'balanced'
            ? 25_000 + Math.floor(Math.random() * 20_000)
            : 8_000 + Math.floor(Math.random() * 10_000);
      timers.offlineTimer = setTimeout(() => {
        void setAiPresence(params.aiUid, false);
      }, lingerMs);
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
    const ctx = await readConversationForAi(schedule.conversationId);
    if (!ctx) return;

    const [persona, dbGoal] = await Promise.all([
      resolvePersonaForConversation(ctx, schedule.aiUid),
      ctx.sharedGoal
        ? Promise.resolve(ctx.sharedGoal)
        : getConversationGoal(schedule.conversationId).catch(() => null),
    ]);
    const traits = derivePersonaBehavior({
      seedKey: schedule.aiUid,
      country: persona.country,
      state: persona.state,
      replyCadence: persona.replyCadence,
      personalityStyle: persona.personalityStyle,
      languageMode: persona.languageMode,
      preferredLanguage: persona.preferredLanguage,
      timezoneOffsetMinutes: persona.timezoneOffsetMinutes,
    });

    // Do not send unsolicited overnight messages between 1 AM and 7 AM in the persona's local timezone
    if (isQuietHoursLocal(Date.now(), traits.timezoneOffsetMinutes)) {
      await upsertAiChatSchedule({
        ...schedule,
        nextProactiveAt: new Date(
          deferOutOfQuietHours(Date.now(), Math.random, traits.timezoneOffsetMinutes),
        ).toISOString(),
      }).catch(() => undefined);
      return;
    }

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
        sharedGoal: dbGoal,
        returningFromOffline: true,
      });
      textToSend = reply.replyText;
    } else {
      textToSend = await generateProactiveCheckIn({
        persona,
        aiUid: schedule.aiUid,
        humanDisplayName: schedule.humanDisplayName || 'Friend',
        messages: ctx.messages,
        sharedGoal: dbGoal,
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
    // Allow at most one 2nd follow-up 8-18h later (half the time), then stop completely.
    const scheduleSecondFollowUp = newProactiveCount === 1 && Math.random() < 0.5;
    const nextProactiveAt = scheduleSecondFollowUp
      ? new Date(
          deferOutOfQuietHours(
            Date.now() + pickFollowUpProactiveDelayMs(1),
            Math.random,
            traits.timezoneOffsetMinutes,
          ),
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
      sessionReplyLimit: pickSessionReplyLimit(Math.random, traits.replyCadence),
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

  const dueProactive = await listDueProactiveAiChats(nowMs).catch(() => []);
  for (const item of dueProactive) {
    const claimed = await claimDueProactiveAiChat(item.conversationId, nowMs).catch(() => false);
    if (!claimed) continue;
    void executeProactiveCheckIn(item);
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

  const traits = await resolvePersonaTraitsByUid(params.aiUid);
  const targetMs = deferOutOfQuietHours(
    Date.now() + pickInitialProactiveDelayMs(Math.random, traits.replyCadence),
    Math.random,
    traits.timezoneOffsetMinutes,
  );
  await upsertAiChatSchedule({
    conversationId: params.conversationId,
    aiUid: params.aiUid,
    humanUid: params.humanUid,
    humanDisplayName: params.humanDisplayName || 'Friend',
    status: 'available',
    offlineUntil: null,
    sessionRepliesSent: 0,
    sessionReplyLimit: pickSessionReplyLimit(Math.random, traits.replyCadence),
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
  const [existingSchedule, traits] = await Promise.all([
    getAiChatSchedule(params.conversationId).catch(() => null),
    resolvePersonaTraitsByUid(params.aiUid),
  ]);
  const decision = computeReplyScheduleDecision({
    existing: existingSchedule,
    nowMs,
    replyCadence: traits.replyCadence,
  });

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

  // If AI is offline OR has a delayed/very-late response window (>25s), keep them offline
  // with messages unread until pendingReplyAt arrives (background scheduler handles >90s delays)
  if (decision.isOfflineDelay || decision.isDeferredDelay) {
    if (timers.offlineTimer) {
      clearTimeout(timers.offlineTimer);
      timers.offlineTimer = undefined;
    }
    void setAiTyping(params.conversationId, params.aiUid, false);
    void setAiPresence(params.aiUid, false);

    if (!decision.isOfflineDelay && decision.delayMs <= IN_MEMORY_TIMER_LIMIT_MS) {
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
      }, decision.delayMs);
    }
    return;
  }

  // Short active reply window (<= 25s): read after 1-3.5s, come online, and reply smoothly
  const targetTotalDelayMs = Math.max(4_500, decision.delayMs);
  const readDelayMs = Math.min(3_500, Math.max(900, Math.floor(targetTotalDelayMs * 0.25)));
  const prepareDelayMs = Math.max(3_200, targetTotalDelayMs - 2_000);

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
