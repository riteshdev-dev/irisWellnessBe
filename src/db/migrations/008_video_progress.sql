-- Additive video progress tracking. Certificate uniqueness remains on enrollment_id.
-- Historical lesson_progress rows stay completed. Assessment tables are not modified.

ALTER TABLE lesson_progress
  ALTER COLUMN completed_at DROP DEFAULT;

ALTER TABLE lesson_progress
  ALTER COLUMN completed_at DROP NOT NULL;

ALTER TABLE lesson_progress
  ADD COLUMN IF NOT EXISTS last_position_seconds DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE lesson_progress
  ADD COLUMN IF NOT EXISTS duration_seconds DOUBLE PRECISION;

ALTER TABLE lesson_progress
  ADD COLUMN IF NOT EXISTS watched_seconds DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE lesson_progress
  ADD COLUMN IF NOT EXISTS watched_ranges JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE lesson_progress
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
