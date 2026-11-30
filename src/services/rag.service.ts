import pool from "../config/database.js";

export const retrieveCourseData = async (keyword: string) => {
  const result = await pool.query(
    `
    SELECT
      id,
      title,
      description,
      duration_minutes,
      level,
      price_cents,
      learning_objectives,
      prerequisites
    FROM public.courses
    WHERE status = 'published'
    AND (
      title ILIKE $1
      OR description ILIKE $1
    )
    ORDER BY id
    LIMIT 20
    `,
    [`%${keyword}%`]
  );

  return result.rows;
};