-- Theia PostgreSQL + pgvector Schema (Source of Truth)
-- Keep in sync with backend/app/models.py and .agents/agents.md §4.1

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  display_name TEXT,
  avatar_url TEXT,
  bio TEXT,
  location TEXT,
  preferred_language TEXT DEFAULT 'en-IN' NOT NULL,
  preferred_voice TEXT DEFAULT 'ishita_enhi_companion' NOT NULL,
  auto_speak_replies BOOLEAN DEFAULT TRUE NOT NULL,
  daily_goal_minutes INT DEFAULT 15 NOT NULL,
  current_streak INT DEFAULT 0 NOT NULL,
  longest_streak INT DEFAULT 0 NOT NULL,
  last_active_date DATE,
  total_points INT DEFAULT 0 NOT NULL,
  languages_used TEXT[] DEFAULT '{}' NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS books (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  author TEXT,
  status TEXT CHECK (status IN ('reading', 'finished')) DEFAULT 'reading',
  reading_mode TEXT CHECK (reading_mode IN ('fiction', 'nonfiction', 'academic')) DEFAULT 'fiction' NOT NULL,
  current_chapter INT DEFAULT 1,
  rating REAL CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5)),
  posted BOOLEAN DEFAULT FALSE NOT NULL,
  cover_url TEXT,
  blurb TEXT,                  -- From Open Library / Google Books / Wikipedia intro (NEVER sent to drafter)
  subjects TEXT[] DEFAULT '{}',
  last_recap_text TEXT,
  last_recap_chapter INT,
  last_chatted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Episodic, chapter-locked, strictly user-authored thoughts
CREATE TABLE IF NOT EXISTS book_memory (
  id UUID PRIMARY KEY,         -- Client-generated UUIDv4 (idempotency key)
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter INT NOT NULL,
  raw_transcript TEXT NOT NULL,
  cleaned_note TEXT NOT NULL,
  tags TEXT[] DEFAULT '{}',    -- THEORY, QUOTE, REACTION, CRITIQUE
  ai_followup_q TEXT,
  ai_followup_a TEXT,
  drop_followup_qa BOOLEAN DEFAULT FALSE,
  include_in_review BOOLEAN DEFAULT TRUE,
  pinned BOOLEAN DEFAULT FALSE,
  embedding VECTOR(768),       -- EmbeddingGemma 2
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_book_memory_book_chapter
  ON book_memory (book_id, chapter, created_at);

-- Semantic cross-book profile (TONE/STYLE ONLY)
CREATE TABLE IF NOT EXISTS user_memory (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT CHECK (category IN ('writing_voice', 'reading_preference', 'cross_book_anchor')),
  trait TEXT NOT NULL,
  confidence REAL NOT NULL,    -- Write-guard: persist only if >= 0.80
  evidence_count INT DEFAULT 1,
  active BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Append-only draft versions for comment-driven iteration
CREATE TABLE IF NOT EXISTS draft_versions (
  id UUID PRIMARY KEY,
  book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  version INT NOT NULL,
  platform TEXT CHECK (platform IN ('letterboxd', 'x_thread', 'linkedin')),
  review_mode TEXT CHECK (review_mode IN ('short_take', 'deep_editorial')) DEFAULT 'deep_editorial' NOT NULL,
  paragraphs JSONB NOT NULL,   -- [{ "id": "p1", "text": "...", "source_note_ids": ["uuid"] }]
  critic_report JSONB,         -- { "passed": bool, "violations": [...] }
  parent_comment TEXT,
  target_paragraph_id TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_draft_versions_book_version
  ON draft_versions (book_id, version DESC);

-- Reading tracker, streaks, social share & Sarvam multilingual scoring log
CREATE TABLE IF NOT EXISTS reading_activity_logs (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id UUID REFERENCES books(id) ON DELETE SET NULL,
  activity_type TEXT CHECK (
    activity_type IN (
      'thought',
      'chapter',
      'book_finished',
      'review_drafted',
      'review_shared',
      'translation',
      'reading_session'
    )
  ) NOT NULL,
  platform TEXT,
  language_code TEXT,
  minutes INT DEFAULT 0 NOT NULL,
  points INT DEFAULT 0 NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reading_activity_user_created
  ON reading_activity_logs (user_id, created_at DESC);

-- Lightweight product, AI, voice & security telemetry (no raw transcripts or secrets)
CREATE TABLE IF NOT EXISTS telemetry_events (
  id UUID PRIMARY KEY,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('span', 'request', 'client_error', 'voice_session', 'rate_limit', 'product')
  ),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error', 'blocked')),
  latency_ms INT,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  book_id UUID REFERENCES books(id) ON DELETE SET NULL,
  platform TEXT,
  status_code INT,
  error_message TEXT,
  meta JSONB DEFAULT '{}'::jsonb NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telemetry_created_at
  ON telemetry_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_telemetry_type_name
  ON telemetry_events (event_type, name);

CREATE INDEX IF NOT EXISTS idx_telemetry_user_id
  ON telemetry_events (user_id, created_at DESC);
