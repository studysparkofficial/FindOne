-- ==============================================================================
-- FindOne PostgreSQL + pgvector Schema
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- Users table (linked to Firebase Authentication)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid VARCHAR(128) NOT NULL UNIQUE,
  email VARCHAR(320),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  age INT CHECK (age IS NULL OR (age >= 13 AND age <= 120)),
  age_group VARCHAR(24) NOT NULL DEFAULT 'adult_18_plus'
    CHECK (age_group IN ('minor_13_17', 'adult_18_plus', 'unspecified')),
  gender VARCHAR(24) NOT NULL DEFAULT 'unspecified'
    CHECK (gender IN ('female', 'male', 'non_binary', 'prefer_not_to_say', 'unspecified')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- User Profiles & Semantic Vector Embeddings
-- Note: Only profiles with is_discoverable = TRUE AND consent_discoverable = TRUE
-- are eligible to appear in match discovery.
CREATE TABLE IF NOT EXISTS profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name VARCHAR(80) NOT NULL,
  avatar_url TEXT,
  avatar_type VARCHAR(16) NOT NULL DEFAULT 'generated'
    CHECK (avatar_type IN ('uploaded', 'generated')),
  age INT CHECK (age IS NULL OR (age >= 13 AND age <= 120)),
  gender VARCHAR(24) NOT NULL DEFAULT 'unspecified'
    CHECK (gender IN ('female', 'male', 'non_binary', 'prefer_not_to_say', 'unspecified')),
  role_status VARCHAR(24) NOT NULL DEFAULT 'unspecified'
    CHECK (role_status IN ('student', 'worker', 'founder', 'freelancer', 'unspecified')),
  goals_text TEXT NOT NULL,
  experience_text TEXT DEFAULT '',
  interests TEXT[] NOT NULL DEFAULT '{}',
  connection_preferences TEXT[] NOT NULL DEFAULT '{}',
  commitment_level VARCHAR(24) NOT NULL DEFAULT 'unspecified'
    CHECK (commitment_level IN ('casual', 'steady', 'deep', 'unspecified')),
  availability VARCHAR(24) NOT NULL DEFAULT 'unspecified'
    CHECK (availability IN ('flexible', 'weekdays', 'weekends', 'evenings', 'unspecified')),
  preferred_language VARCHAR(16) NOT NULL DEFAULT 'en',
  profile_prompts JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_discoverable BOOLEAN NOT NULL DEFAULT FALSE,
  consent_discoverable BOOLEAN NOT NULL DEFAULT FALSE,
  consent_ai_matching BOOLEAN NOT NULL DEFAULT FALSE,
  show_online_status BOOLEAN NOT NULL DEFAULT TRUE,
  embedding vector(1536),
  embedding_model VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- HNSW index for fast cosine similarity search on discoverable profiles
CREATE INDEX IF NOT EXISTS idx_profiles_embedding_hnsw
  ON profiles USING hnsw (embedding vector_cosine_ops)
  WHERE is_discoverable = TRUE AND consent_discoverable = TRUE;

CREATE INDEX IF NOT EXISTS idx_profiles_discoverable
  ON profiles (is_discoverable, consent_discoverable);

-- Skipped / Rejected Matches (excluded from future discovery)
CREATE TABLE IF NOT EXISTS skipped_profiles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skipped_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, skipped_user_id),
  CHECK (user_id <> skipped_user_id)
);

-- Mutual-Consent Connection Requests
CREATE TABLE IF NOT EXISTS connection_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intro_message TEXT DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  conversation_id VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (sender_id <> recipient_id)
);

-- Prevent duplicate active (pending or accepted) requests between the same pair
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_connection_pair
  ON connection_requests (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id))
  WHERE status IN ('pending', 'accepted');

CREATE INDEX IF NOT EXISTS idx_connection_requests_recipient
  ON connection_requests (recipient_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_connection_requests_sender
  ON connection_requests (sender_id, status, created_at DESC);

-- User Blocks (bidirectional exclusion in matching and messaging)
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- User Reports (moderation & safety)
CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason VARCHAR(64) NOT NULL,
  details TEXT DEFAULT '',
  status VARCHAR(24) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- In-app Notifications (e.g. connection request accepted)
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(48) NOT NULL,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications (user_id, is_read, created_at DESC);

-- Shared Weekly Accountability Goals inside conversations
CREATE TABLE IF NOT EXISTS conversation_goals (
  conversation_id VARCHAR(255) PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'on_track', 'completed')),
  created_by_uid VARCHAR(128) NOT NULL,
  last_checkin_by_uid VARCHAR(128),
  last_checkin_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- AI Persona Profiles & Exposure History (prevents repeating the same persona to a user)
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
  profile_prompts JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_persona_exposures (
  viewer_key VARCHAR(160) NOT NULL,
  ai_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ai_display_name VARCHAR(80) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (viewer_key, ai_user_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_persona_exposures_viewer
  ON ai_persona_exposures (viewer_key, created_at DESC);
