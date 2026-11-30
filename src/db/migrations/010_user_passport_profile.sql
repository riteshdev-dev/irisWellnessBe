ALTER TABLE users
  ADD COLUMN IF NOT EXISTS passport_number_ciphertext TEXT,
  ADD COLUMN IF NOT EXISTS passport_number_last4 VARCHAR(4),
  ADD COLUMN IF NOT EXISTS passport_storage_path TEXT,
  ADD COLUMN IF NOT EXISTS passport_original_filename VARCHAR(255),
  ADD COLUMN IF NOT EXISTS passport_mime_type VARCHAR(100),
  ADD COLUMN IF NOT EXISTS passport_file_size INTEGER,
  ADD COLUMN IF NOT EXISTS passport_uploaded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_profile_completed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS profile_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS profile_completion_required BOOLEAN NOT NULL DEFAULT TRUE;

-- Existing accounts stay accessible until enforcement is explicitly enabled.
UPDATE users
SET profile_completion_required = FALSE
WHERE profile_completion_required = TRUE;

CREATE TABLE IF NOT EXISTS passport_access_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id BIGINT NOT NULL REFERENCES users (id),
  target_user_id BIGINT NOT NULL REFERENCES users (id),
  action VARCHAR(40) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS passport_access_target_idx ON passport_access_logs (target_user_id, created_at DESC);
