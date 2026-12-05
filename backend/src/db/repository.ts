import crypto from 'node:crypto';
import { env } from '../config/env.js';
import type {
  AgeGroup,
  Availability,
  AvatarType,
  CommitmentLevel,
  ConnectionRequestRecord,
  ConnectionRequestStatus,
  DiscoverableCandidate,
  NotificationRecord,
  ProfileRecord,
  UserRecord,
} from '../types/domain.js';
import { getPool } from './pool.js';

export interface UpsertProfileInput {
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: CommitmentLevel;
  availability: Availability;
  preferredLanguage: string;
  isDiscoverable: boolean;
  consentDiscoverable: boolean;
  consentAiMatching: boolean;
  showOnlineStatus: boolean;
  embedding: number[] | null;
  embeddingModel: string | null;
}

export interface ConnectionWithProfile extends ConnectionRequestRecord {
  otherUser: {
    userId: string;
    firebaseUid: string;
    displayName: string;
    avatarUrl: string | null;
    avatarType: AvatarType;
    goalsText: string;
    experienceText: string;
    interests: string[];
    connectionPreferences: string[];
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
  city: string;
  universityOrCenter: string;
  neighborhood: string;
  vibeSummary: string;
  goalsText: string;
  experienceText: string;
  interests: string[];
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
  blocks: Map<string, Set<string>>;
  requests: Map<string, ConnectionRequestRecord>;
  notifications: Map<string, NotificationRecord[]>;
  reports: Array<{ id: string; reporterId: string; reportedUserId: string; reason: string; details: string; createdAt: string }>;
  aiPersonas: Map<string, AiPersonaDbRecord>;
  aiPersonasByUid: Map<string, string>;
  aiExposures: Map<string, Array<{ aiUserId: string; aiDisplayName: string }>>;
  discoveryPacing: Map<string, DiscoveryPacingState>;
  aiChatSchedules: Map<string, AiChatScheduleRecord>;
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
        UPDATE profiles p
        SET avatar_url = NULL, avatar_type = 'generated', updated_at = NOW()
        FROM users u
        WHERE p.user_id = u.id
          AND u.firebase_uid LIKE 'ai-persona-%'
          AND p.avatar_url IS NOT NULL;
      `);
    })().catch((err) => {
      aiTablesInitPromise = null;
      throw err;
    });
  }
  await aiTablesInitPromise;
}

function seedDevInMemoryIfEmpty() {
  if (env.NODE_ENV === 'production' || mem.users.size > 0) return;

  const samples: Array<{
    id: string;
    uid: string;
    displayName: string;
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

  const now = new Date().toISOString();
  for (const s of samples) {
    mem.users.set(s.id, {
      id: s.id,
      firebaseUid: s.uid,
      email: null,
      emailVerified: true,
      ageGroup: 'adult_18_plus',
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
      goalsText: s.goalsText,
      experienceText: s.experienceText,
      interests: s.interests,
      connectionPreferences: s.connectionPreferences,
      commitmentLevel: s.commitmentLevel,
      availability: s.availability,
      preferredLanguage: s.preferredLanguage,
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
  ageGroup?: AgeGroup;
}): Promise<UserRecord> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const existingId = mem.usersByUid.get(params.firebaseUid);
    if (existingId) {
      const u = mem.users.get(existingId)!;
      u.email = params.email ?? u.email;
      u.emailVerified = params.emailVerified;
      u.updatedAt = new Date().toISOString();
      return u;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const user: UserRecord = {
      id,
      firebaseUid: params.firebaseUid,
      email: params.email,
      emailVerified: params.emailVerified,
      ageGroup: params.ageGroup ?? 'adult_18_plus',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    mem.users.set(id, user);
    mem.usersByUid.set(params.firebaseUid, id);
    return user;
  }

  const res = await pool.query(
    `INSERT INTO users (firebase_uid, email, email_verified, age_group)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (firebase_uid) DO UPDATE
       SET email = COALESCE(EXCLUDED.email, users.email),
           email_verified = EXCLUDED.email_verified,
           updated_at = NOW()
     RETURNING id, firebase_uid, email, email_verified, age_group, is_active, created_at, updated_at`,
    [params.firebaseUid, params.email, params.emailVerified, params.ageGroup ?? 'adult_18_plus'],
  );
  const r = res.rows[0];
  return {
    id: r.id,
    firebaseUid: r.firebase_uid,
    email: r.email,
    emailVerified: r.email_verified,
    ageGroup: r.age_group,
    isActive: r.is_active,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function getProfileByUserId(userId: string): Promise<ProfileRecord | null> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    return mem.profiles.get(userId) ?? null;
  }

  const res = await pool.query(
    `SELECT user_id, display_name, avatar_url, avatar_type, goals_text, experience_text,
            interests, connection_preferences, commitment_level, availability,
            preferred_language, is_discoverable, consent_discoverable, consent_ai_matching,
            show_online_status, embedding_model, created_at, updated_at
     FROM profiles WHERE user_id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    avatarType: r.avatar_type,
    goalsText: r.goals_text,
    experienceText: r.experience_text ?? '',
    interests: r.interests ?? [],
    connectionPreferences: r.connection_preferences ?? [],
    commitmentLevel: r.commitment_level,
    availability: r.availability,
    preferredLanguage: r.preferred_language,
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

  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    const now = new Date().toISOString();
    const existing = mem.profiles.get(userId);
    const record: ProfileRecord = {
      userId,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
      avatarType: input.avatarType,
      goalsText: input.goalsText,
      experienceText: input.experienceText,
      interests: input.interests,
      connectionPreferences: input.connectionPreferences,
      commitmentLevel: input.commitmentLevel,
      availability: input.availability,
      preferredLanguage: input.preferredLanguage,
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

  const vecStr = toPgVector(input.embedding);
  const res = await pool.query(
    `INSERT INTO profiles (
       user_id, display_name, avatar_url, avatar_type, goals_text, experience_text,
       interests, connection_preferences, commitment_level, availability,
       preferred_language, is_discoverable, consent_discoverable, consent_ai_matching,
       show_online_status, embedding, embedding_model
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::vector, $17)
     ON CONFLICT (user_id) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       avatar_url = EXCLUDED.avatar_url,
       avatar_type = EXCLUDED.avatar_type,
       goals_text = EXCLUDED.goals_text,
       experience_text = EXCLUDED.experience_text,
       interests = EXCLUDED.interests,
       connection_preferences = EXCLUDED.connection_preferences,
       commitment_level = EXCLUDED.commitment_level,
       availability = EXCLUDED.availability,
       preferred_language = EXCLUDED.preferred_language,
       is_discoverable = EXCLUDED.is_discoverable,
       consent_discoverable = EXCLUDED.consent_discoverable,
       consent_ai_matching = EXCLUDED.consent_ai_matching,
       show_online_status = EXCLUDED.show_online_status,
       embedding = COALESCE(EXCLUDED.embedding, profiles.embedding),
       embedding_model = COALESCE(EXCLUDED.embedding_model, profiles.embedding_model),
       updated_at = NOW()
     RETURNING user_id, display_name, avatar_url, avatar_type, goals_text, experience_text,
               interests, connection_preferences, commitment_level, availability,
               preferred_language, is_discoverable, consent_discoverable, consent_ai_matching,
               show_online_status, embedding_model, created_at, updated_at`,
    [
      userId,
      input.displayName,
      input.avatarUrl,
      input.avatarType,
      input.goalsText,
      input.experienceText,
      input.interests,
      input.connectionPreferences,
      input.commitmentLevel,
      input.availability,
      input.preferredLanguage,
      effectiveDiscoverable,
      input.consentDiscoverable,
      input.consentAiMatching,
      input.showOnlineStatus,
      vecStr,
      input.embeddingModel,
    ],
  );
  const r = res.rows[0];
  return {
    userId: r.user_id,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    avatarType: r.avatar_type,
    goalsText: r.goals_text,
    experienceText: r.experience_text ?? '',
    interests: r.interests ?? [],
    connectionPreferences: r.connection_preferences ?? [],
    commitmentLevel: r.commitment_level,
    availability: r.availability,
    preferredLanguage: r.preferred_language,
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

async function listDiscoverableCandidatesByKind(params: {
  queryEmbedding: number[] | null;
  limit: number;
  excludedUserIds: string[];
  aiOnly: boolean;
}): Promise<DiscoverableCandidate[]> {
  const { queryEmbedding, limit, excludedUserIds, aiOnly } = params;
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
      out.push({
        userId: profile.userId,
        firebaseUid: user.firebaseUid,
        ageGroup: user.ageGroup,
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
        showOnlineStatus: profile.showOnlineStatus,
        embedding: profile.embedding,
      });
    }
    return out.slice(0, limit);
  }

  const vecStr = toPgVector(queryEmbedding);
  const validExcluded = filterValidUuids(excludedUserIds);
  const uidPredicate = aiOnly
    ? `u.firebase_uid LIKE 'ai-persona-%'`
    : `u.firebase_uid NOT LIKE 'ai-persona-%'`;

  const res = await pool.query(
    `SELECT p.user_id, u.firebase_uid, u.age_group, p.display_name, p.avatar_url,
            p.avatar_type, p.goals_text, p.experience_text, p.interests,
            p.connection_preferences, p.commitment_level, p.availability,
            p.preferred_language, p.show_online_status,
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
    [vecStr, limit, validExcluded],
  );

  return res.rows.map((r) => ({
    userId: r.user_id,
    firebaseUid: r.firebase_uid,
    ageGroup: r.age_group,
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
    showOnlineStatus: r.show_online_status,
    embedding: null,
    vectorSimilarity: typeof r.vector_similarity === 'number' ? r.vector_similarity : undefined,
  }));
}

export async function listDiscoverableCandidates(
  queryEmbedding: number[] | null,
  limit = 50,
  excludedUserIds: string[] = [],
): Promise<DiscoverableCandidate[]> {
  return listDiscoverableCandidatesByKind({
    queryEmbedding,
    limit,
    excludedUserIds,
    aiOnly: false,
  });
}

export async function listDiscoverableAiCandidates(
  queryEmbedding: number[] | null,
  limit = 20,
  excludedUserIds: string[] = [],
): Promise<DiscoverableCandidate[]> {
  return listDiscoverableCandidatesByKind({
    queryEmbedding,
    limit,
    excludedUserIds,
    aiOnly: true,
  });
}

export async function getExcludedUserIdsForUser(userId: string): Promise<Set<string>> {
  const excluded = new Set<string>();
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    mem.skipped.get(userId)?.forEach((id) => excluded.add(id));
    mem.blocks.get(userId)?.forEach((id) => excluded.add(id));
    for (const [blocker, set] of mem.blocks.entries()) {
      if (set.has(userId)) excluded.add(blocker);
    }
    for (const req of mem.requests.values()) {
      if (req.status === 'pending' || req.status === 'accepted' || req.status === 'declined') {
        if (req.senderId === userId) excluded.add(req.recipientId);
        if (req.recipientId === userId) excluded.add(req.senderId);
      }
    }
    return excluded;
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

  for (const r of skippedRes.rows) excluded.add(r.skipped_user_id);
  for (const r of blockedRes.rows) excluded.add(r.other_id);
  for (const r of reqRes.rows) excluded.add(r.other_id);
  return excluded;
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
      if (await isBlockedPair(userId, otherId)) continue;
      const otherUser = mem.users.get(otherId);
      const otherProfile = mem.profiles.get(otherId);
      if (!otherUser || !otherProfile) continue;
      out.push({
        ...r,
        otherUser: {
          userId: otherId,
          firebaseUid: otherUser.firebaseUid,
          displayName: otherProfile.displayName,
          avatarUrl: otherUser.firebaseUid.startsWith('ai-persona-') ? null : otherProfile.avatarUrl,
          avatarType: otherUser.firebaseUid.startsWith('ai-persona-') ? 'generated' : otherProfile.avatarType,
          goalsText: otherProfile.goalsText,
          experienceText: otherProfile.experienceText,
          interests: otherProfile.interests,
          connectionPreferences: otherProfile.connectionPreferences,
          showOnlineStatus: otherProfile.showOnlineStatus,
        },
      });
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  const res = await pool.query(
    `SELECT cr.id, cr.sender_id, cr.recipient_id, cr.intro_message, cr.status,
            cr.conversation_id, cr.created_at, cr.updated_at,
            u.id AS other_user_id, u.firebase_uid AS other_firebase_uid,
            p.display_name, p.avatar_url, p.avatar_type, p.goals_text,
            p.experience_text, p.interests, p.connection_preferences, p.show_online_status
     FROM connection_requests cr
     JOIN users u ON u.id = CASE WHEN cr.sender_id = $1 THEN cr.recipient_id ELSE cr.sender_id END
     JOIN profiles p ON p.user_id = u.id
     WHERE (cr.sender_id = $1 OR cr.recipient_id = $1)
       AND cr.status IN ('pending', 'accepted')
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $1)
       )
     ORDER BY cr.updated_at DESC`,
    [userId],
  );

  return res.rows.map((r) => ({
    id: r.id,
    senderId: r.sender_id,
    recipientId: r.recipient_id,
    introMessage: r.intro_message ?? '',
    status: r.status,
    conversationId: r.conversation_id,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    otherUser: {
      userId: r.other_user_id,
      firebaseUid: r.other_firebase_uid,
      displayName: r.display_name,
      avatarUrl: String(r.other_firebase_uid || '').startsWith('ai-persona-') ? null : r.avatar_url,
      avatarType: String(r.other_firebase_uid || '').startsWith('ai-persona-') ? 'generated' : r.avatar_type,
      goalsText: r.goals_text,
      experienceText: r.experience_text ?? '',
      interests: r.interests ?? [],
      connectionPreferences: r.connection_preferences ?? [],
      showOnlineStatus: r.show_online_status,
    },
  }));
}

export async function getUserById(userId: string): Promise<UserRecord | null> {
  const pool = getPool();
  if (!pool) {
    seedDevInMemoryIfEmpty();
    return mem.users.get(userId) ?? null;
  }
  const res = await pool.query(
    `SELECT id, firebase_uid, email, email_verified, age_group, is_active, created_at, updated_at
     FROM users WHERE id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    id: r.id,
    firebaseUid: r.firebase_uid,
    email: r.email,
    emailVerified: r.email_verified,
    ageGroup: r.age_group,
    isActive: r.is_active,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  if (blockerId === blockedId) return;
  const pool = getPool();
  if (!pool) {
    const set = mem.blocks.get(blockerId) ?? new Set<string>();
    set.add(blockedId);
    mem.blocks.set(blockerId, set);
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
  if (!pool) {
    const rec: AiPersonaDbRecord = { ...persona, createdAt: now };
    mem.aiPersonas.set(persona.userId, rec);
    mem.aiPersonasByUid.set(persona.firebaseUid, persona.userId);
    return rec;
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `INSERT INTO ai_personas (
       user_id, firebase_uid, display_name, age, city, university_or_center,
       neighborhood, vibe_summary, goals_text, experience_text, interests
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (user_id) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       age = EXCLUDED.age,
       city = EXCLUDED.city,
       university_or_center = EXCLUDED.university_or_center,
       neighborhood = EXCLUDED.neighborhood,
       vibe_summary = EXCLUDED.vibe_summary,
       goals_text = EXCLUDED.goals_text,
       experience_text = EXCLUDED.experience_text,
       interests = EXCLUDED.interests
     RETURNING user_id, firebase_uid, display_name, age, city, university_or_center,
               neighborhood, vibe_summary, goals_text, experience_text, interests, created_at`,
    [
      persona.userId,
      persona.firebaseUid,
      persona.displayName.slice(0, 80),
      persona.age,
      persona.city.slice(0, 80),
      persona.universityOrCenter.slice(0, 160),
      persona.neighborhood.slice(0, 120),
      persona.vibeSummary,
      persona.goalsText,
      persona.experienceText,
      persona.interests,
    ],
  );
  const r = res.rows[0];
  return {
    userId: r.user_id,
    firebaseUid: r.firebase_uid,
    displayName: r.display_name,
    age: r.age,
    city: r.city,
    universityOrCenter: r.university_or_center,
    neighborhood: r.neighborhood,
    vibeSummary: r.vibe_summary,
    goalsText: r.goals_text,
    experienceText: r.experience_text,
    interests: r.interests ?? [],
    createdAt: r.created_at.toISOString(),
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
    `SELECT user_id, firebase_uid, display_name, age, city, university_or_center,
            neighborhood, vibe_summary, goals_text, experience_text, interests, created_at
     FROM ai_personas WHERE firebase_uid = $1`,
    [firebaseUid],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    userId: r.user_id,
    firebaseUid: r.firebase_uid,
    displayName: r.display_name,
    age: r.age,
    city: r.city,
    universityOrCenter: r.university_or_center,
    neighborhood: r.neighborhood,
    vibeSummary: r.vibe_summary,
    goalsText: r.goals_text,
    experienceText: r.experience_text,
    interests: r.interests ?? [],
    createdAt: r.created_at.toISOString(),
  };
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
    `SELECT user_id, firebase_uid, display_name, age, city, university_or_center,
            neighborhood, vibe_summary, goals_text, experience_text, interests, created_at
     FROM ai_personas WHERE user_id = $1`,
    [userId],
  );
  if (res.rowCount === 0) return null;
  const r = res.rows[0];
  return {
    userId: r.user_id,
    firebaseUid: r.firebase_uid,
    displayName: r.display_name,
    age: r.age,
    city: r.city,
    universityOrCenter: r.university_or_center,
    neighborhood: r.neighborhood,
    vibeSummary: r.vibe_summary,
    goalsText: r.goals_text,
    experienceText: r.experience_text,
    interests: r.interests ?? [],
    createdAt: r.created_at.toISOString(),
  };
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
        idSet.add(item.aiUserId);
        nameSet.add(item.aiDisplayName);
      }
    }
    return { userIds: Array.from(idSet), displayNames: Array.from(nameSet) };
  }

  await ensureAiPersonaTables();
  const res = await pool.query(
    `SELECT DISTINCT ai_user_id, ai_display_name
     FROM ai_persona_exposures
     WHERE viewer_key = ANY($1::text[])`,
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
