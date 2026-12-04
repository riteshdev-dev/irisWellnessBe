-- Safe additive column widening so structured S3 object keys fit cleanly without truncating paths.
-- Rollback (if all values fit within 160 chars):
--   ALTER TABLE users ALTER COLUMN profile_photo TYPE VARCHAR(160);
--   ALTER TABLE courses ALTER COLUMN thumbnail TYPE VARCHAR(160);
--   ALTER TABLE lessons ALTER COLUMN media_file TYPE VARCHAR(160);

ALTER TABLE users ALTER COLUMN profile_photo TYPE TEXT;
ALTER TABLE courses ALTER COLUMN thumbnail TYPE TEXT;
ALTER TABLE lessons ALTER COLUMN media_file TYPE TEXT;
