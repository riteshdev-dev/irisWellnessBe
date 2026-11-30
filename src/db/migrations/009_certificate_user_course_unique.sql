CREATE UNIQUE INDEX IF NOT EXISTS certificates_user_course_uidx
  ON certificates (user_id, course_id);
