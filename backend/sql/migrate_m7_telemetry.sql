-- M7 Migration: Lightweight product, AI, voice & security telemetry table
-- Idempotent: safe to re-run against an existing Neon Postgres database.

CREATE TABLE IF NOT EXISTS telemetry_events (
  id UUID PRIMARY KEY,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('span', 'request', 'client_error', 'voice_session', 'rate_limit')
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
