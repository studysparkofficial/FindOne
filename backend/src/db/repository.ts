import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { formatPublicLocation } from '../data/locations.js';
import { TRIAL_DURATION_MS } from '../services/entitlements.js';
import type {
  AgeGroup,
  Availability,
  AvatarType,
  BlockedUserRecord,
  CommitmentLevel,
  ConnectionRequestRecord,
  ConnectionRequestStatus,
  DiscoverableCandidate,
  DiscoverFilters,
  Gender,
  LocationVisibility,
  NotificationRecord,
  PlanTier,
  ProfilePrompt,
  ProfileRecord,
  RoleStatus,
  SharedGoalRecord,
  UserRecord,
  WeeklyGoalStatus,
} from '../types/domain.js';
import { getPool } from './pool.js';

const ACTIVE_TODAY_MS = 24 * 60 * 60 * 1000;

function isWithin24Hours(isoOrDate: unknown): boolean {
  if (!isoOrDate) return false;
  const ms = isoOrDate instanceof Date ? isoOrDate.getTime() : new Date(String(isoOrDate)).getTime();
  if (!Number.isFinite(ms)) return false;
  return Date.now() - ms <= ACTIVE_TODAY_MS;
}

function parseProfilePromptsJson(raw: unknown): ProfilePrompt[] {
  if (!Array.isArray(raw)) return [];
  const out: ProfilePrompt[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { question?: unknown }).question === 'string' &&
      typeof (item as { answer?: unknown }).answer === 'string'
    ) {
      const q = (item as { question: string }).question.trim();
      const a = (item as { answer: string }).answer.trim();
      if (q && a) out.push({ question: q, answer: a });
    }
  }
  return out.slice(0, 3);
}

export interface UpsertProfileInput {
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  age?: number | null;
  gender?: Gender;
  roleStatus?: RoleStatus;
  country?: string;
  state?: string;
  city?: string;
  locationVisibility?: LocationVisibility;
  regionVerified?: boolean;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: CommitmentLevel;
  availability: Availability;
  preferredLanguage: string;
  profilePrompts?: ProfilePrompt[];
  isDiscoverable: boolean;
  consentDiscoverable: boolean;
  consentAiMatching: boolean;
  showOnlineStatus: boolean;
  embedding: number[] | null;
  embeddingModel: string | null;
}

export interface ConnectionWithProfile extends ConnectionRequestRecord {
  blockedByMe?: boolean;
  blockedByMeAt?: string | null;
  blockedByOther?: boolean;
  otherUser: {
    userId: string;
    firebaseUid: string;
    displayName: string;
    avatarUrl: string | null;
    avatarType: AvatarType;
    age: number | null;
    gender: Gender;
    roleStatus: RoleStatus;
    country?: string;
    state?: string;
    regionVerified?: boolean;
    goalsText: string;
    experienceText: string;
    interests: string[];
    connectionPreferences: string[];
    commitmentLevel: CommitmentLevel;
    availability: Availability;
    profilePrompts: ProfilePrompt[];
    activeToday: boolean;
    showOnlineStatus: boolean;
  };
}

function toPgVector(vec: number[] | null): string | null {
  if (!vec || vec.length === 0) return null;
  return `[${vec.map((n) => Number(n.toFixed(6))).join(',')}]`;
}

// ============================================================================
// In-Memory Fallback Store (Development / Testing without PostgreSQL)
// ============================================================================
export interface AiPersonaDbRecord {
  userId: string;
  firebaseUid: string;
  displayName: string;
  age: number;
  country?: string;
  state?: string;
  city: string;
  universityOrCenter: string;
  neighborhood: string;
  vibeSummary: string;
  goalsText: string;
  experienceText: string;
  interests: string[];
  profilePrompts?: ProfilePrompt[];
  preferredLanguage?: string;
  languageMode?: 'native_primary' | 'bilingual_mix' | 'local_english';
  replyCadence?: 'fast' | 'balanced' | 'delayed' | 'very_late';
  personalityStyle?: string;
  timezoneOffsetMinutes?: number;
  createdAt: string;
}

export interface DiscoveryPacingState {
  viewerKey: string;
  realShownSinceAi: number;
  nextAiAfter: number;
  totalRealShown: number;
  totalAiShown: number;
}

export interface AiChatScheduleRecord {
  conversationId: string;
  aiUid: string;
  humanUid: string;
  humanDisplayName: string;
  status: 'available' | 'offline';
  offlineUntil: string | null;
  sessionRepliesSent: number;
  sessionReplyLimit: number;
  pendingReplyAt: string | null;
  returnedFromOffline: boolean;
  proactiveCount: number;
  nextProactiveAt: string | null;
  lastHumanMsgAt: string | null;
  updatedAt: string;
}

interface InMemoryStore {
  users: Map<string, UserRecord>;
  usersByUid: Map<string, string>;
  profiles: Map<string, ProfileRecord>;
  skipped: Map<string, Set<string>>;
  blocks: Map<string, Map<string, string>>;
  requests: Map<string, ConnectionRequestRecord>;
  notifications: Map<string, NotificationRecord[]>;
  reports: Array<{ id: string; reporterId: string; reportedUserId: string; reason: string; details: string; createdAt: string }>;
  aiPersonas: Map<string, AiPersonaDbRecord>;
  aiPersonasByUid: Map<string, string>;
  aiExposures: Map<string, Array<{ aiUserId: string; aiDisplayName: string }>>;
  discoveryPacing: Map<string, DiscoveryPacingState>;
  aiChatSchedules: Map<string, AiChatScheduleRecord>;
  conversationGoals: Map<string, SharedGoalRecord>;
}

const mem: InMemoryStore = {
  users: new Map(),
  usersByUid: new Map(),
  profiles: new Map(),
  skipped: new Map(),
  blocks: new Map(),
  requests: new Map(),
  notifications: new Map(),
  reports: [],
  aiPersonas: new Map(),
  aiPersonasByUid: new Map(),
  aiExposures: new Map(),
  discoveryPacing: new Map(),
  aiChatSchedules: new Map(),
  conversationGoals: new Map(),
};

let aiTablesInitPromise: Promise<void> | null = null;

async function ensureAiPersonaTables(): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  if (!aiTablesInitPromise) {
    aiTablesInitPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ai_personas (
          user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          firebase_uid VARCHAR(128) NOT NULL UNIQUE,
          display_name VARCHAR(80) NOT NULL,
          age INT NOT NULL DEFAULT 21,
          city VARCHAR(80) NOT NULL DEFAULT 'Delhi',
          university_or_center VARCHAR(160) NOT NULL DEFAULT 'Delhi University',
          neighborhood VARCHAR(120) NOT NULL DEFAULT 'North Campus',
          vibe_summary TEXT NOT NULL DEFAULT '',
          goals_text TEXT NOT NULL DEFAULT '',
          experience_text TEXT NOT NULL DEFAULT '',
          interests TEXT[] NOT NULL DEFAULT '{}',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ai_persona_exposures (
          viewer_key VARCHAR(160) NOT NULL,
          ai_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          ai_display_name VARCHAR(80) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (viewer_key, ai_user_id)
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_ai_persona_exposures_viewer
          ON ai_persona_exposures (viewer_key, created_at DESC);
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS discovery_pacing (
          viewer_key VARCHAR(160) PRIMARY KEY,
          real_shown_since_ai INT NOT NULL DEFAULT 0,
          next_ai_after INT NOT NULL DEFAULT 2,
          total_real_shown INT NOT NULL DEFAULT 0,
          total_ai_shown INT NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ai_chat_schedules (
          conversation_id VARCHAR(255) PRIMARY KEY,
          ai_uid VARCHAR(128) NOT NULL,
          human_uid VARCHAR(128) NOT NULL,
          human_display_name VARCHAR(80) NOT NULL DEFAULT 'Friend',
          status VARCHAR(20) NOT NULL DEFAULT 'available',
          offline_until TIMESTAMPTZ,
          session_replies_sent INT NOT NULL DEFAULT 0,
          session_reply_limit INT NOT NULL DEFAULT 3,
          pending_reply_at TIMESTAMPTZ,
          returned_from_offline BOOLEAN NOT NULL DEFAULT FALSE,
          proactive_count INT NOT NULL DEFAULT 0,
          next_proactive_at TIMESTAMPTZ,
          last_human_msg_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        ALTER TABLE ai_chat_schedules
          ADD COLUMN IF NOT EXISTS proactive_count INT NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS next_proactive_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS last_human_msg_at TIMESTAMPTZ;
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_ai_chat_schedules_due
          ON ai_chat_schedules (pending_reply_at)
          WHERE pending_reply_at IS NOT NULL;
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_ai_chat_schedules_proactive
          ON ai_chat_schedules (next_proactive_at)
          WHERE next_proactive_at IS NOT NULL;
      `);
      await pool.query(`
        ALTER TABLE users
          ADD COLUMN IF NOT EXISTS age INT,
          ADD COLUMN IF NOT EXISTS gender VARCHAR(24) NOT NULL DEFAULT 'unspecified',
          ADD COLUMN IF NOT EXISTS plan_tier VARCHAR(16) NOT NULL DEFAULT 'free',
          ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS plus_expires_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(128),
          ADD COLUMN IF NOT EXISTS razorpay_payment_id VARCHAR(128);
      `);
      await pool.query(`
        UPDATE users
        SET trial_started_at = COALESCE(trial_started_at, NOW()),
            trial_ends_at = COALESCE(trial_ends_at, NOW() + INTERVAL '3 days')
        WHERE trial_started_at IS NULL OR trial_ends_at IS NULL;
      `);
      await pool.query(`
        ALTER TABLE profiles
          ADD COLUMN IF NOT EXISTS age INT,
          ADD COLUMN IF NOT EXISTS gender VARCHAR(24) NOT NULL DEFAULT 'unspecified',
          ADD COLUMN IF NOT EXISTS role_status VARCHAR(24) NOT NULL DEFAULT 'unspecified',
          ADD COLUMN IF NOT EXISTS country VARCHAR(80) NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS state VARCHAR(80) NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS city VARCHAR(80) NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS location_visibility VARCHAR(24) NOT NULL DEFAULT 'state_country',
          ADD COLUMN IF NOT EXISTS region_verified BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS profile_prompts JSONB NOT NULL DEFAULT '[]'::jsonb;
      `);
      await pool.query(`
        ALTER TABLE ai_personas
          ADD COLUMN IF NOT EXISTS country VARCHAR(80) NOT NULL DEFAULT 'India',
          ADD COLUMN IF NOT EXISTS state VARCHAR(80) NOT NULL DEFAULT 'Delhi',
          ADD COLUMN IF NOT EXISTS profile_prompts JSONB NOT NULL DEFAULT '[]'::jsonb,
          ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(40),
          ADD COLUMN IF NOT EXISTS language_mode VARCHAR(24),
          ADD COLUMN IF NOT EXISTS reply_cadence VARCHAR(24),
          ADD COLUMN IF NOT EXISTS personality_style VARCHAR(32),
          ADD COLUMN IF NOT EXISTS timezone_offset_minutes INT;
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS conversation_goals (
          conversation_id VARCHAR(255) PRIMARY KEY,
          title VARCHAR(160) NOT NULL,
          status VARCHAR(24) NOT NULL DEFAULT 'in_progress',
          created_by_uid VARCHAR(128) NOT NULL,
          last_checkin_by_uid VARCHAR(128),
          last_checkin_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        UPDATE profiles p
        SET avatar_url = NULL, avatar_type = 'generated', updated_at = NOW()
        FROM users u
        WHERE p.user_id = u.id
          AND u.firebase_uid LIKE 'ai-persona-%'
          AND p.avatar_url IS NOT NULL;
      `);
      await pool.query(`
        DELETE FROM ai_persona_exposures ape
        USING users u
        WHERE ape.ai_user_id = u.id
          AND u.firebase_uid NOT LIKE 'ai-persona-%';
      `);
    })().catch((err) => {
      aiTablesInitPromise = null;
      throw err;
    });
  }
  await aiTablesInitPromise;
}

function mapUserRow(r: Record<string, unknown>): UserRecord {
  const toIsoOrNull = (val: unknown): string | null => {
    if (!val) return null;
    if (val instanceof Date) return val.toISOString();
    return String(val);
  };
  return {
    id: String(r.id),
    firebaseUid: String(r.firebase_uid),
    email: r.email ? String(r.email) : null,
    emailVerified: Boolean(r.email_verified),
    age: typeof r.age === 'number' ? r.age : null,
    ageGroup: (r.age_group ?? 'adult_18_plus') as AgeGroup,
    gender: (r.gender ?? 'unspecified') as Gender,
    planTier: (r.plan_tier === 'plus' ? 'plus' : 'free') as PlanTier,
    trialStartedAt: toIsoOrNull(r.trial_started_at),
    trialEndsAt: toIsoOrNull(r.trial_ends_at),
    plusExpiresAt: toIsoOrNull(r.plus_expires_at),
    razorpayOrderId: r.razorpay_order_id ? String(r.razorpay_order_id) : null,
    razorpayPaymentId: r.razorpay_payment_id ? String(r.razorpay_payment_id) : null,
    isActive: Boolean(r.is_active),
    createdAt: toIsoOrNull(r.created_at) ?? new Date().toISOString(),
    updatedAt: toIsoOrNull(r.updated_at) ?? new Date().toISOString(),
  };
}

function seedDevInMemoryIfEmpty() {
  if (env.NODE_ENV === 'production' || mem.users.size > 0) return;

  const samples: Array<{
    id: string;
    uid: string;
    displayName: string;
    age: number;
    gender: Gender;
    roleStatus: RoleStatus;
    country: string;
    state: string;
    goalsText: string;
    experienceText: string;
    interests: string[];
    connectionPreferences: string[];
    commitmentLevel: CommitmentLevel;
    availability: Availability;
    preferredLanguage: string;
  }> = [
    {
      id: '11111111-1111-4111-8111-111111111101',
      uid: 'dev-sample-maya',
      displayName: 'Maya Lin',
      age: 23,
      gender: 'female',
      roleStatus: 'student',
      country: 'India',
      state: 'Karnataka',
      goalsText:
        'I want to become an AI engineer, build a human-centered technology startup, and collaborate with someone equally passionate about machine learning and meaningful products.',
      experienceText:
        '2 years building full-stack TypeScript web apps, currently studying transformer architectures and shipping open-source tools.',
      interests: ['Artificial Intelligence', 'Startups', 'Product Design', 'Open Source'],
      connectionPreferences: ['A startup co-founder', 'Someone with similar goals', 'A learning partner'],
      commitmentLevel: 'deep',
      availability: 'evenings',
      preferredLanguage: 'en',
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      uid: 'dev-sample-liam',
      displayName: "Liam O'Connor",
      age: 26,
      gender: 'male',
      roleStatus: 'worker',
      country: 'United States',
      state: 'California',
      goalsText:
        'Transitioning from mechanical engineering into robotics and embodied AI. Hoping to find a study and accountability partner to build weekly prototypes with.',
      experienceText: '5 years in CAD and hardware prototyping, learning PyTorch and ROS2 on weekends.',
      interests: ['Robotics', 'Artificial Intelligence', 'Hardware', 'Deep Work'],
      connectionPreferences: ['An accountability partner', 'A learning partner', 'Someone with complementary skills'],
      commitmentLevel: 'steady',
      availability: 'weekends',
      preferredLanguage: 'en',
    },
    {
      id: '11111111-1111-4111-8111-111111111103',
      uid: 'dev-sample-sora',
      displayName: 'Sora Takahashi',
      age: 24,
      gender: 'non_binary',
      roleStatus: 'freelancer',
      country: 'Japan',
      state: 'Tokyo',
      goalsText:
        'Writing an illustrated science-fiction novel while learning interactive web storytelling. Looking for a creative collaborator or thoughtful friend who loves worldbuilding.',
      experienceText: 'Published two short stories and worked as a freelance visual designer for 3 years.',
      interests: ['Creative Writing', 'Visual Design', 'Interactive Media', 'Philosophy'],
      connectionPreferences: ['A creative collaborator', 'A meaningful friend'],
      commitmentLevel: 'steady',
      availability: 'flexible',
      preferredLanguage: 'en',
    },
    {
      id: '11111111-1111-4111-8111-111111111104',
      uid: 'dev-sample-mateo',
      displayName: 'Mateo Rivera',
      age: 27,
      gender: 'male',
      roleStatus: 'founder',
      country: 'India',
      state: 'Delhi',
      goalsText:
        'Quiero construir herramientas educativas con inteligencia artificial para comunidades de habla hispana y viajar mientras trabajo en proyectos con impacto social.',
      experienceText: 'Software developer with 4 years in backend systems, mentoring junior devs locally.',
      interests: ['EdTech', 'Artificial Intelligence', 'Travel', 'Mentorship'],
      connectionPreferences: ['Someone with similar goals', 'A startup co-founder', 'A mentor'],
      commitmentLevel: 'deep',
      availability: 'flexible',
      preferredLanguage: 'es',
    },
  ];

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const trialEndsAt = new Date(nowMs + TRIAL_DURATION_MS).toISOString();
  for (const s of samples) {
    mem.users.set(s.id, {
      id: s.id,
      firebaseUid: s.uid,
      email: null,
      emailVerified: true,
      age: s.age,
      ageGroup: 'adult_18_plus',
      gender: s.gender,
      planTier: 'free',
      trialStartedAt: now,
      trialEndsAt,
      plusExpiresAt: null,
      razorpayOrderId: null,
      razorpayPaymentId: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    mem.usersByUid.set(s.uid, s.id);
    mem.profiles.set(s.id, {
      userId: s.id,
      displayName: s.displayName,
      avatarUrl: null,
      avatarType: 'generated',
      age: s.age,
      gender: s.gender,
      roleStatus: s.roleStatus,
      country: s.country,
      state: s.state,
      city: '',
      locationVisibility: 'state_country',
      regionVerified: true,
      goalsText: s.goalsText,
      experienceText: s.experienceText,
      interests: s.interests,
      connectionPreferences: s.connectionPreferences,
      commitmentLevel: s.commitmentLevel,
      availability: s.availability,
      preferredLanguage: s.preferredLanguage,
      profilePrompts: [],
      isDiscoverable: true,
      consentDiscoverable: true,
      consentAiMatching: true,
      showOnlineStatus: true,
      embedding: null,
      embeddingModel: null,
      createdAt: now,
      updatedAt: now,
    });
  }
}

export async function ensureUserByFirebaseUid(params: {
  firebaseUid: string;
  email: string | null;
  emailVerified: boolean;
  age?: number | null;
  ageGroup?: AgeGroup;
  gender?: Gender;
}): Promise<UserRecord> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const existingId = mem.usersByUid.get(params.firebaseUid);
    if (existingId) {
      const u = mem.users.get(existingId)!;
      u.email = params.email ?? u.email;
      u.emailVerified = params.emailVerified;
      if (typeof params.age === 'number') u.age = params.age;
      if (params.ageGroup) u.ageGroup = params.ageGroup;
      if (params.gender) u.gender = params.gender;
      u.updatedAt = new Date().toISOString();
      return u;
    }
    const id = crypto.randomUUID();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const trialEndsAt = new Date(nowMs + TRIAL_DURATION_MS).toISOString();
    const user: UserRecord = {
      id,
      firebaseUid: params.firebaseUid,
      email: params.email,
      emailVerified: params.emailVerified,
      age: params.age ?? null,
      ageGroup: params.ageGroup ?? 'adult_18_plus',
      gender: params.gender ?? 'unspecified',
      planTier: 'free',
      trialStartedAt: now,
      trialEndsAt,
      plusExpiresAt: null,
      razorpayOrderId: null,
      razorpayPaymentId: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    mem.users.set(id, user);
    mem.usersByUid.set(params.firebaseUid, id);
    return user;
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `INSERT INTO users (firebase_uid, email, email_verified, age, age_group, gender, plan_tier, trial_started_at, trial_ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'free', NOW(), NOW() + INTERVAL '3 days')
     ON CONFLICT (firebase_uid) DO UPDATE
       SET email = COALESCE(EXCLUDED.email, users.email),
           email_verified = EXCLUDED.email_verified,
           age = COALESCE(EXCLUDED.age, users.age),
           age_group = CASE WHEN EXCLUDED.age IS NOT NULL THEN EXCLUDED.age_group ELSE users.age_group END,
           gender = CASE WHEN EXCLUDED.gender <> 'unspecified' THEN EXCLUDED.gender ELSE users.gender END,
           trial_started_at = COALESCE(users.trial_started_at, NOW()),
           trial_ends_at = COALESCE(users.trial_ends_at, NOW() + INTERVAL '3 days'),
           updated_at = NOW()
     RETURNING id, firebase_uid, email, email_verified, age, age_group, gender,
               plan_tier, trial_started_at, trial_ends_at, plus_expires_at,
               razorpay_order_id, razorpay_payment_id, is_active, created_at, updated_at`,
    [
      params.firebaseUid,
      params.email,
      params.emailVerified,
      params.age ?? null,
      params.ageGroup ?? 'adult_18_plus',
      params.gender ?? 'unspecified',
    ],
  );
  return mapUserRow(res.rows[0]);
}

export async function updateUserDemographics(
  userId: string,
  patch: { age?: number | null; ageGroup?: AgeGroup; gender?: Gender },
): Promise<UserRecord | null> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const u = mem.users.get(userId);
    if (!u) return null;
    if (patch.age !== undefined) u.age = patch.age;
    if (patch.ageGroup !== undefined) u.ageGroup = patch.ageGroup;
    if (patch.gender !== undefined) u.gender = patch.gender;
    u.updatedAt = new Date().toISOString();
    const p = mem.profiles.get(userId);
    if (p) {
      if (patch.age !== undefined) p.age = patch.age;
      if (patch.gender !== undefined) p.gender = patch.gender;
      p.updatedAt = u.updatedAt;
    }
    return u;
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `UPDATE users
     SET age = COALESCE($2, age),
         age_group = COALESCE($3, age_group),
         gender = COALESCE($4, gender),
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, firebase_uid, email, email_verified, age, age_group, gender,
               plan_tier, trial_started_at, trial_ends_at, plus_expires_at,
               razorpay_order_id, razorpay_payment_id, is_active, created_at, updated_at`,
    [userId, patch.age ?? null, patch.ageGroup ?? null, patch.gender ?? null],
  );
  if (res.rowCount === 0) return null;
  await pool.query(
    `UPDATE profiles
     SET age = COALESCE($2, age),
         gender = COALESCE($3, gender),
         updated_at = NOW()
     WHERE user_id = $1`,
    [userId, patch.age ?? null, patch.gender ?? null],
  );
  return mapUserRow(res.rows[0]);
}

export async function recordPendingRazorpayOrder(
  userId: string,
  orderId: string,
): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const u = mem.users.get(userId);
    if (u) {
      u.razorpayOrderId = orderId;
      u.updatedAt = new Date().toISOString();
    }
    return;
  }
  await ensureAiPersonaTables();
  await pool.query(
    `UPDATE users SET razorpay_order_id = $2, updated_at = NOW() WHERE id = $1`,
    [userId, orderId],
  );
}

export async function findUserByRazorpayOrderId(orderId: string): Promise<UserRecord | null> {
  const pool = getPool();
  if (!pool) {
    for (const u of mem.users.values()) {
      if (u.razorpayOrderId === orderId) return u;
    }
    return null;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT id, firebase_uid, email, email_verified, age, age_group, gender,
            plan_tier, trial_started_at, trial_ends_at, plus_expires_at,
            razorpay_order_id, razorpay_payment_id, is_active, created_at, updated_at
     FROM users WHERE razorpay_order_id = $1 LIMIT 1`,
    [orderId],
  );
  if (res.rowCount === 0) return null;
  return mapUserRow(res.rows[0]);
}

export async function activateUserPlusPlan(params: {
  userId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  plusExpiresAt: string;
}): Promise<UserRecord | null> {
  const pool = getPool();
  if (!pool) {
    const u = mem.users.get(params.userId);
    if (!u) return null;
    u.planTier = 'plus';
    u.razorpayOrderId = params.razorpayOrderId;
    u.razorpayPaymentId = params.razorpayPaymentId;
    u.plusExpiresAt = params.plusExpiresAt;
    u.updatedAt = new Date().toISOString();
    return u;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `UPDATE users
     SET plan_tier = 'plus',
         razorpay_order_id = $2,
         razorpay_payment_id = $3,
         plus_expires_at = $4,
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, firebase_uid, email, email_verified, age, age_group, gender,
               plan_tier, trial_started_at, trial_ends_at, plus_expires_at,
               razorpay_order_id, razorpay_payment_id, is_active, created_at, updated_at`,
    [params.userId, params.razorpayOrderId, params.razorpayPaymentId, params.plusExpiresAt],
  );
  if (res.rowCount === 0) return null;
  return mapUserRow(res.rows[0]);
}

export async function getProfileByUserId(userId: string): Promise<ProfileRecord | null> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    return mem.profiles.get(userId) ?? null;
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT p.user_id, p.display_name, p.avatar_url, p.avatar_type,
            COALESCE(p.age, u.age) AS age,
            CASE WHEN p.gender <> 'unspecified' THEN p.gender ELSE u.gender END AS gender,
            p.role_status, p.country, p.state, p.city, p.location_visibility, p.region_verified,
            p.goals_text, p.experience_text,
            p.interests, p.connection_preferences, p.commitment_level, p.availability,
            p.preferred_language, p.profile_prompts, p.is_discoverable, p.consent_discoverable, p.consent_ai_matching,
            p.show_online_status, p.embedding_model, p.created_at, p.updated_at
     FROM profiles p
     JOIN users u ON u.id = p.user_id
     WHERE p.user_id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    avatarType: r.avatar_type,
    age: typeof r.age === 'number' ? r.age : null,
    gender: r.gender ?? 'unspecified',
    roleStatus: r.role_status ?? 'unspecified',
    country: r.country ?? '',
    state: r.state ?? '',
    city: r.city ?? '',
    locationVisibility: (r.location_visibility ?? 'state_country') as LocationVisibility,
    regionVerified: Boolean(r.region_verified),
    goalsText: r.goals_text,
    experienceText: r.experience_text ?? '',
    interests: r.interests ?? [],
    connectionPreferences: r.connection_preferences ?? [],
    commitmentLevel: r.commitment_level,
    availability: r.availability,
    preferredLanguage: r.preferred_language,
    profilePrompts: parseProfilePromptsJson(r.profile_prompts),
    isDiscoverable: r.is_discoverable,
    consentDiscoverable: r.consent_discoverable,
    consentAiMatching: r.consent_ai_matching,
    showOnlineStatus: r.show_online_status,
    embedding: null,
    embeddingModel: r.embedding_model,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function upsertProfile(
  userId: string,
  input: UpsertProfileInput,
): Promise<ProfileRecord> {
  // Enforce explicit consent before allowing discoverability
  const effectiveDiscoverable = input.consentDiscoverable && input.isDiscoverable;
  const cleanPrompts = (input.profilePrompts ?? []).slice(0, 3);
  const resolvedAge = typeof input.age === 'number' ? input.age : null;
  const derivedAgeGroup: AgeGroup | undefined =
    resolvedAge !== null ? (resolvedAge < 18 ? 'minor_13_17' : 'adult_18_plus') : undefined;

  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const now = new Date().toISOString();
    const existing = mem.profiles.get(userId);
    const existingUser = mem.users.get(userId);
    const finalAge = input.age !== undefined ? resolvedAge : (existing?.age ?? existingUser?.age ?? null);
    const finalGender =
      input.gender && input.gender !== 'unspecified'
        ? input.gender
        : (existing?.gender ?? existingUser?.gender ?? 'unspecified');
    const finalRole =
      input.roleStatus && input.roleStatus !== 'unspecified'
        ? input.roleStatus
        : (existing?.roleStatus ?? 'unspecified');
    const finalCountry = input.country !== undefined ? input.country : (existing?.country ?? '');
    const finalState = input.state !== undefined ? input.state : (existing?.state ?? '');
    const finalCity = input.city !== undefined ? input.city : (existing?.city ?? '');
    const finalVisibility =
      input.locationVisibility ?? existing?.locationVisibility ?? 'state_country';
    const finalRegionVerified =
      input.regionVerified !== undefined ? input.regionVerified : (existing?.regionVerified ?? false);
    if (existingUser) {
      if (finalAge !== null) existingUser.age = finalAge;
      if (derivedAgeGroup) existingUser.ageGroup = derivedAgeGroup;
      if (finalGender) existingUser.gender = finalGender;
      existingUser.updatedAt = now;
    }
    const record: ProfileRecord = {
      userId,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
      avatarType: input.avatarType,
      age: finalAge,
      gender: finalGender,
      roleStatus: finalRole,
      country: finalCountry,
      state: finalState,
      city: finalCity,
      locationVisibility: finalVisibility,
      regionVerified: finalRegionVerified,
      goalsText: input.goalsText,
      experienceText: input.experienceText,
      interests: input.interests,
      connectionPreferences: input.connectionPreferences,
      commitmentLevel: input.commitmentLevel,
      availability: input.availability,
      preferredLanguage: input.preferredLanguage,
      profilePrompts: cleanPrompts,
      isDiscoverable: effectiveDiscoverable,
      consentDiscoverable: input.consentDiscoverable,
      consentAiMatching: input.consentAiMatching,
      showOnlineStatus: input.showOnlineStatus,
      embedding: input.embedding,
      embeddingModel: input.embeddingModel,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    mem.profiles.set(userId, record);
    return record;
  }

  await ensureAiPersonaTables();
  if (resolvedAge !== null || (input.gender && input.gender !== 'unspecified')) {
    await pool.query(
      `UPDATE users
       SET age = COALESCE($2, age),
           age_group = COALESCE($3, age_group),
           gender = COALESCE($4, gender),
           updated_at = NOW()
       WHERE id = $1`,
      [
        userId,
        resolvedAge,
        derivedAgeGroup ?? null,
        input.gender && input.gender !== 'unspecified' ? input.gender : null,
      ],
    );
  }

  const vecStr = toPgVector(input.embedding);
  const res = await pool.query(
    `INSERT INTO profiles (
       user_id, display_name, avatar_url, avatar_type, age, gender, role_status,
       country, state, city, location_visibility, region_verified,
       goals_text, experience_text,
       interests, connection_preferences, commitment_level, availability,
       preferred_language, profile_prompts, is_discoverable, consent_discoverable, consent_ai_matching,
       show_online_status, embedding, embedding_model
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       COALESCE($22, ''), COALESCE($23, ''), COALESCE($24, ''), COALESCE($25, 'state_country'), COALESCE($26, FALSE),
       $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19, $20::vector, $21
     )
     ON CONFLICT (user_id) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       avatar_url = EXCLUDED.avatar_url,
       avatar_type = EXCLUDED.avatar_type,
       age = COALESCE(EXCLUDED.age, profiles.age),
       gender = CASE WHEN EXCLUDED.gender <> 'unspecified' THEN EXCLUDED.gender ELSE profiles.gender END,
       role_status = CASE WHEN EXCLUDED.role_status <> 'unspecified' THEN EXCLUDED.role_status ELSE profiles.role_status END,
       country = COALESCE($22, profiles.country),
       state = COALESCE($23, profiles.state),
       city = COALESCE($24, profiles.city),
       location_visibility = COALESCE($25, profiles.location_visibility),
       region_verified = COALESCE($26, profiles.region_verified),
       goals_text = EXCLUDED.goals_text,
       experience_text = EXCLUDED.experience_text,
       interests = EXCLUDED.interests,
       connection_preferences = EXCLUDED.connection_preferences,
       commitment_level = EXCLUDED.commitment_level,
       availability = EXCLUDED.availability,
       preferred_language = EXCLUDED.preferred_language,
       profile_prompts = EXCLUDED.profile_prompts,
       is_discoverable = EXCLUDED.is_discoverable,
       consent_discoverable = EXCLUDED.consent_discoverable,
       consent_ai_matching = EXCLUDED.consent_ai_matching,
       show_online_status = EXCLUDED.show_online_status,
       embedding = COALESCE(EXCLUDED.embedding, profiles.embedding),
       embedding_model = COALESCE(EXCLUDED.embedding_model, profiles.embedding_model),
       updated_at = NOW()
     RETURNING user_id, display_name, avatar_url, avatar_type, age, gender, role_status,
               country, state, city, location_visibility, region_verified,
               goals_text, experience_text,
               interests, connection_preferences, commitment_level, availability,
               preferred_language, profile_prompts, is_discoverable, consent_discoverable, consent_ai_matching,
               show_online_status, embedding_model, created_at, updated_at`,
    [
      userId,
      input.displayName,
      input.avatarUrl,
      input.avatarType,
      resolvedAge,
      input.gender ?? 'unspecified',
      input.roleStatus ?? 'unspecified',
      input.goalsText,
      input.experienceText,
      input.interests,
      input.connectionPreferences,
      input.commitmentLevel,
      input.availability,
      input.preferredLanguage,
      JSON.stringify(cleanPrompts),
      effectiveDiscoverable,
      input.consentDiscoverable,
      input.consentAiMatching,
      input.showOnlineStatus,
      vecStr,
      input.embeddingModel,
      input.country !== undefined ? input.country : null,
      input.state !== undefined ? input.state : null,
      input.city !== undefined ? input.city : null,
      input.locationVisibility ?? null,
      input.regionVerified !== undefined ? input.regionVerified : null,
    ],
  );
  const r = res.rows[0];
  return {
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    avatarType: r.avatar_type,
    age: typeof r.age === 'number' ? r.age : null,
    gender: r.gender ?? 'unspecified',
    roleStatus: r.role_status ?? 'unspecified',
    country: r.country ?? '',
    state: r.state ?? '',
    city: r.city ?? '',
    locationVisibility: (r.location_visibility ?? 'state_country') as LocationVisibility,
    regionVerified: Boolean(r.region_verified),
    goalsText: r.goals_text,
    experienceText: r.experience_text ?? '',
    interests: r.interests ?? [],
    connectionPreferences: r.connection_preferences ?? [],
    commitmentLevel: r.commitment_level,
    availability: r.availability,
    preferredLanguage: r.preferred_language,
    profilePrompts: parseProfilePromptsJson(r.profile_prompts),
    isDiscoverable: r.is_discoverable,
    consentDiscoverable: r.consent_discoverable,
    consentAiMatching: r.consent_ai_matching,
    showOnlineStatus: r.show_online_status,
    embedding: input.embedding,
    embeddingModel: r.embedding_model,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function filterValidUuids(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => UUID_RE.test(id))));
}

export function matchesDiscoverFilters(
  candidate: DiscoverableCandidate,
  filters?: DiscoverFilters,
): boolean {
  if (!filters) return true;
  if (
    filters.gender &&
    filters.gender !== 'unspecified' &&
    filters.gender !== 'prefer_not_to_say'
  ) {
    if (candidate.gender !== filters.gender) return false;
  }
  if (filters.roleStatus && filters.roleStatus !== 'unspecified') {
    if (candidate.roleStatus !== filters.roleStatus) return false;
  }
  if (filters.commitmentLevel && filters.commitmentLevel !== 'unspecified') {
    if (candidate.commitmentLevel !== filters.commitmentLevel) return false;
  }
  if (filters.availability && filters.availability !== 'unspecified') {
    if (candidate.availability !== filters.availability && candidate.availability !== 'flexible') {
      return false;
    }
  }
  if (filters.country && filters.country.trim()) {
    if (candidate.locationVisibility === 'hidden') return false;
    const candCountry = (candidate.country ?? '').trim().toLowerCase();
    if (!candCountry || candCountry !== filters.country.trim().toLowerCase()) return false;
  }
  if (filters.state && filters.state.trim()) {
    if (
      candidate.locationVisibility === 'hidden' ||
      candidate.locationVisibility === 'country_only' ||
      candidate.ageGroup === 'minor_13_17'
    ) {
      return false;
    }
    const candState = (candidate.state ?? '').trim().toLowerCase();
    if (!candState || candState !== filters.state.trim().toLowerCase()) return false;
  }
  if (filters.lookingFor && filters.lookingFor.trim()) {
    const target = filters.lookingFor.trim().toLowerCase();
    const hasPref = candidate.connectionPreferences.some((p) => p.toLowerCase().includes(target));
    if (!hasPref) return false;
  }
  if (filters.interest && filters.interest.trim()) {
    const target = filters.interest.trim().toLowerCase();
    const inInterests = candidate.interests.some((i) => i.toLowerCase().includes(target));
    const inGoals = candidate.goalsText.toLowerCase().includes(target);
    if (!inInterests && !inGoals) return false;
  }
  return true;
}

async function listDiscoverableCandidatesByKind(params: {
  queryEmbedding: number[] | null;
  limit: number;
  excludedUserIds: string[];
  aiOnly: boolean;
  filters?: DiscoverFilters;
}): Promise<DiscoverableCandidate[]> {
  const { queryEmbedding, limit, excludedUserIds, aiOnly, filters } = params;
  const excludedSet = new Set(excludedUserIds);
  const pool = getPool();

  if (!pool) {
    seedDevInMemoryIfEmpty();
    const out: DiscoverableCandidate[] = [];
    for (const profile of mem.profiles.values()) {
      if (!profile.isDiscoverable || !profile.consentDiscoverable) continue;
      if (excludedSet.has(profile.userId)) continue;
      const user = mem.users.get(profile.userId);
      if (!user || !user.isActive) continue;
      const isAi = user.firebaseUid.startsWith('ai-persona-');
      if (aiOnly ? !isAi : isAi) continue;
      const cand: DiscoverableCandidate = {
        userId: profile.userId,
        firebaseUid: user.firebaseUid,
        age: profile.age ?? user.age ?? null,
        ageGroup: user.ageGroup,
        gender: profile.gender !== 'unspecified' ? profile.gender : (user.gender ?? 'unspecified'),
        roleStatus: profile.roleStatus ?? 'unspecified',
        country: profile.country ?? '',
        state: profile.state ?? '',
        locationVisibility: profile.locationVisibility ?? 'state_country',
        regionVerified: Boolean(profile.regionVerified),
        displayName: profile.displayName,
        avatarUrl: isAi ? null : profile.avatarUrl,
        avatarType: isAi ? 'generated' : profile.avatarType,
        goalsText: profile.goalsText,
        experienceText: profile.experienceText,
        interests: profile.interests,
        connectionPreferences: profile.connectionPreferences,
        commitmentLevel: profile.commitmentLevel,
        availability: profile.availability,
        preferredLanguage: profile.preferredLanguage,
        profilePrompts: profile.profilePrompts ?? [],
        activeToday: !isAi && (isWithin24Hours(user.updatedAt) || isWithin24Hours(profile.updatedAt)),
        showOnlineStatus: profile.showOnlineStatus,
        embedding: profile.embedding,
      };
      if (!matchesDiscoverFilters(cand, filters)) continue;
      out.push(cand);
    }
    return out.slice(0, limit);
  }

  await ensureAiPersonaTables();
  const vecStr = toPgVector(queryEmbedding);
  const validExcluded = filterValidUuids(excludedUserIds);
  const uidPredicate = aiOnly
    ? `u.firebase_uid LIKE 'ai-persona-%'`
    : `u.firebase_uid NOT LIKE 'ai-persona-%'`;

  const res = await pool.query(
    `SELECT p.user_id, u.firebase_uid, COALESCE(p.age, u.age) AS age, u.age_group,
            CASE WHEN p.gender <> 'unspecified' THEN p.gender ELSE u.gender END AS gender,
            p.role_status, p.country, p.state, p.location_visibility, p.region_verified,
            p.display_name, p.avatar_url,
            p.avatar_type, p.goals_text, p.experience_text, p.interests,
            p.connection_preferences, p.commitment_level, p.availability,
            p.preferred_language, p.profile_prompts, p.show_online_status,
            GREATEST(u.updated_at, p.updated_at) AS last_active_at,
            CASE WHEN $1::vector IS NOT NULL AND p.embedding IS NOT NULL
                 THEN GREATEST(0, 1 - (p.embedding <=> $1::vector))
                 ELSE NULL
            END AS vector_similarity
     FROM profiles p
     JOIN users u ON u.id = p.user_id
     WHERE p.is_discoverable = TRUE
       AND p.consent_discoverable = TRUE
       AND u.is_active = TRUE
       AND ${uidPredicate}
       AND (cardinality($3::uuid[]) = 0 OR NOT (p.user_id = ANY($3::uuid[])))
     ORDER BY vector_similarity DESC NULLS LAST, p.updated_at DESC
     LIMIT $2`,
    [vecStr, filters ? Math.max(limit, 160) : limit, validExcluded],
  );

  const mapped: DiscoverableCandidate[] = res.rows.map((r) => ({
    userId: r.user_id,
    firebaseUid: r.firebase_uid,
    age: typeof r.age === 'number' ? r.age : null,
    ageGroup: r.age_group,
    gender: r.gender ?? 'unspecified',
    roleStatus: r.role_status ?? 'unspecified',
    country: r.country ?? '',
    state: r.state ?? '',
    locationVisibility: (r.location_visibility ?? 'state_country') as LocationVisibility,
    regionVerified: Boolean(r.region_verified),
    displayName: r.display_name,
    avatarUrl: aiOnly ? null : r.avatar_url,
    avatarType: aiOnly ? 'generated' : r.avatar_type,
    goalsText: r.goals_text,
    experienceText: r.experience_text ?? '',
    interests: r.interests ?? [],
    connectionPreferences: r.connection_preferences ?? [],
    commitmentLevel: r.commitment_level,
    availability: r.availability,
    preferredLanguage: r.preferred_language,
    profilePrompts: parseProfilePromptsJson(r.profile_prompts),
    activeToday: !aiOnly && isWithin24Hours(r.last_active_at),
    showOnlineStatus: r.show_online_status,
    embedding: null,
    vectorSimilarity: typeof r.vector_similarity === 'number' ? r.vector_similarity : undefined,
  }));

  return mapped.filter((c) => matchesDiscoverFilters(c, filters)).slice(0, limit);
}

export async function listDiscoverableCandidates(
  queryEmbedding: number[] | null,
  limit = 50,
  excludedUserIds: string[] = [],
  filters?: DiscoverFilters,
): Promise<DiscoverableCandidate[]> {
  return listDiscoverableCandidatesByKind({
    queryEmbedding,
    limit,
    excludedUserIds,
    aiOnly: false,
    filters,
  });
}

export async function listDiscoverableAiCandidates(
  queryEmbedding: number[] | null,
  limit = 20,
  excludedUserIds: string[] = [],
  filters?: DiscoverFilters,
): Promise<DiscoverableCandidate[]> {
  return listDiscoverableCandidatesByKind({
    queryEmbedding,
    limit,
    excludedUserIds,
    aiOnly: true,
    filters,
  });
}

export async function getExclusionBreakdownForUser(userId: string): Promise<{
  nonSkippedExcluded: Set<string>;
  skippedUserIds: Set<string>;
  allExcluded: Set<string>;
}> {
  const nonSkippedExcluded = new Set<string>();
  const skippedUserIds = new Set<string>();
  const allExcluded = new Set<string>();
  const pool = getPool();

  if (!pool) {
    seedDevInMemoryIfEmpty();
    mem.skipped.get(userId)?.forEach((id) => {
      skippedUserIds.add(id);
      allExcluded.add(id);
    });
    mem.blocks.get(userId)?.forEach((_blockedAt, id) => {
      nonSkippedExcluded.add(id);
      allExcluded.add(id);
    });
    for (const [blocker, blockedMap] of mem.blocks.entries()) {
      if (blockedMap.has(userId)) {
        nonSkippedExcluded.add(blocker);
        allExcluded.add(blocker);
      }
    }
    for (const req of mem.requests.values()) {
      if (req.status === 'pending' || req.status === 'accepted' || req.status === 'declined') {
        if (req.senderId === userId) {
          nonSkippedExcluded.add(req.recipientId);
          allExcluded.add(req.recipientId);
        }
        if (req.recipientId === userId) {
          nonSkippedExcluded.add(req.senderId);
          allExcluded.add(req.senderId);
        }
      }
    }
    return { nonSkippedExcluded, skippedUserIds, allExcluded };
  }

  const [skippedRes, blockedRes, reqRes] = await Promise.all([
    pool.query(`SELECT skipped_user_id FROM skipped_profiles WHERE user_id = $1`, [userId]),
    pool.query(
      `SELECT blocked_id AS other_id FROM blocks WHERE blocker_id = $1
       UNION
       SELECT blocker_id AS other_id FROM blocks WHERE blocked_id = $1`,
      [userId],
    ),
    pool.query(
      `SELECT CASE WHEN sender_id = $1 THEN recipient_id ELSE sender_id END AS other_id
       FROM connection_requests
       WHERE (sender_id = $1 OR recipient_id = $1)
         AND status IN ('pending', 'accepted', 'declined')`,
      [userId],
    ),
  ]);

  for (const r of skippedRes.rows) {
    skippedUserIds.add(r.skipped_user_id);
    allExcluded.add(r.skipped_user_id);
  }
  for (const r of blockedRes.rows) {
    nonSkippedExcluded.add(r.other_id);
    allExcluded.add(r.other_id);
  }
  for (const r of reqRes.rows) {
    nonSkippedExcluded.add(r.other_id);
    allExcluded.add(r.other_id);
  }
  return { nonSkippedExcluded, skippedUserIds, allExcluded };
}

export async function getExcludedUserIdsForUser(userId: string): Promise<Set<string>> {
  const { allExcluded } = await getExclusionBreakdownForUser(userId);
  return allExcluded;
}

export async function isAiPersonaUser(userId: string): Promise<boolean> {
  const pool = getPool();
  if (!pool) {
    const u = mem.users.get(userId);
    return Boolean(u?.firebaseUid.startsWith('ai-persona-') || mem.aiPersonas.has(userId));
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT 1 FROM users WHERE id = $1 AND firebase_uid LIKE 'ai-persona-%' LIMIT 1`,
    [userId],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function recordSkippedProfile(userId: string, skippedUserId: string): Promise<void> {
  if (userId === skippedUserId) return;
  const pool = getPool();
  if (!pool) {
    const set = mem.skipped.get(userId) ?? new Set<string>();
    set.add(skippedUserId);
    mem.skipped.set(userId, set);
    return;
  }
  await pool.query(
    `INSERT INTO skipped_profiles (user_id, skipped_user_id)
     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [userId, skippedUserId],
  );
}

export async function clearSkippedProfiles(userId: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    mem.skipped.delete(userId);
    return;
  }
  await pool.query(`DELETE FROM skipped_profiles WHERE user_id = $1`, [userId]);
}

export async function isBlockedPair(userA: string, userB: string): Promise<boolean> {
  const pool = getPool();
  if (!pool) {
    return (
      Boolean(mem.blocks.get(userA)?.has(userB)) ||
      Boolean(mem.blocks.get(userB)?.has(userA))
    );
  }
  const res = await pool.query(
    `SELECT 1 FROM blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [userA, userB],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function getBlockDirectionForPair(
  userId: string,
  otherUserId: string,
): Promise<{
  blockedByMe: boolean;
  blockedByMeAt: string | null;
  blockedByOther: boolean;
}> {
  const pool = getPool();
  if (!pool) {
    const blockedByMeAt = mem.blocks.get(userId)?.get(otherUserId) ?? null;
    const blockedByOther = Boolean(mem.blocks.get(otherUserId)?.has(userId));
    return {
      blockedByMe: Boolean(blockedByMeAt),
      blockedByMeAt,
      blockedByOther,
    };
  }
  const res = await pool.query(
    `SELECT blocker_id, created_at
     FROM blocks
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)`,
    [userId, otherUserId],
  );
  let blockedByMeAt: string | null = null;
  let blockedByOther = false;
  for (const row of res.rows) {
    if (row.blocker_id === userId) {
      blockedByMeAt = row.created_at instanceof Date ? row.created_at.toISOString() : new Date().toISOString();
    } else if (row.blocker_id === otherUserId) {
      blockedByOther = true;
    }
  }
  return {
    blockedByMe: Boolean(blockedByMeAt),
    blockedByMeAt,
    blockedByOther,
  };
}

export async function createConnectionRequest(params: {
  senderId: string;
  recipientId: string;
  introMessage: string;
}): Promise<ConnectionRequestRecord> {
  if (params.senderId === params.recipientId) {
    throw new Error('Cannot send a connection request to yourself');
  }
  if (await isBlockedPair(params.senderId, params.recipientId)) {
    throw new Error('Cannot connect with this user');
  }

  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    for (const r of mem.requests.values()) {
      const samePair =
        (r.senderId === params.senderId && r.recipientId === params.recipientId) ||
        (r.senderId === params.recipientId && r.recipientId === params.senderId);
      if (samePair && (r.status === 'pending' || r.status === 'accepted')) {
        throw new Error('A connection or pending request already exists');
      }
    }
    const now = new Date().toISOString();
    const req: ConnectionRequestRecord = {
      id: crypto.randomUUID(),
      senderId: params.senderId,
      recipientId: params.recipientId,
      introMessage: params.introMessage,
      status: 'pending',
      conversationId: null,
      createdAt: now,
      updatedAt: now,
    };
    mem.requests.set(req.id, req);
    return req;
  }

  const res = await pool.query(
    `INSERT INTO connection_requests (sender_id, recipient_id, intro_message, status)
     VALUES ($1, $2, $3, 'pending')
     RETURNING id, sender_id, recipient_id, intro_message, status, conversation_id, created_at, updated_at`,
    [params.senderId, params.recipientId, params.introMessage],
  );
  const r = res.rows[0];
  return {
    id: r.id,
    senderId: r.sender_id,
    recipientId: r.recipient_id,
    introMessage: r.intro_message ?? '',
    status: r.status,
    conversationId: r.conversation_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function getConnectionRequestById(id: string): Promise<ConnectionRequestRecord | null> {
  const pool = getPool();
  if (!pool) {
    return mem.requests.get(id) ?? null;
  }
  const res = await pool.query(
    `SELECT id, sender_id, recipient_id, intro_message, status, conversation_id, created_at, updated_at
     FROM connection_requests WHERE id = $1`,
    [id],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    id: r.id,
    senderId: r.sender_id,
    recipientId: r.recipient_id,
    introMessage: r.intro_message ?? '',
    status: r.status,
    conversationId: r.conversation_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function updateConnectionRequestStatus(params: {
  id: string;
  status: ConnectionRequestStatus;
  conversationId?: string | null;
}): Promise<ConnectionRequestRecord> {
  const pool = getPool();
  if (!pool) {
    const existing = mem.requests.get(params.id);
    if (!existing) throw new Error('Connection request not found');
    existing.status = params.status;
    if (params.conversationId !== undefined) {
      existing.conversationId = params.conversationId;
    }
    existing.updatedAt = new Date().toISOString();
    return existing;
  }

  const res = await pool.query(
    `UPDATE connection_requests
     SET status = $2,
         conversation_id = COALESCE($3, conversation_id),
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, sender_id, recipient_id, intro_message, status, conversation_id, created_at, updated_at`,
    [params.id, params.status, params.conversationId ?? null],
  );
  const r = res.rows[0];
  return {
    id: r.id,
    senderId: r.sender_id,
    recipientId: r.recipient_id,
    introMessage: r.intro_message ?? '',
    status: r.status,
    conversationId: r.conversation_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function listConnectionsForUser(userId: string): Promise<ConnectionWithProfile[]> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const out: ConnectionWithProfile[] = [];
    for (const r of mem.requests.values()) {
      if (r.senderId !== userId && r.recipientId !== userId) continue;
      if (r.status === 'withdrawn' || r.status === 'declined') continue;
      const otherId = r.senderId === userId ? r.recipientId : r.senderId;
      const blockDir = await getBlockDirectionForPair(userId, otherId);
      if (r.status === 'pending' && (blockDir.blockedByMe || blockDir.blockedByOther)) continue;
      const otherUser = mem.users.get(otherId);
      const otherProfile = mem.profiles.get(otherId);
      if (!otherUser || !otherProfile) continue;
      const isAi = otherUser.firebaseUid.startsWith('ai-persona-');
      const isAnyBlocked = blockDir.blockedByMe || blockDir.blockedByOther;
      const loc = formatPublicLocation({
        country: otherProfile.country,
        state: otherProfile.state,
        locationVisibility: otherProfile.locationVisibility,
        ageGroup: otherUser.ageGroup,
      });
      out.push({
        ...r,
        blockedByMe: blockDir.blockedByMe,
        blockedByMeAt: blockDir.blockedByMeAt,
        blockedByOther: blockDir.blockedByOther,
        otherUser: {
          userId: otherId,
          firebaseUid: otherUser.firebaseUid,
          displayName: otherProfile.displayName,
          avatarUrl: isAi ? null : otherProfile.avatarUrl,
          avatarType: isAi ? 'generated' : otherProfile.avatarType,
          age: otherProfile.age ?? otherUser.age ?? null,
          gender:
            otherProfile.gender !== 'unspecified'
              ? otherProfile.gender
              : (otherUser.gender ?? 'unspecified'),
          roleStatus: otherProfile.roleStatus ?? 'unspecified',
          country: loc.country,
          state: loc.state,
          regionVerified: Boolean(otherProfile.regionVerified),
          goalsText: otherProfile.goalsText,
          experienceText: otherProfile.experienceText,
          interests: otherProfile.interests,
          connectionPreferences: otherProfile.connectionPreferences,
          commitmentLevel: otherProfile.commitmentLevel,
          availability: otherProfile.availability,
          profilePrompts: otherProfile.profilePrompts ?? [],
          activeToday:
            !isAi &&
            !isAnyBlocked &&
            (isWithin24Hours(otherUser.updatedAt) || isWithin24Hours(otherProfile.updatedAt)),
          showOnlineStatus: !isAnyBlocked && otherProfile.showOnlineStatus,
        },
      });
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT cr.id, cr.sender_id, cr.recipient_id, cr.intro_message, cr.status,
            cr.conversation_id, cr.created_at, cr.updated_at,
            u.id AS other_user_id, u.firebase_uid AS other_firebase_uid, u.age_group AS other_age_group,
            COALESCE(p.age, u.age) AS age,
            CASE WHEN p.gender <> 'unspecified' THEN p.gender ELSE u.gender END AS gender,
            p.role_status, p.country, p.state, p.location_visibility, p.region_verified,
            GREATEST(u.updated_at, p.updated_at) AS other_last_active_at,
            p.display_name, p.avatar_url, p.avatar_type, p.goals_text,
            p.experience_text, p.interests, p.connection_preferences,
            p.commitment_level, p.availability, p.profile_prompts, p.show_online_status,
            b_me.created_at AS blocked_by_me_at,
            (b_other.blocker_id IS NOT NULL) AS blocked_by_other
     FROM connection_requests cr
     JOIN users u ON u.id = CASE WHEN cr.sender_id = $1 THEN cr.recipient_id ELSE cr.sender_id END
     JOIN profiles p ON p.user_id = u.id
     LEFT JOIN blocks b_me ON b_me.blocker_id = $1 AND b_me.blocked_id = u.id
     LEFT JOIN blocks b_other ON b_other.blocker_id = u.id AND b_other.blocked_id = $1
     WHERE (cr.sender_id = $1 OR cr.recipient_id = $1)
       AND (
         cr.status = 'accepted'
         OR (cr.status = 'pending' AND b_me.blocker_id IS NULL AND b_other.blocker_id IS NULL)
       )
     ORDER BY cr.updated_at DESC`,
    [userId],
  );

  return res.rows.map((r) => {
    const isAi = String(r.other_firebase_uid || '').startsWith('ai-persona-');
    const blockedByMeAt =
      r.blocked_by_me_at instanceof Date ? r.blocked_by_me_at.toISOString() : null;
    const blockedByMe = Boolean(blockedByMeAt);
    const blockedByOther = Boolean(r.blocked_by_other);
    const isAnyBlocked = blockedByMe || blockedByOther;
    const loc = formatPublicLocation({
      country: r.country,
      state: r.state,
      locationVisibility: (r.location_visibility ?? 'state_country') as LocationVisibility,
      ageGroup: (r.other_age_group ?? 'adult_18_plus') as AgeGroup,
    });
    return {
      id: r.id,
      senderId: r.sender_id,
      recipientId: r.recipient_id,
      introMessage: r.intro_message ?? '',
      status: r.status,
      conversationId: r.conversation_id,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      blockedByMe,
      blockedByMeAt,
      blockedByOther,
      otherUser: {
        userId: r.other_user_id,
        firebaseUid: r.other_firebase_uid,
        displayName: r.display_name,
        avatarUrl: isAi ? null : r.avatar_url,
        avatarType: isAi ? 'generated' : r.avatar_type,
        age: typeof r.age === 'number' ? r.age : null,
        gender: r.gender ?? 'unspecified',
        roleStatus: r.role_status ?? 'unspecified',
        country: loc.country,
        state: loc.state,
        regionVerified: Boolean(r.region_verified),
        goalsText: r.goals_text,
        experienceText: r.experience_text ?? '',
        interests: r.interests ?? [],
        connectionPreferences: r.connection_preferences ?? [],
        commitmentLevel: r.commitment_level ?? 'unspecified',
        availability: r.availability ?? 'unspecified',
        profilePrompts: parseProfilePromptsJson(r.profile_prompts),
        activeToday: !isAi && !isAnyBlocked && isWithin24Hours(r.other_last_active_at),
        showOnlineStatus: !isAnyBlocked && r.show_online_status,
      },
    };
  });
}

export async function getUserById(userId: string): Promise<UserRecord | null> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    return mem.users.get(userId) ?? null;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT id, firebase_uid, email, email_verified, age, age_group, gender,
            plan_tier, trial_started_at, trial_ends_at, plus_expires_at,
            razorpay_order_id, razorpay_payment_id, is_active, created_at, updated_at
     FROM users WHERE id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return null;
  return mapUserRow(res.rows[0]);
}

export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  if (blockerId === blockedId) return;
  const pool = getPool();
  if (!pool) {
    const map = mem.blocks.get(blockerId) ?? new Map<string, string>();
    map.set(blockedId, new Date().toISOString());
    mem.blocks.set(blockerId, map);
    return;
  }
  await pool.query(
    `INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [blockerId, blockedId],
  );
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    mem.blocks.get(blockerId)?.delete(blockedId);
    return;
  }
  await pool.query(`DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2`, [
    blockerId,
    blockedId,
  ]);
}

export async function listBlockedUsers(blockerId: string): Promise<BlockedUserRecord[]> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const map = mem.blocks.get(blockerId);
    if (!map) return [];
    const out: BlockedUserRecord[] = [];
    for (const [blockedId, blockedAt] of map.entries()) {
      const p = mem.profiles.get(blockedId);
      const u = mem.users.get(blockedId);
      const isAi = Boolean(u?.firebaseUid.startsWith('ai-persona-'));
      out.push({
        userId: blockedId,
        displayName: p?.displayName ?? 'Member',
        avatarUrl: isAi ? null : (p?.avatarUrl ?? null),
        avatarType: isAi ? 'generated' : (p?.avatarType ?? 'generated'),
        blockedAt,
      });
    }
    return out.sort((a, b) => b.blockedAt.localeCompare(a.blockedAt));
  }

  const res = await pool.query(
    `SELECT b.blocked_id, b.created_at, u.firebase_uid, p.display_name, p.avatar_url, p.avatar_type
     FROM blocks b
     JOIN users u ON u.id = b.blocked_id
     LEFT JOIN profiles p ON p.user_id = b.blocked_id
     WHERE b.blocker_id = $1
     ORDER BY b.created_at DESC`,
    [blockerId],
  );
  return res.rows.map((r) => {
    const isAi = String(r.firebase_uid || '').startsWith('ai-persona-');
    return {
      userId: r.blocked_id,
      displayName: r.display_name || 'FindOne Member',
      avatarUrl: isAi ? null : (r.avatar_url ?? null),
      avatarType: isAi ? 'generated' : (r.avatar_type ?? 'generated'),
      blockedAt: r.created_at.toISOString(),
    };
  });
}

export async function createReport(params: {
  reporterId: string;
  reportedUserId: string;
  reason: string;
  details: string;
}): Promise<void> {
  const pool = getPool();
  if (!pool) {
    mem.reports.push({
      id: crypto.randomUUID(),
      ...params,
      createdAt: new Date().toISOString(),
    });
    return;
  }
  await pool.query(
    `INSERT INTO reports (reporter_id, reported_user_id, reason, details) VALUES ($1, $2, $3, $4)`,
    [params.reporterId, params.reportedUserId, params.reason, params.details],
  );
}

export async function createNotification(params: {
  userId: string;
  type: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const list = mem.notifications.get(params.userId) ?? [];
    list.unshift({
      id: crypto.randomUUID(),
      userId: params.userId,
      type: params.type,
      title: params.title,
      body: params.body,
      metadata: params.metadata ?? {},
      isRead: false,
      createdAt: new Date().toISOString(),
    });
    mem.notifications.set(params.userId, list);
    return;
  }
  await pool.query(
    `INSERT INTO notifications (user_id, type, title, body, metadata) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [params.userId, params.type, params.title, params.body, JSON.stringify(params.metadata ?? {})],
  );
}

export async function listNotifications(userId: string): Promise<NotificationRecord[]> {
  const pool = getPool();
  if (!pool) {
    return mem.notifications.get(userId) ?? [];
  }
  const res = await pool.query(
    `SELECT id, user_id, type, title, body, metadata, is_read, created_at
     FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [userId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    type: r.type,
    title: r.title,
    body: r.body,
    metadata: r.metadata ?? {},
    isRead: r.is_read,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function markNotificationRead(userId: string, notificationId: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const list = mem.notifications.get(userId) ?? [];
    const found = list.find((n) => n.id === notificationId);
    if (found) found.isRead = true;
    return;
  }
  await pool.query(`UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2`, [
    notificationId,
    userId,
  ]);
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const list = mem.notifications.get(userId) ?? [];
    for (const item of list) item.isRead = true;
    return;
  }
  await pool.query(`UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE`, [
    userId,
  ]);
}

export async function getConversationGoal(conversationId: string): Promise<SharedGoalRecord | null> {
  const pool = getPool();
  if (!pool) {
    return mem.conversationGoals.get(conversationId) ?? null;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT conversation_id, title, status, created_by_uid, last_checkin_by_uid, last_checkin_at, updated_at
     FROM conversation_goals WHERE conversation_id = $1`,
    [conversationId],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    conversationId: r.conversation_id,
    title: r.title,
    status: r.status as WeeklyGoalStatus,
    createdByUid: r.created_by_uid,
    lastCheckinByUid: r.last_checkin_by_uid ?? null,
    lastCheckinAt: r.last_checkin_at ? r.last_checkin_at.toISOString() : null,
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function upsertConversationGoal(params: {
  conversationId: string;
  title: string;
  status: WeeklyGoalStatus;
  createdByUid: string;
  lastCheckinByUid?: string | null;
  lastCheckinAt?: string | null;
}): Promise<SharedGoalRecord> {
  const pool = getPool();
  const nowIso = new Date().toISOString();
  if (!pool) {
    const rec: SharedGoalRecord = {
      conversationId: params.conversationId,
      title: params.title,
      status: params.status,
      createdByUid: params.createdByUid,
      lastCheckinByUid: params.lastCheckinByUid ?? null,
      lastCheckinAt: params.lastCheckinAt ?? null,
      updatedAt: nowIso,
    };
    mem.conversationGoals.set(params.conversationId, rec);
    return rec;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `INSERT INTO conversation_goals (
       conversation_id, title, status, created_by_uid, last_checkin_by_uid, last_checkin_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (conversation_id) DO UPDATE SET
       title = EXCLUDED.title,
       status = EXCLUDED.status,
       last_checkin_by_uid = COALESCE(EXCLUDED.last_checkin_by_uid, conversation_goals.last_checkin_by_uid),
       last_checkin_at = COALESCE(EXCLUDED.last_checkin_at, conversation_goals.last_checkin_at),
       updated_at = NOW()
     RETURNING conversation_id, title, status, created_by_uid, last_checkin_by_uid, last_checkin_at, updated_at`,
    [
      params.conversationId,
      params.title.slice(0, 160),
      params.status,
      params.createdByUid,
      params.lastCheckinByUid ?? null,
      params.lastCheckinAt ?? null,
    ],
  );
  const r = res.rows[0];
  return {
    conversationId: r.conversation_id,
    title: r.title,
    status: r.status as WeeklyGoalStatus,
    createdByUid: r.created_by_uid,
    lastCheckinByUid: r.last_checkin_by_uid ?? null,
    lastCheckinAt: r.last_checkin_at ? r.last_checkin_at.toISOString() : null,
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function deleteConversationGoal(conversationId: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    mem.conversationGoals.delete(conversationId);
    return;
  }
  await ensureAiPersonaTables();
  await pool.query(`DELETE FROM conversation_goals WHERE conversation_id = $1`, [conversationId]);
}

export async function deleteUserAccount(userId: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const user = mem.users.get(userId);
    if (user) {
      mem.usersByUid.delete(user.firebaseUid);
    }
    mem.users.delete(userId);
    mem.profiles.delete(userId);
    mem.skipped.delete(userId);
    mem.blocks.delete(userId);
    mem.notifications.delete(userId);
    for (const [id, r] of mem.requests.entries()) {
      if (r.senderId === userId || r.recipientId === userId) {
        mem.requests.delete(id);
      }
    }
    return;
  }
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
}

export async function saveAiPersonaRecord(
  persona: Omit<AiPersonaDbRecord, 'createdAt'>,
): Promise<AiPersonaDbRecord> {
  const pool = getPool();
  const now = new Date().toISOString();
  const cleanPrompts = (persona.profilePrompts ?? []).slice(0, 3);
  const country = (persona.country ?? 'India').slice(0, 80);
  const state = (persona.state ?? 'Delhi').slice(0, 80);
  if (!pool) {
    const rec: AiPersonaDbRecord = {
      ...persona,
      country,
      state,
      profilePrompts: cleanPrompts,
      createdAt: now,
    };
    mem.aiPersonas.set(persona.userId, rec);
    mem.aiPersonasByUid.set(persona.firebaseUid, persona.userId);
    return rec;
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `INSERT INTO ai_personas (
       user_id, firebase_uid, display_name, age, country, state, city, university_or_center,
       neighborhood, vibe_summary, goals_text, experience_text, interests, profile_prompts,
       preferred_language, language_mode, reply_cadence, personality_style, timezone_offset_minutes
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17, $18, $19)
     ON CONFLICT (user_id) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       age = EXCLUDED.age,
       country = EXCLUDED.country,
       state = EXCLUDED.state,
       city = EXCLUDED.city,
       university_or_center = EXCLUDED.university_or_center,
       neighborhood = EXCLUDED.neighborhood,
       vibe_summary = EXCLUDED.vibe_summary,
       goals_text = EXCLUDED.goals_text,
       experience_text = EXCLUDED.experience_text,
       interests = EXCLUDED.interests,
       profile_prompts = EXCLUDED.profile_prompts,
       preferred_language = COALESCE(EXCLUDED.preferred_language, ai_personas.preferred_language),
       language_mode = COALESCE(EXCLUDED.language_mode, ai_personas.language_mode),
       reply_cadence = COALESCE(EXCLUDED.reply_cadence, ai_personas.reply_cadence),
       personality_style = COALESCE(EXCLUDED.personality_style, ai_personas.personality_style),
       timezone_offset_minutes = COALESCE(EXCLUDED.timezone_offset_minutes, ai_personas.timezone_offset_minutes)
     RETURNING user_id, firebase_uid, display_name, age, country, state, city, university_or_center,
               neighborhood, vibe_summary, goals_text, experience_text, interests, profile_prompts,
               preferred_language, language_mode, reply_cadence, personality_style, timezone_offset_minutes,
               created_at`,
    [
      persona.userId,
      persona.firebaseUid,
      persona.displayName.slice(0, 80),
      persona.age,
      country,
      state,
      persona.city.slice(0, 80),
      persona.universityOrCenter.slice(0, 160),
      persona.neighborhood.slice(0, 120),
      persona.vibeSummary,
      persona.goalsText,
      persona.experienceText,
      persona.interests,
      JSON.stringify(cleanPrompts),
      persona.preferredLanguage ?? null,
      persona.languageMode ?? null,
      persona.replyCadence ?? null,
      persona.personalityStyle ?? null,
      persona.timezoneOffsetMinutes ?? null,
    ],
  );
  const r = res.rows[0];
  return mapAiPersonaRow(r);
}

function mapAiPersonaRow(r: Record<string, unknown>): AiPersonaDbRecord {
  return {
    userId: String(r.user_id),
    firebaseUid: String(r.firebase_uid),
    displayName: String(r.display_name),
    age: Number(r.age ?? 21),
    country: r.country ? String(r.country) : 'India',
    state: r.state ? String(r.state) : 'Delhi',
    city: String(r.city ?? ''),
    universityOrCenter: String(r.university_or_center ?? ''),
    neighborhood: String(r.neighborhood ?? ''),
    vibeSummary: String(r.vibe_summary ?? ''),
    goalsText: String(r.goals_text ?? ''),
    experienceText: String(r.experience_text ?? ''),
    interests: Array.isArray(r.interests) ? (r.interests as string[]) : [],
    profilePrompts: parseProfilePromptsJson(r.profile_prompts),
    preferredLanguage: r.preferred_language ? String(r.preferred_language) : undefined,
    languageMode: (r.language_mode as AiPersonaDbRecord['languageMode']) ?? undefined,
    replyCadence: (r.reply_cadence as AiPersonaDbRecord['replyCadence']) ?? undefined,
    personalityStyle: r.personality_style ? String(r.personality_style) : undefined,
    timezoneOffsetMinutes:
      typeof r.timezone_offset_minutes === 'number' ? r.timezone_offset_minutes : undefined,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  };
}

export async function getAiPersonaByFirebaseUid(
  firebaseUid: string,
): Promise<AiPersonaDbRecord | null> {
  const pool = getPool();
  if (!pool) {
    const id = mem.aiPersonasByUid.get(firebaseUid);
    return id ? mem.aiPersonas.get(id) ?? null : null;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT user_id, firebase_uid, display_name, age, country, state, city, university_or_center,
            neighborhood, vibe_summary, goals_text, experience_text, interests, profile_prompts,
            preferred_language, language_mode, reply_cadence, personality_style, timezone_offset_minutes,
            created_at
     FROM ai_personas WHERE firebase_uid = $1`,
    [firebaseUid],
  );
  if (res.rowCount === 0) return null;
  return mapAiPersonaRow(res.rows[0]);
}

export async function getAiPersonaByUserId(
  userId: string,
): Promise<AiPersonaDbRecord | null> {
  const pool = getPool();
  if (!pool) {
    return mem.aiPersonas.get(userId) ?? null;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT user_id, firebase_uid, display_name, age, country, state, city, university_or_center,
            neighborhood, vibe_summary, goals_text, experience_text, interests, profile_prompts,
            preferred_language, language_mode, reply_cadence, personality_style, timezone_offset_minutes,
            created_at
     FROM ai_personas WHERE user_id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return null;
  return mapAiPersonaRow(res.rows[0]);
}

export async function getSeenAiExposures(
  viewerKeys: string[],
): Promise<{ userIds: string[]; displayNames: string[] }> {
  const cleanKeys = Array.from(new Set(viewerKeys.map((k) => k.trim()).filter(Boolean)));
  if (cleanKeys.length === 0) {
    return { userIds: [], displayNames: [] };
  }

  const pool = getPool();
  if (!pool) {
    const idSet = new Set<string>();
    const nameSet = new Set<string>();
    for (const key of cleanKeys) {
      for (const item of mem.aiExposures.get(key) ?? []) {
        const u = mem.users.get(item.aiUserId);
        const isAi = Boolean(u?.firebaseUid.startsWith('ai-persona-') || mem.aiPersonas.has(item.aiUserId));
        if (!isAi) continue;
        idSet.add(item.aiUserId);
        nameSet.add(item.aiDisplayName);
      }
    }
    return { userIds: Array.from(idSet), displayNames: Array.from(nameSet) };
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT DISTINCT ape.ai_user_id, ape.ai_display_name
     FROM ai_persona_exposures ape
     JOIN users u ON u.id = ape.ai_user_id
     WHERE ape.viewer_key = ANY($1::text[])
       AND u.firebase_uid LIKE 'ai-persona-%'`,
    [cleanKeys],
  );
  return {
    userIds: res.rows.map((r) => String(r.ai_user_id)),
    displayNames: res.rows.map((r) => String(r.ai_display_name)),
  };
}

export async function recordAiExposure(params: {
  viewerKeys: string[];
  aiUserId: string;
  aiDisplayName?: string;
}): Promise<void> {
  const cleanKeys = Array.from(new Set(params.viewerKeys.map((k) => k.trim()).filter(Boolean)));
  if (cleanKeys.length === 0) return;
  if (!(await isAiPersonaUser(params.aiUserId))) {
    return;
  }

  const pool = getPool();
  if (!pool) {
    const name =
      params.aiDisplayName ??
      mem.aiPersonas.get(params.aiUserId)?.displayName ??
      mem.profiles.get(params.aiUserId)?.displayName ??
      'AI Persona';
    for (const key of cleanKeys) {
      const list = mem.aiExposures.get(key) ?? [];
      if (!list.some((x) => x.aiUserId === params.aiUserId)) {
        list.push({ aiUserId: params.aiUserId, aiDisplayName: name });
        mem.aiExposures.set(key, list);
      }
    }
    return;
  }

  await ensureAiPersonaTables();
  let resolvedName = params.aiDisplayName;
  if (!resolvedName) {
    const profile = await getProfileByUserId(params.aiUserId);
    resolvedName = profile?.displayName ?? 'Match';
  }
  const truncatedKeys = cleanKeys.map((k) => k.slice(0, 160));
  await pool.query(
    `INSERT INTO ai_persona_exposures (viewer_key, ai_user_id, ai_display_name)
     SELECT k, $2, $3 FROM unnest($1::text[]) AS k
     ON CONFLICT (viewer_key, ai_user_id) DO NOTHING`,
    [truncatedKeys, params.aiUserId, resolvedName.slice(0, 80)],
  );
}

function pickNextAiThreshold(): number {
  return crypto.randomInt(2, 4); // 2 or 3 real users before interleaving an AI profile
}

export async function getDiscoveryPacing(viewerKey: string): Promise<DiscoveryPacingState> {
  const cleanKey = viewerKey.trim().slice(0, 160) || 'anon';
  const pool = getPool();

  if (!pool) {
    const existing = mem.discoveryPacing.get(cleanKey);
    if (existing) return existing;
    const created: DiscoveryPacingState = {
      viewerKey: cleanKey,
      realShownSinceAi: 0,
      nextAiAfter: pickNextAiThreshold(),
      totalRealShown: 0,
      totalAiShown: 0,
    };
    mem.discoveryPacing.set(cleanKey, created);
    return created;
  }

  await ensureAiPersonaTables();
  const initialThreshold = pickNextAiThreshold();
  const res = await pool.query(
    `INSERT INTO discovery_pacing (viewer_key, real_shown_since_ai, next_ai_after, total_real_shown, total_ai_shown)
     VALUES ($1, 0, $2, 0, 0)
     ON CONFLICT (viewer_key) DO UPDATE SET viewer_key = discovery_pacing.viewer_key
     RETURNING viewer_key, real_shown_since_ai, next_ai_after, total_real_shown, total_ai_shown`,
    [cleanKey, initialThreshold],
  );
  const r = res.rows[0];
  return {
    viewerKey: r.viewer_key,
    realShownSinceAi: Number(r.real_shown_since_ai ?? 0),
    nextAiAfter: Math.max(2, Math.min(3, Number(r.next_ai_after ?? 2))),
    totalRealShown: Number(r.total_real_shown ?? 0),
    totalAiShown: Number(r.total_ai_shown ?? 0),
  };
}

export async function recordDiscoveryShown(
  viewerKey: string,
  kind: 'real' | 'ai',
): Promise<DiscoveryPacingState> {
  const cleanKey = viewerKey.trim().slice(0, 160) || 'anon';
  const pool = getPool();
  const nextThreshold = pickNextAiThreshold();

  if (!pool) {
    const cur = await getDiscoveryPacing(cleanKey);
    const updated: DiscoveryPacingState =
      kind === 'real'
        ? {
            ...cur,
            realShownSinceAi: cur.realShownSinceAi + 1,
            totalRealShown: cur.totalRealShown + 1,
          }
        : {
            ...cur,
            realShownSinceAi: 0,
            nextAiAfter: nextThreshold,
            totalAiShown: cur.totalAiShown + 1,
          };
    mem.discoveryPacing.set(cleanKey, updated);
    return updated;
  }

  await ensureAiPersonaTables();
  const res =
    kind === 'real'
      ? await pool.query(
          `INSERT INTO discovery_pacing (viewer_key, real_shown_since_ai, next_ai_after, total_real_shown, total_ai_shown)
           VALUES ($1, 1, $2, 1, 0)
           ON CONFLICT (viewer_key) DO UPDATE SET
             real_shown_since_ai = discovery_pacing.real_shown_since_ai + 1,
             total_real_shown = discovery_pacing.total_real_shown + 1,
             updated_at = NOW()
           RETURNING viewer_key, real_shown_since_ai, next_ai_after, total_real_shown, total_ai_shown`,
          [cleanKey, nextThreshold],
        )
      : await pool.query(
          `INSERT INTO discovery_pacing (viewer_key, real_shown_since_ai, next_ai_after, total_real_shown, total_ai_shown)
           VALUES ($1, 0, $2, 0, 1)
           ON CONFLICT (viewer_key) DO UPDATE SET
             real_shown_since_ai = 0,
             next_ai_after = $2,
             total_ai_shown = discovery_pacing.total_ai_shown + 1,
             updated_at = NOW()
           RETURNING viewer_key, real_shown_since_ai, next_ai_after, total_real_shown, total_ai_shown`,
          [cleanKey, nextThreshold],
        );

  const r = res.rows[0];
  return {
    viewerKey: r.viewer_key,
    realShownSinceAi: Number(r.real_shown_since_ai ?? 0),
    nextAiAfter: Math.max(2, Math.min(3, Number(r.next_ai_after ?? 2))),
    totalRealShown: Number(r.total_real_shown ?? 0),
    totalAiShown: Number(r.total_ai_shown ?? 0),
  };
}

export async function resetDiscoveryPacingToReal(viewerKey: string): Promise<void> {
  const cleanKey = viewerKey.trim().slice(0, 160) || 'anon';
  const pool = getPool();
  if (!pool) {
    const cur = await getDiscoveryPacing(cleanKey);
    mem.discoveryPacing.set(cleanKey, {
      ...cur,
      realShownSinceAi: 0,
      totalRealShown: 0,
      totalAiShown: 0,
    });
    return;
  }
  await ensureAiPersonaTables();
  await pool.query(
    `UPDATE discovery_pacing
     SET real_shown_since_ai = 0,
         total_real_shown = 0,
         total_ai_shown = 0,
         updated_at = NOW()
     WHERE viewer_key = $1`,
    [cleanKey],
  );
}

function mapAiChatScheduleRow(r: Record<string, unknown>): AiChatScheduleRecord {
  const toIso = (v: unknown): string | null => {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString();
    return String(v);
  };
  return {
    conversationId: String(r.conversation_id),
    aiUid: String(r.ai_uid),
    humanUid: String(r.human_uid),
    humanDisplayName: String(r.human_display_name ?? 'Friend'),
    status: r.status === 'offline' ? 'offline' : 'available',
    offlineUntil: toIso(r.offline_until),
    sessionRepliesSent: Number(r.session_replies_sent ?? 0),
    sessionReplyLimit: Math.max(1, Number(r.session_reply_limit ?? 3)),
    pendingReplyAt: toIso(r.pending_reply_at),
    returnedFromOffline: Boolean(r.returned_from_offline),
    proactiveCount: Math.max(0, Number(r.proactive_count ?? 0)),
    nextProactiveAt: toIso(r.next_proactive_at),
    lastHumanMsgAt: toIso(r.last_human_msg_at),
    updatedAt: toIso(r.updated_at) ?? new Date().toISOString(),
  };
}

export async function getAiChatSchedule(
  conversationId: string,
): Promise<AiChatScheduleRecord | null> {
  const pool = getPool();
  if (!pool) {
    return mem.aiChatSchedules.get(conversationId) ?? null;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT conversation_id, ai_uid, human_uid, human_display_name, status, offline_until,
            session_replies_sent, session_reply_limit, pending_reply_at, returned_from_offline,
            proactive_count, next_proactive_at, last_human_msg_at, updated_at
     FROM ai_chat_schedules WHERE conversation_id = $1`,
    [conversationId],
  );
  if (res.rowCount === 0) return null;
  return mapAiChatScheduleRow(res.rows[0]);
}

export async function upsertAiChatSchedule(
  record: Omit<AiChatScheduleRecord, 'updatedAt'>,
): Promise<AiChatScheduleRecord> {
  const pool = getPool();
  const nowIso = new Date().toISOString();
  if (!pool) {
    const saved: AiChatScheduleRecord = { ...record, updatedAt: nowIso };
    mem.aiChatSchedules.set(record.conversationId, saved);
    return saved;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `INSERT INTO ai_chat_schedules (
       conversation_id, ai_uid, human_uid, human_display_name, status, offline_until,
       session_replies_sent, session_reply_limit, pending_reply_at, returned_from_offline,
       proactive_count, next_proactive_at, last_human_msg_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
     ON CONFLICT (conversation_id) DO UPDATE SET
       ai_uid = EXCLUDED.ai_uid,
       human_uid = EXCLUDED.human_uid,
       human_display_name = EXCLUDED.human_display_name,
       status = EXCLUDED.status,
       offline_until = EXCLUDED.offline_until,
       session_replies_sent = EXCLUDED.session_replies_sent,
       session_reply_limit = EXCLUDED.session_reply_limit,
       pending_reply_at = EXCLUDED.pending_reply_at,
       returned_from_offline = EXCLUDED.returned_from_offline,
       proactive_count = EXCLUDED.proactive_count,
       next_proactive_at = EXCLUDED.next_proactive_at,
       last_human_msg_at = EXCLUDED.last_human_msg_at,
       updated_at = NOW()
     RETURNING conversation_id, ai_uid, human_uid, human_display_name, status, offline_until,
               session_replies_sent, session_reply_limit, pending_reply_at, returned_from_offline,
               proactive_count, next_proactive_at, last_human_msg_at, updated_at`,
    [
      record.conversationId,
      record.aiUid,
      record.humanUid,
      record.humanDisplayName.slice(0, 80),
      record.status,
      record.offlineUntil,
      record.sessionRepliesSent,
      record.sessionReplyLimit,
      record.pendingReplyAt,
      record.returnedFromOffline,
      record.proactiveCount,
      record.nextProactiveAt,
      record.lastHumanMsgAt,
    ],
  );
  return mapAiChatScheduleRow(res.rows[0]);
}

export async function listDueAiChatSchedules(nowMs = Date.now()): Promise<AiChatScheduleRecord[]> {
  const pool = getPool();
  if (!pool) {
    const out: AiChatScheduleRecord[] = [];
    for (const rec of mem.aiChatSchedules.values()) {
      if (rec.pendingReplyAt && new Date(rec.pendingReplyAt).getTime() <= nowMs) {
        out.push(rec);
      }
    }
    return out;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT conversation_id, ai_uid, human_uid, human_display_name, status, offline_until,
            session_replies_sent, session_reply_limit, pending_reply_at, returned_from_offline,
            proactive_count, next_proactive_at, last_human_msg_at, updated_at
     FROM ai_chat_schedules
     WHERE pending_reply_at IS NOT NULL
       AND pending_reply_at <= $1
     ORDER BY pending_reply_at ASC
     LIMIT 25`,
    [new Date(nowMs).toISOString()],
  );
  return res.rows.map(mapAiChatScheduleRow);
}

export async function claimDueAiChatSchedule(
  conversationId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const pool = getPool();
  if (!pool) {
    const rec = mem.aiChatSchedules.get(conversationId);
    if (!rec?.pendingReplyAt || new Date(rec.pendingReplyAt).getTime() > nowMs) return false;
    rec.pendingReplyAt = null;
    rec.updatedAt = new Date().toISOString();
    return true;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `UPDATE ai_chat_schedules
     SET pending_reply_at = NULL, updated_at = NOW()
     WHERE conversation_id = $1
       AND pending_reply_at IS NOT NULL
       AND pending_reply_at <= $2`,
    [conversationId, new Date(nowMs).toISOString()],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function listDueProactiveAiChats(
  nowMs = Date.now(),
): Promise<AiChatScheduleRecord[]> {
  const pool = getPool();
  if (!pool) {
    const out: AiChatScheduleRecord[] = [];
    for (const rec of mem.aiChatSchedules.values()) {
      const offlineMs = rec.offlineUntil ? new Date(rec.offlineUntil).getTime() : 0;
      if (
        rec.nextProactiveAt &&
        new Date(rec.nextProactiveAt).getTime() <= nowMs &&
        !rec.pendingReplyAt &&
        rec.proactiveCount < 2 &&
        offlineMs <= nowMs
      ) {
        out.push(rec);
      }
    }
    return out;
  }
  await ensureAiPersonaTables();
  const nowIso = new Date(nowMs).toISOString();
  const res = await pool.query(
    `SELECT conversation_id, ai_uid, human_uid, human_display_name, status, offline_until,
            session_replies_sent, session_reply_limit, pending_reply_at, returned_from_offline,
            proactive_count, next_proactive_at, last_human_msg_at, updated_at
     FROM ai_chat_schedules
     WHERE next_proactive_at IS NOT NULL
       AND next_proactive_at <= $1
       AND pending_reply_at IS NULL
       AND proactive_count < 2
       AND (offline_until IS NULL OR offline_until <= $1)
     ORDER BY next_proactive_at ASC
     LIMIT 15`,
    [nowIso],
  );
  return res.rows.map(mapAiChatScheduleRow);
}

export async function claimDueProactiveAiChat(
  conversationId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const pool = getPool();
  if (!pool) {
    const rec = mem.aiChatSchedules.get(conversationId);
    if (
      !rec?.nextProactiveAt ||
      new Date(rec.nextProactiveAt).getTime() > nowMs ||
      rec.pendingReplyAt ||
      rec.proactiveCount >= 2
    ) {
      return false;
    }
    rec.nextProactiveAt = null;
    rec.updatedAt = new Date().toISOString();
    return true;
  }
  await ensureAiPersonaTables();
  const res = await pool.query(
    `UPDATE ai_chat_schedules
     SET next_proactive_at = NULL, updated_at = NOW()
     WHERE conversation_id = $1
       AND next_proactive_at IS NOT NULL
       AND next_proactive_at <= $2
       AND pending_reply_at IS NULL
       AND proactive_count < 2`,
    [conversationId, new Date(nowMs).toISOString()],
  );
  return (res.rowCount ?? 0) > 0;
}
