-- M8 Migration: Product funnel telemetry ('product' event_type) +
-- Book reading modes ('fiction' | 'nonfiction' | 'academic'), recap script reuse,
-- and last-chatted timestamp for zero-bloat voice/text continuity.
-- Idempotent: safe to re-run on Neon Postgres.

ALTER TABLE telemetry_events
  DROP CONSTRAINT IF EXISTS telemetry_events_event_type_check;

ALTER TABLE telemetry_events
  ADD CONSTRAINT telemetry_events_event_type_check CHECK (
    event_type IN ('span', 'request', 'client_error', 'voice_session', 'rate_limit', 'product')
  );

ALTER TABLE books
  ADD COLUMN IF NOT EXISTS reading_mode TEXT NOT NULL DEFAULT 'fiction',
  ADD COLUMN IF NOT EXISTS last_recap_text TEXT,
  ADD COLUMN IF NOT EXISTS last_recap_chapter INT,
  ADD COLUMN IF NOT EXISTS last_chatted_at TIMESTAMPTZ;

ALTER TABLE books
  DROP CONSTRAINT IF EXISTS books_reading_mode_check;

ALTER TABLE books
  ADD CONSTRAINT books_reading_mode_check CHECK (
    reading_mode IN ('fiction', 'nonfiction', 'academic')
  );
