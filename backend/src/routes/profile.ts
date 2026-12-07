import { Router } from 'express';
import { z } from 'zod';
import { resolveCountryName, resolveStateName } from '../data/locations.js';
import {
  deleteUserAccount,
  getProfileByUserId,
  updateUserDemographics,
  upsertProfile,
} from '../db/repository.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { createEmbeddingProvider } from '../services/ai/providers.js';
import { computeUserEntitlement } from '../services/entitlements.js';
import { detectIpLocation } from '../services/ipLocation.js';
import { buildProfileEmbeddingText } from '../services/matching.js';
import { createPresignedMediaUpload } from '../services/gcs.js';
import { sanitizeProfilePrompts, sanitizeStringArray, sanitizeText } from '../utils/sanitize.js';

export const profileRouter = Router();

profileRouter.use(requireAuth);

profileRouter.get('/me', async (req: AuthenticatedRequest, res) => {
  const user = req.authUser!;
  const profile = await getProfileByUserId(user.id);
  res.json({
    user: {
      id: user.id,
      firebaseUid: user.firebaseUid,
      email: user.email,
      emailVerified: user.emailVerified,
      age: user.age,
      ageGroup: user.ageGroup,
      gender: user.gender,
    },
    profile,
    entitlement: computeUserEntitlement(user),
  });
});

const genderSchema = z.enum(['female', 'male', 'non_binary', 'prefer_not_to_say', 'unspecified']);
const roleStatusSchema = z.enum(['student', 'worker', 'founder', 'freelancer', 'unspecified']);
const locationVisibilitySchema = z.enum(['state_country', 'country_only', 'hidden']);

const registrationDetailsSchema = z.object({
  age: z.number().int().min(13).max(120).nullable().optional(),
  gender: genderSchema.optional(),
});

profileRouter.patch('/registration-details', async (req: AuthenticatedRequest, res) => {
  const parsed = registrationDetailsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details', details: parsed.error.flatten() });
    return;
  }

  const user = req.authUser!;
  const { age, gender } = parsed.data;
  const derivedAgeGroup =
    typeof age === 'number' ? (age < 18 ? 'minor_13_17' : 'adult_18_plus') : undefined;

  const updatedUser = await updateUserDemographics(user.id, {
    age,
    ageGroup: derivedAgeGroup,
    gender,
  });

  res.json({
    user: updatedUser
      ? {
          id: updatedUser.id,
          firebaseUid: updatedUser.firebaseUid,
          email: updatedUser.email,
          emailVerified: updatedUser.emailVerified,
          age: updatedUser.age,
          ageGroup: updatedUser.ageGroup,
          gender: updatedUser.gender,
        }
      : null,
    entitlement: computeUserEntitlement(updatedUser ?? user),
  });
});

const avatarUrlSchema = z
  .string()
  .max(200000)
  .refine(
    (val) =>
      val.startsWith('/api/media/') ||
      /^https?:\/\//i.test(val) ||
      /^data:image\/(jpeg|png|webp|gif);base64,/i.test(val),
    { message: 'Invalid avatar URL' },
  )
  .nullable()
  .optional()
  .default(null);

const profilePromptSchema = z.object({
  question: z.string().max(120),
  answer: z.string().max(280),
});

const upsertProfileSchema = z.object({
  displayName: z.string().min(1).max(80),
  avatarUrl: avatarUrlSchema,
  avatarType: z.enum(['uploaded', 'generated']).optional().default('generated'),
  age: z.number().int().min(13).max(120).nullable().optional(),
  gender: genderSchema.optional().default('unspecified'),
  roleStatus: roleStatusSchema.optional().default('unspecified'),
  country: z.string().max(80).optional(),
  state: z.string().max(80).optional(),
  city: z.string().max(80).optional(),
  locationVisibility: locationVisibilitySchema.optional(),
  goalsText: z.string().min(10).max(2000),
  experienceText: z.string().max(2000).optional().default(''),
  interests: z.array(z.string()).max(15).optional().default([]),
  connectionPreferences: z.array(z.string()).max(10).optional().default([]),
  commitmentLevel: z.enum(['casual', 'steady', 'deep', 'unspecified']).optional().default('unspecified'),
  availability: z.enum(['flexible', 'weekdays', 'weekends', 'evenings', 'unspecified']).optional().default('unspecified'),
  preferredLanguage: z.string().max(16).optional().default('en'),
  profilePrompts: z.array(profilePromptSchema).max(3).optional().default([]),
  isDiscoverable: z.boolean().optional().default(true),
  consentDiscoverable: z.boolean(),
  consentAiMatching: z.boolean(),
  showOnlineStatus: z.boolean().optional().default(true),
});

profileRouter.put('/me', async (req: AuthenticatedRequest, res) => {
  const parsed = upsertProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile data', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const user = req.authUser!;
  const existing = await getProfileByUserId(user.id);

  const displayName = sanitizeText(data.displayName, 80);
  const goalsText = sanitizeText(data.goalsText, 2000);
  const experienceText = sanitizeText(data.experienceText, 2000);
  const interests = sanitizeStringArray(data.interests);
  const connectionPreferences = sanitizeStringArray(data.connectionPreferences, 10, 80);
  const profilePrompts = sanitizeProfilePrompts(data.profilePrompts, 3);

  const hasCountryField = typeof data.country === 'string';
  const hasStateField = typeof data.state === 'string';
  const cleanCountry =
    typeof data.country === 'string'
      ? resolveCountryName(sanitizeText(data.country, 80))
      : undefined;
  const effectiveCountryForState = cleanCountry ?? existing?.country ?? '';
  const cleanState =
    typeof data.state === 'string'
      ? resolveStateName(effectiveCountryForState, sanitizeText(data.state, 80))
      : undefined;
  const cleanCity = typeof data.city === 'string' ? sanitizeText(data.city, 80) : undefined;

  const isMinor =
    (typeof data.age === 'number' && data.age < 18) ||
    (data.age === undefined && user.ageGroup === 'minor_13_17');
  const nextLocationVisibility = data.locationVisibility
    ? isMinor && data.locationVisibility === 'state_country'
      ? 'country_only'
      : data.locationVisibility
    : undefined;

  let nextRegionVerified: boolean | undefined = undefined;
  if (hasCountryField || hasStateField) {
    const finalCountry = cleanCountry ?? existing?.country ?? '';
    const finalState = cleanState ?? existing?.state ?? '';
    const detected = detectIpLocation(req);
    if (!finalCountry) {
      nextRegionVerified = false;
    } else if (detected.detected && detected.country) {
      const sameCountry = finalCountry.toLowerCase() === detected.country.toLowerCase();
      const sameState =
        !detected.state ||
        !finalState ||
        finalState.toLowerCase() === detected.state.toLowerCase();
      nextRegionVerified = sameCountry && sameState;
    } else if (
      existing?.regionVerified &&
      finalCountry.toLowerCase() === (existing.country ?? '').toLowerCase() &&
      finalState.toLowerCase() === (existing.state ?? '').toLowerCase()
    ) {
      nextRegionVerified = true;
    } else {
      nextRegionVerified = false;
    }
  }

  const existingPromptsKey = JSON.stringify(existing?.profilePrompts ?? []);
  const nextPromptsKey = JSON.stringify(profilePrompts);

  const semanticChanged =
    !existing ||
    existing.goalsText !== goalsText ||
    existing.experienceText !== experienceText ||
    existing.roleStatus !== data.roleStatus ||
    existing.interests.join('|') !== interests.join('|') ||
    existing.connectionPreferences.join('|') !== connectionPreferences.join('|') ||
    existingPromptsKey !== nextPromptsKey;

  let embedding: number[] | null = existing?.embedding ?? null;
  let embeddingModel: string | null = existing?.embeddingModel ?? null;

  if (semanticChanged && data.consentAiMatching) {
    const provider = createEmbeddingProvider();
    const text = buildProfileEmbeddingText({
      goalsText,
      experienceText,
      roleStatus: data.roleStatus,
      interests,
      connectionPreferences,
      profilePrompts,
    });
    embedding = await provider.embed(text);
    embeddingModel = provider.name;
  }

  const updated = await upsertProfile(user.id, {
    displayName,
    avatarUrl: data.avatarUrl,
    avatarType: data.avatarType,
    age: data.age,
    gender: data.gender,
    roleStatus: data.roleStatus,
    ...(cleanCountry !== undefined ? { country: cleanCountry } : {}),
    ...(cleanState !== undefined ? { state: cleanState } : {}),
    ...(cleanCity !== undefined ? { city: cleanCity } : {}),
    ...(nextLocationVisibility !== undefined ? { locationVisibility: nextLocationVisibility } : {}),
    ...(nextRegionVerified !== undefined ? { regionVerified: nextRegionVerified } : {}),
    goalsText,
    experienceText,
    interests,
    connectionPreferences,
    commitmentLevel: data.commitmentLevel,
    availability: data.availability,
    preferredLanguage: sanitizeText(data.preferredLanguage, 16) || 'en',
    profilePrompts,
    isDiscoverable: data.isDiscoverable,
    consentDiscoverable: data.consentDiscoverable,
    consentAiMatching: data.consentAiMatching,
    showOnlineStatus: data.showOnlineStatus,
    embedding,
    embeddingModel,
  });

  res.json({ profile: updated, entitlement: computeUserEntitlement(user) });
});

const uploadUrlSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  contentLength: z.number().int().positive().max(5 * 1024 * 1024),
});

profileRouter.post('/avatar-upload-url', async (req: AuthenticatedRequest, res) => {
  const parsed = uploadUrlSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload metadata', details: parsed.error.flatten() });
    return;
  }

  try {
    const signed = await createPresignedMediaUpload({
      userId: req.authUser!.id,
      folder: 'avatars',
      contentType: parsed.data.contentType,
      contentLength: parsed.data.contentLength,
    });
    if (!signed) {
      res.status(503).json({
        error: 'Google Cloud Storage is not configured on the server.',
      });
      return;
    }
    res.json(signed);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
  }
});

profileRouter.delete('/me', async (req: AuthenticatedRequest, res) => {
  await deleteUserAccount(req.authUser!.id);
  res.json({ deleted: true });
});
