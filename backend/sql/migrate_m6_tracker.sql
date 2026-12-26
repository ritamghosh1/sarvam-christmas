-- Migration M6: Tracker, Scoring, Leaderboard, Review Modes & Sarvam Languages
-- Idempotent migration safe to re-run against existing PostgreSQL databases.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS daily_goal_minutes INT DEFAULT 15 NOT NULL,
  ADD COLUMN IF NOT EXISTS current_streak INT DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS longest_streak INT DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS last_active_date DATE,
  ADD COLUMN IF NOT EXISTS total_points INT DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS languages_used TEXT[] DEFAULT '{}' NOT NULL;

ALTER TABLE draft_versions
  ADD COLUMN IF NOT EXISTS review_mode TEXT DEFAULT 'deep_editorial' NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_draft_versions_review_mode'
  ) THEN
    ALTER TABLE draft_versions
      ADD CONSTRAINT ck_draft_versions_review_mode
      CHECK (review_mode IN ('short_take', 'deep_editorial'));
  END IF;
END $$;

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
