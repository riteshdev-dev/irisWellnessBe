import pool from "../config/database.js";

export interface PageQuery {
  page: number;
  pageSize: number;
  offset: number;
}

export function readWebsitePage(query: Record<string, unknown>, defaultSize = 12, maxSize = 50): PageQuery {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Number(query.pageSize) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export type PublishStatus = "draft" | "published" | "archived" | "cancelled";

export interface ContentRow {
  id: string;
  slug?: string;
  status: string;
  draft_json: Record<string, unknown>;
  published_json: Record<string, unknown> | null;
  display_order?: number;
  is_active?: boolean;
  is_approved?: boolean;
  event_kind?: string;
  start_at?: string | null;
  end_at?: string | null;
  registration_deadline?: string | null;
  seats_capacity?: number | null;
  seats_taken?: number;
  accepts_registration?: boolean;
  course_id?: string | null;
  category_id?: string | null;
  published_at?: string | null;
  created_at: string;
  updated_at: string;
  [key: string]: unknown;
}

const listSql: Record<string, string> = {
  services: `SELECT id::text AS id, slug, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at FROM website_services`,
  programs: `SELECT p.id::text AS id, p.slug, p.status, p.display_order, p.course_id::text AS course_id, c.title AS course_title, p.draft_json, p.published_json, p.published_at, p.created_at, p.updated_at FROM training_programs p LEFT JOIN courses c ON c.id = p.course_id`,
  events: `SELECT id::text AS id, slug, event_kind, status, start_at, end_at, registration_deadline, seats_capacity, seats_taken, accepts_registration, draft_json, published_json, published_at, created_at, updated_at FROM training_events`,
  blogs: `SELECT b.id::text AS id, b.slug, b.status, b.category_id::text AS category_id, cat.name AS category_name, cat.slug AS category_slug, b.draft_json, b.published_json, b.published_at, b.created_at, b.updated_at FROM blogs b LEFT JOIN blog_categories cat ON cat.id = b.category_id`,
  gallery: `SELECT id::text AS id, status, display_order, draft_json, published_json, published_at, created_at, updated_at FROM gallery_images`,
  testimonials: `SELECT id::text AS id, status, is_approved, display_order, draft_json, published_json, published_at, created_at, updated_at FROM testimonials`,
  faqs: `SELECT id::text AS id, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at FROM faqs`,
};

export async function getSettings(preview: boolean) {
  const result = await pool.query(
    `SELECT id, draft_json, published_json, published_at, updated_at FROM website_settings WHERE id = 1`,
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return preview ? row.draft_json : row.published_json ?? row.draft_json;
}

export async function getSettingsAdmin() {
  const result = await pool.query(
    `SELECT id, draft_json, published_json, published_at, updated_at FROM website_settings WHERE id = 1`,
  );
  return result.rows[0] ?? null;
}

export async function saveSettingsDraft(draft: Record<string, unknown>, userId: string | undefined) {
  const result = await pool.query(
    `INSERT INTO website_settings (id, draft_json, updated_by, updated_at)
     VALUES (1, $1::jsonb, $2, NOW())
     ON CONFLICT (id) DO UPDATE SET draft_json = EXCLUDED.draft_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()
     RETURNING id, draft_json, published_json, published_at, updated_at`,
    [JSON.stringify(draft), userId ?? null],
  );
  return result.rows[0];
}

export async function publishSettings(userId: string | undefined) {
  const result = await pool.query(
    `UPDATE website_settings
     SET published_json = draft_json, published_at = NOW(), updated_by = $1, updated_at = NOW()
     WHERE id = 1
     RETURNING id, draft_json, published_json, published_at, updated_at`,
    [userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function getPageBySlug(slug: string, preview: boolean) {
  const result = await pool.query(
    `SELECT id::text AS id, slug, title, status, draft_json, published_json, published_at, updated_at
     FROM website_pages WHERE slug = $1`,
    [slug],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  if (preview) {
    return row;
  }
  if (row.status !== "published" || !row.published_json) {
    return null;
  }
  return row;
}

export async function listPagesAdmin() {
  const result = await pool.query(
    `SELECT id::text AS id, slug, title, status, draft_json, published_json, published_at, updated_at
     FROM website_pages ORDER BY slug`,
  );
  return result.rows;
}

export async function savePageDraft(slug: string, title: string, draft: Record<string, unknown>, userId: string | undefined) {
  const result = await pool.query(
    `UPDATE website_pages
     SET title = $2, draft_json = $3::jsonb, updated_by = $4, updated_at = NOW()
     WHERE slug = $1
     RETURNING id::text AS id, slug, title, status, draft_json, published_json, published_at, updated_at`,
    [slug, title, JSON.stringify(draft), userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishPage(slug: string, userId: string | undefined) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query(
      `SELECT id::text AS id, draft_json FROM website_pages WHERE slug = $1 FOR UPDATE`,
      [slug],
    );
    if (!current.rows[0]) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(
      `INSERT INTO website_content_revisions (entity_type, entity_id, payload, created_by)
       VALUES ('page', $1, $2::jsonb, $3)`,
      [current.rows[0].id, JSON.stringify(current.rows[0].draft_json), userId ?? null],
    );
    const result = await client.query(
      `UPDATE website_pages
       SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
       WHERE slug = $1
       RETURNING id::text AS id, slug, title, status, draft_json, published_json, published_at, updated_at`,
      [slug, userId ?? null],
    );
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function unpublishPage(slug: string, userId: string | undefined) {
  const result = await pool.query(
    `UPDATE website_pages
     SET status = 'draft', updated_by = $2, updated_at = NOW()
     WHERE slug = $1
     RETURNING id::text AS id, slug, title, status, draft_json, published_json, published_at, updated_at`,
    [slug, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function insertRevision(entityType: string, entityId: string, payload: unknown, userId: string | undefined) {
  await pool.query(
    `INSERT INTO website_content_revisions (entity_type, entity_id, payload, created_by)
     VALUES ($1, $2, $3::jsonb, $4)`,
    [entityType, entityId, JSON.stringify(payload), userId ?? null],
  );
}

export async function listPublicServices() {
  const result = await pool.query(
    `${listSql.services}
     WHERE status = 'published' AND is_active = TRUE AND published_json IS NOT NULL
     ORDER BY display_order ASC, created_at ASC`,
  );
  return result.rows;
}

export async function getPublicService(slug: string) {
  const result = await pool.query(
    `${listSql.services} WHERE slug = $1 AND status = 'published' AND is_active = TRUE AND published_json IS NOT NULL`,
    [slug],
  );
  return result.rows[0] ?? null;
}

export async function listAdminContent(
  kind: keyof typeof listSql,
  input: { q?: string; status?: string; page: PageQuery; extra?: Record<string, string | undefined> },
) {
  const prefix = kind === "programs" ? "p." : kind === "blogs" ? "b." : "";
  const filters = ["TRUE"];
  const values: unknown[] = [];
  const q = input.q?.trim();
  if (q) {
    values.push(`%${q}%`);
    if (kind === "services" || kind === "programs" || kind === "events" || kind === "blogs") {
      filters.push(`(${prefix}slug ILIKE $${values.length} OR COALESCE(${prefix}draft_json->>'title', ${prefix}published_json->>'title', '') ILIKE $${values.length})`);
    } else if (kind === "faqs") {
      filters.push(`(COALESCE(draft_json->>'question', published_json->>'question', '') ILIKE $${values.length})`);
    } else if (kind === "testimonials") {
      filters.push(`(COALESCE(draft_json->>'name', published_json->>'name', '') ILIKE $${values.length})`);
    } else {
      filters.push(`(COALESCE(draft_json->>'title', published_json->>'title', '') ILIKE $${values.length})`);
    }
  }
  if (input.status) {
    values.push(input.status);
    filters.push(`${prefix}status = $${values.length}`);
  }
  if (kind === "events" && input.extra?.kind) {
    values.push(input.extra.kind);
    filters.push(`event_kind = $${values.length}`);
  }
  if (kind === "events" && input.extra?.time === "upcoming") {
    filters.push(`(COALESCE(end_at, start_at) IS NULL OR COALESCE(end_at, start_at) >= NOW())`);
  }
  if (kind === "events" && input.extra?.time === "completed") {
    filters.push(`COALESCE(end_at, start_at) < NOW()`);
  }
  if (kind === "blogs" && input.extra?.categoryId) {
    values.push(input.extra.categoryId);
    filters.push(`b.category_id = $${values.length}`);
  }

  const where = filters.join(" AND ");
  const from =
    kind === "programs"
      ? "training_programs p LEFT JOIN courses c ON c.id = p.course_id"
      : kind === "blogs"
        ? "blogs b LEFT JOIN blog_categories cat ON cat.id = b.category_id"
        : kind === "services"
          ? "website_services"
          : kind === "events"
            ? "training_events"
            : kind === "gallery"
              ? "gallery_images"
              : kind === "testimonials"
                ? "testimonials"
                : "faqs";
  const countTable = kind === "programs" || kind === "blogs" ? from : from;
  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total FROM ${countTable} WHERE ${where}`,
    values,
  );
  values.push(input.page.pageSize, input.page.offset);
  const order =
    kind === "blogs"
      ? "ORDER BY COALESCE(b.published_at, b.created_at) DESC"
      : kind === "events"
        ? "ORDER BY start_at DESC NULLS LAST, created_at DESC"
        : "ORDER BY display_order ASC, created_at DESC";
  const result = await pool.query(
    `${listSql[kind]} WHERE ${where} ${order} LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return { items: result.rows, total: countResult.rows[0].total as number };
}

export async function getAdminContent(kind: keyof typeof listSql, id: string) {
  const idCol = kind === "programs" ? "p.id" : kind === "blogs" ? "b.id" : "id";
  const result = await pool.query(`${listSql[kind]} WHERE ${idCol} = $1`, [id]);
  return result.rows[0] ?? null;
}

export async function insertService(input: {
  slug: string;
  draft: Record<string, unknown>;
  isActive: boolean;
  displayOrder: number;
  userId?: string;
}) {
  const result = await pool.query(
    `INSERT INTO website_services (slug, draft_json, is_active, display_order, created_by, updated_by)
     VALUES ($1, $2::jsonb, $3, $4, $5, $5)
     RETURNING id::text AS id, slug, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [input.slug, JSON.stringify(input.draft), input.isActive, input.displayOrder, input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateService(id: string, input: {
  slug: string;
  draft: Record<string, unknown>;
  isActive: boolean;
  displayOrder: number;
  userId?: string;
}) {
  const result = await pool.query(
    `UPDATE website_services
     SET slug = $2, draft_json = $3::jsonb, is_active = $4, display_order = $5, updated_by = $6, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [id, input.slug, JSON.stringify(input.draft), input.isActive, input.displayOrder, input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishService(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE website_services
     SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function archiveService(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE website_services SET status = 'archived', updated_by = $2, updated_at = NOW() WHERE id = $1
     RETURNING id::text AS id, slug, status`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function deleteService(id: string) {
  const result = await pool.query(`DELETE FROM website_services WHERE id = $1 AND status <> 'published'`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function listPublicPrograms() {
  const result = await pool.query(
    `${listSql.programs}
     WHERE p.status = 'published' AND p.published_json IS NOT NULL
     ORDER BY p.display_order ASC, p.created_at ASC`,
  );
  return result.rows;
}

export async function getPublicProgram(slug: string) {
  const result = await pool.query(
    `${listSql.programs} WHERE p.slug = $1 AND p.status = 'published' AND p.published_json IS NOT NULL`,
    [slug],
  );
  return result.rows[0] ?? null;
}

export async function insertProgram(input: {
  slug: string;
  courseId: string | null;
  draft: Record<string, unknown>;
  displayOrder: number;
  userId?: string;
}) {
  const result = await pool.query(
    `INSERT INTO training_programs (slug, course_id, draft_json, display_order, created_by, updated_by)
     VALUES ($1, $2, $3::jsonb, $4, $5, $5)
     RETURNING id::text AS id, slug, course_id::text AS course_id, status, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [input.slug, input.courseId, JSON.stringify(input.draft), input.displayOrder, input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateProgram(id: string, input: {
  slug: string;
  courseId: string | null;
  draft: Record<string, unknown>;
  displayOrder: number;
  userId?: string;
}) {
  const result = await pool.query(
    `UPDATE training_programs
     SET slug = $2, course_id = $3, draft_json = $4::jsonb, display_order = $5, updated_by = $6, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, course_id::text AS course_id, status, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [id, input.slug, input.courseId, JSON.stringify(input.draft), input.displayOrder, input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishProgram(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE training_programs
     SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, status, display_order, draft_json, published_json, published_at, course_id::text AS course_id`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function archiveProgram(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE training_programs SET status = 'archived', updated_by = $2, updated_at = NOW() WHERE id = $1 RETURNING id::text AS id, status`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function listPublicEvents(kind?: "camp" | "workshop", includePast = false) {
  const values: unknown[] = [];
  const filters = [`status = 'published'`, `published_json IS NOT NULL`];
  if (kind) {
    values.push(kind);
    filters.push(`event_kind = $${values.length}`);
  }
  if (!includePast) {
    filters.push(`(end_at IS NULL OR end_at >= NOW())`);
  }
  const result = await pool.query(
    `${listSql.events} WHERE ${filters.join(" AND ")} ORDER BY start_at ASC NULLS LAST`,
    values,
  );
  return result.rows;
}

export async function getPublicEvent(slug: string) {
  const result = await pool.query(
    `${listSql.events} WHERE slug = $1 AND status = 'published' AND published_json IS NOT NULL`,
    [slug],
  );
  return result.rows[0] ?? null;
}

export async function getEventByIdForUpdate(client: import("pg").PoolClient, id: string) {
  const result = await client.query(
    `SELECT id::text AS id, slug, status, start_at, end_at, registration_deadline, seats_capacity, seats_taken, accepts_registration, published_json
     FROM training_events WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function insertEvent(input: {
  slug: string;
  eventKind: "camp" | "workshop";
  startAt: string | null;
  endAt: string | null;
  deadline: string | null;
  seats: number | null;
  accepts: boolean;
  draft: Record<string, unknown>;
  userId?: string;
}) {
  const result = await pool.query(
    `INSERT INTO training_events (
       slug, event_kind, start_at, end_at, registration_deadline, seats_capacity, accepts_registration, draft_json, created_by, updated_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$9)
     RETURNING id::text AS id, slug, event_kind, status, start_at, end_at, registration_deadline, seats_capacity, seats_taken, accepts_registration, draft_json, published_json, published_at, created_at, updated_at`,
    [input.slug, input.eventKind, input.startAt, input.endAt, input.deadline, input.seats, input.accepts, JSON.stringify(input.draft), input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateEvent(id: string, input: {
  slug: string;
  eventKind: "camp" | "workshop";
  startAt: string | null;
  endAt: string | null;
  deadline: string | null;
  seats: number | null;
  accepts: boolean;
  draft: Record<string, unknown>;
  userId?: string;
}) {
  const result = await pool.query(
    `UPDATE training_events SET
       slug = $2, event_kind = $3, start_at = $4, end_at = $5, registration_deadline = $6,
       seats_capacity = $7, accepts_registration = $8, draft_json = $9::jsonb, updated_by = $10, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, event_kind, status, start_at, end_at, registration_deadline, seats_capacity, seats_taken, accepts_registration, draft_json, published_json, published_at, created_at, updated_at`,
    [id, input.slug, input.eventKind, input.startAt, input.endAt, input.deadline, input.seats, input.accepts, JSON.stringify(input.draft), input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishEvent(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE training_events
     SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, event_kind, status, start_at, draft_json, published_json, published_at`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function setEventStatus(id: string, status: "archived" | "cancelled" | "draft", userId?: string) {
  const result = await pool.query(
    `UPDATE training_events SET status = $2, updated_by = $3, updated_at = NOW() WHERE id = $1
     RETURNING id::text AS id, status`,
    [id, status, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function listBlogCategories(activeOnly = false) {
  const result = await pool.query(
    `SELECT id::text AS id, slug, name, description, is_active, created_at, updated_at,
            (SELECT COUNT(*)::int FROM blogs WHERE category_id = blog_categories.id) AS blog_count
     FROM blog_categories
     ${activeOnly ? "WHERE is_active = TRUE" : ""}
     ORDER BY name`,
  );
  return result.rows;
}

export async function insertBlogCategory(input: { slug: string; name: string; description: string; isActive: boolean; userId?: string }) {
  const result = await pool.query(
    `INSERT INTO blog_categories (slug, name, description, is_active, created_by, updated_by)
     VALUES ($1,$2,$3,$4,$5,$5)
     RETURNING id::text AS id, slug, name, description, is_active, created_at, updated_at`,
    [input.slug, input.name, input.description, input.isActive, input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateBlogCategory(id: string, input: { slug: string; name: string; description: string; isActive: boolean; userId?: string }) {
  const result = await pool.query(
    `UPDATE blog_categories
     SET slug = $2, name = $3, description = $4, is_active = $5, updated_by = $6, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, name, description, is_active, created_at, updated_at`,
    [id, input.slug, input.name, input.description, input.isActive, input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function deleteBlogCategory(id: string) {
  const count = await pool.query(`SELECT COUNT(*)::int AS total FROM blogs WHERE category_id = $1`, [id]);
  if ((count.rows[0].total as number) > 0) {
    return { deleted: false, referenced: true };
  }
  const result = await pool.query(`DELETE FROM blog_categories WHERE id = $1`, [id]);
  return { deleted: (result.rowCount ?? 0) > 0, referenced: false };
}

export async function listPublicBlogs(input: { q?: string; category?: string; page: PageQuery }) {
  const filters = [`b.status = 'published'`, `b.published_json IS NOT NULL`];
  const values: unknown[] = [];
  if (input.q?.trim()) {
    values.push(`%${input.q.trim()}%`);
    filters.push(`(b.slug ILIKE $${values.length} OR COALESCE(b.published_json->>'title','') ILIKE $${values.length})`);
  }
  if (input.category) {
    values.push(input.category);
    filters.push(`cat.slug = $${values.length}`);
  }
  const where = filters.join(" AND ");
  const count = await pool.query(`SELECT COUNT(*)::int AS total FROM blogs b LEFT JOIN blog_categories cat ON cat.id = b.category_id WHERE ${where}`, values);
  values.push(input.page.pageSize, input.page.offset);
  const result = await pool.query(
    `${listSql.blogs} WHERE ${where} ORDER BY b.published_at DESC NULLS LAST LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return { items: result.rows, total: count.rows[0].total as number };
}

export async function getPublicBlog(slug: string) {
  const result = await pool.query(
    `${listSql.blogs} WHERE b.slug = $1 AND b.status = 'published' AND b.published_json IS NOT NULL`,
    [slug],
  );
  return result.rows[0] ?? null;
}

export async function insertBlog(input: { slug: string; categoryId: string | null; draft: Record<string, unknown>; userId?: string }) {
  const result = await pool.query(
    `INSERT INTO blogs (slug, category_id, draft_json, created_by, updated_by)
     VALUES ($1,$2,$3::jsonb,$4,$4)
     RETURNING id::text AS id, slug, category_id::text AS category_id, status, draft_json, published_json, published_at, created_at, updated_at`,
    [input.slug, input.categoryId, JSON.stringify(input.draft), input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateBlog(id: string, input: { slug: string; categoryId: string | null; draft: Record<string, unknown>; userId?: string }) {
  const result = await pool.query(
    `UPDATE blogs SET slug = $2, category_id = $3, draft_json = $4::jsonb, updated_by = $5, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, category_id::text AS category_id, status, draft_json, published_json, published_at, created_at, updated_at`,
    [id, input.slug, input.categoryId, JSON.stringify(input.draft), input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishBlog(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE blogs SET published_json = draft_json, status = 'published', published_at = COALESCE(published_at, NOW()), updated_by = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, slug, status, draft_json, published_json, published_at`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function setBlogStatus(id: string, status: "draft" | "archived", userId?: string) {
  const result = await pool.query(
    `UPDATE blogs SET status = $2, updated_by = $3, updated_at = NOW() WHERE id = $1 RETURNING id::text AS id, status`,
    [id, status, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function listPublicGallery() {
  const result = await pool.query(
    `${listSql.gallery} WHERE status = 'published' AND published_json IS NOT NULL ORDER BY display_order ASC, created_at DESC`,
  );
  return result.rows;
}

export async function insertGallery(input: { draft: Record<string, unknown>; displayOrder: number; userId?: string }) {
  const result = await pool.query(
    `INSERT INTO gallery_images (draft_json, display_order, created_by, updated_by)
     VALUES ($1::jsonb, $2, $3, $3)
     RETURNING id::text AS id, status, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [JSON.stringify(input.draft), input.displayOrder, input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateGallery(id: string, input: { draft: Record<string, unknown>; displayOrder: number; userId?: string }) {
  const result = await pool.query(
    `UPDATE gallery_images SET draft_json = $2::jsonb, display_order = $3, updated_by = $4, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, status, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [id, JSON.stringify(input.draft), input.displayOrder, input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishGallery(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE gallery_images SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE id = $1 RETURNING id::text AS id, status, draft_json, published_json`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function archiveGallery(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE gallery_images SET status = 'archived', updated_by = $2, updated_at = NOW() WHERE id = $1 RETURNING id::text AS id, status`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function deleteGalleryIfUnpublished(id: string) {
  const result = await pool.query(`DELETE FROM gallery_images WHERE id = $1 AND status <> 'published'`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function mediaUsageCount(path: string): Promise<number> {
  const result = await pool.query(
    `SELECT (
       (SELECT COUNT(*) FROM website_services WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM training_programs WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM training_events WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM blogs WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM gallery_images WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM testimonials WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM website_pages WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1) +
       (SELECT COUNT(*) FROM website_settings WHERE draft_json::text LIKE $1 OR COALESCE(published_json::text,'') LIKE $1)
     )::int AS total`,
    [`%${path}%`],
  );
  return result.rows[0].total as number;
}

export async function listPublicTestimonials() {
  const result = await pool.query(
    `${listSql.testimonials}
     WHERE status = 'published' AND is_approved = TRUE AND published_json IS NOT NULL
     ORDER BY display_order ASC, created_at DESC`,
  );
  return result.rows;
}

export async function insertTestimonial(input: { draft: Record<string, unknown>; displayOrder: number; isApproved: boolean; userId?: string }) {
  const result = await pool.query(
    `INSERT INTO testimonials (draft_json, display_order, is_approved, created_by, updated_by)
     VALUES ($1::jsonb, $2, $3, $4, $4)
     RETURNING id::text AS id, status, is_approved, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [JSON.stringify(input.draft), input.displayOrder, input.isApproved, input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateTestimonial(id: string, input: { draft: Record<string, unknown>; displayOrder: number; isApproved: boolean; userId?: string }) {
  const result = await pool.query(
    `UPDATE testimonials SET draft_json = $2::jsonb, display_order = $3, is_approved = $4, updated_by = $5, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, status, is_approved, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [id, JSON.stringify(input.draft), input.displayOrder, input.isApproved, input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishTestimonial(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE testimonials SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE id = $1 AND is_approved = TRUE
     RETURNING id::text AS id, status, is_approved, draft_json, published_json`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function archiveTestimonial(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE testimonials SET status = 'archived', updated_by = $2, updated_at = NOW() WHERE id = $1 RETURNING id::text AS id, status`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function listPublicFaqs() {
  const result = await pool.query(
    `${listSql.faqs} WHERE status = 'published' AND is_active = TRUE AND published_json IS NOT NULL ORDER BY display_order ASC`,
  );
  return result.rows;
}

export async function insertFaq(input: { draft: Record<string, unknown>; displayOrder: number; isActive: boolean; userId?: string }) {
  const result = await pool.query(
    `INSERT INTO faqs (draft_json, display_order, is_active, created_by, updated_by)
     VALUES ($1::jsonb, $2, $3, $4, $4)
     RETURNING id::text AS id, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [JSON.stringify(input.draft), input.displayOrder, input.isActive, input.userId ?? null],
  );
  return result.rows[0];
}

export async function updateFaq(id: string, input: { draft: Record<string, unknown>; displayOrder: number; isActive: boolean; userId?: string }) {
  const result = await pool.query(
    `UPDATE faqs SET draft_json = $2::jsonb, display_order = $3, is_active = $4, updated_by = $5, updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, status, is_active, display_order, draft_json, published_json, published_at, created_at, updated_at`,
    [id, JSON.stringify(input.draft), input.displayOrder, input.isActive, input.userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function publishFaq(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE faqs SET published_json = draft_json, status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE id = $1 RETURNING id::text AS id, status, draft_json, published_json`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function deleteFaq(id: string) {
  const result = await pool.query(`DELETE FROM faqs WHERE id = $1 AND status <> 'published'`, [id]);
  return (result.rowCount ?? 0) > 0;
}

export async function archiveFaq(id: string, userId?: string) {
  const result = await pool.query(
    `UPDATE faqs SET status = 'archived', is_active = FALSE, updated_by = $2, updated_at = NOW() WHERE id = $1 RETURNING id::text AS id, status`,
    [id, userId ?? null],
  );
  return result.rows[0] ?? null;
}

export async function insertEnquiry(input: {
  fullName: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  ipHash: string | null;
}) {
  const result = await pool.query(
    `INSERT INTO contact_enquiries (full_name, email, phone, subject, message, ip_hash)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id::text AS id, created_at`,
    [input.fullName, input.email, input.phone, input.subject, input.message, input.ipHash],
  );
  return result.rows[0];
}

export async function recentEnquiryDuplicate(email: string, message: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM contact_enquiries
     WHERE email = $1 AND message = $2 AND created_at > NOW() - INTERVAL '10 minutes'
     LIMIT 1`,
    [email, message],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function listEnquiries(input: { q?: string; status?: string; page: PageQuery }) {
  const filters = ["TRUE"];
  const values: unknown[] = [];
  if (input.q?.trim()) {
    values.push(`%${input.q.trim()}%`);
    filters.push(`(full_name ILIKE $${values.length} OR email ILIKE $${values.length} OR subject ILIKE $${values.length})`);
  }
  if (input.status) {
    values.push(input.status);
    filters.push(`status = $${values.length}`);
  }
  const where = filters.join(" AND ");
  const count = await pool.query(`SELECT COUNT(*)::int AS total FROM contact_enquiries WHERE ${where}`, values);
  values.push(input.page.pageSize, input.page.offset);
  const result = await pool.query(
    `SELECT id::text AS id, full_name, email, phone, subject, message, status, admin_notes, created_at, updated_at
     FROM contact_enquiries WHERE ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return { items: result.rows, total: count.rows[0].total as number };
}

export async function updateEnquiry(id: string, input: { status?: string; adminNotes?: string }) {
  const result = await pool.query(
    `UPDATE contact_enquiries
     SET status = COALESCE($2, status), admin_notes = COALESCE($3, admin_notes), updated_at = NOW()
     WHERE id = $1
     RETURNING id::text AS id, full_name, email, phone, subject, message, status, admin_notes, created_at, updated_at`,
    [id, input.status ?? null, input.adminNotes ?? null],
  );
  return result.rows[0] ?? null;
}

export async function listAllEnquiriesForExport(input: { q?: string; status?: string }) {
  const filters = ["TRUE"];
  const values: unknown[] = [];
  if (input.q?.trim()) {
    values.push(`%${input.q.trim()}%`);
    filters.push(`(full_name ILIKE $${values.length} OR email ILIKE $${values.length} OR subject ILIKE $${values.length})`);
  }
  if (input.status) {
    values.push(input.status);
    filters.push(`status = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT id::text AS id, full_name, email, phone, subject, message, status, admin_notes, created_at
     FROM contact_enquiries WHERE ${filters.join(" AND ")} ORDER BY created_at DESC`,
    values,
  );
  return result.rows;
}

export async function findRegistration(eventId: string, email: string) {
  const result = await pool.query(
    `SELECT id::text AS id, status FROM event_registrations WHERE event_id = $1 AND lower(email) = lower($2)`,
    [eventId, email],
  );
  return result.rows[0] ?? null;
}

export async function insertRegistration(client: import("pg").PoolClient, input: {
  eventId: string;
  fullName: string;
  email: string;
  phone: string;
  notes: string;
}) {
  const result = await client.query(
    `INSERT INTO event_registrations (event_id, full_name, email, phone, notes)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id::text AS id, status, created_at`,
    [input.eventId, input.fullName, input.email, input.phone, input.notes],
  );
  await client.query(
    `UPDATE training_events SET seats_taken = seats_taken + 1, updated_at = NOW() WHERE id = $1`,
    [input.eventId],
  );
  return result.rows[0];
}

export async function listRegistrations(input: { q?: string; eventId?: string; status?: string; page: PageQuery }) {
  const filters = ["TRUE"];
  const values: unknown[] = [];
  if (input.q?.trim()) {
    values.push(`%${input.q.trim()}%`);
    filters.push(`(r.full_name ILIKE $${values.length} OR r.email ILIKE $${values.length})`);
  }
  if (input.eventId) {
    values.push(input.eventId);
    filters.push(`r.event_id = $${values.length}`);
  }
  if (input.status) {
    values.push(input.status);
    filters.push(`r.status = $${values.length}`);
  }
  const where = filters.join(" AND ");
  const count = await pool.query(
    `SELECT COUNT(*)::int AS total FROM event_registrations r WHERE ${where}`,
    values,
  );
  values.push(input.page.pageSize, input.page.offset);
  const result = await pool.query(
    `SELECT r.id::text AS id, r.event_id::text AS event_id, e.slug AS event_slug, e.event_kind,
            COALESCE(e.published_json->>'title', e.draft_json->>'title', e.slug) AS event_title,
            r.full_name, r.email, r.phone, r.notes, r.status, r.created_at, r.updated_at
     FROM event_registrations r
     JOIN training_events e ON e.id = r.event_id
     WHERE ${where}
     ORDER BY r.created_at DESC
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return { items: result.rows, total: count.rows[0].total as number };
}

export async function updateRegistration(id: string, status: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query(
      `SELECT id::text AS id, event_id::text AS event_id, status FROM event_registrations WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return null;
    }
    if (row.status !== "cancelled" && status === "cancelled") {
      await client.query(
        `UPDATE training_events SET seats_taken = GREATEST(seats_taken - 1, 0), updated_at = NOW() WHERE id = $1`,
        [row.event_id],
      );
    }
    if (row.status === "cancelled" && status !== "cancelled") {
      const event = await client.query(
        `SELECT seats_capacity, seats_taken FROM training_events WHERE id = $1 FOR UPDATE`,
        [row.event_id],
      );
      const seats = event.rows[0];
      if (seats?.seats_capacity != null && seats.seats_taken >= seats.seats_capacity) {
        await client.query("ROLLBACK");
        return { error: "full" as const };
      }
      await client.query(
        `UPDATE training_events SET seats_taken = seats_taken + 1, updated_at = NOW() WHERE id = $1`,
        [row.event_id],
      );
    }
    const result = await client.query(
      `UPDATE event_registrations SET status = $2, updated_at = NOW() WHERE id = $1
       RETURNING id::text AS id, event_id::text AS event_id, full_name, email, phone, notes, status, created_at, updated_at`,
      [id, status],
    );
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listRegistrationsForExport(input: { q?: string; eventId?: string; status?: string }) {
  const filters = ["TRUE"];
  const values: unknown[] = [];
  if (input.q?.trim()) {
    values.push(`%${input.q.trim()}%`);
    filters.push(`(r.full_name ILIKE $${values.length} OR r.email ILIKE $${values.length})`);
  }
  if (input.eventId) {
    values.push(input.eventId);
    filters.push(`r.event_id = $${values.length}`);
  }
  if (input.status) {
    values.push(input.status);
    filters.push(`r.status = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT r.id::text AS id, e.slug AS event_slug, COALESCE(e.published_json->>'title', e.draft_json->>'title') AS event_title,
            r.full_name, r.email, r.phone, r.notes, r.status, r.created_at
     FROM event_registrations r
     JOIN training_events e ON e.id = r.event_id
     WHERE ${filters.join(" AND ")}
     ORDER BY r.created_at DESC`,
    values,
  );
  return result.rows;
}

export async function insertMedia(input: {
  path: string;
  folder: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  altText: string;
  userId?: string;
}) {
  const result = await pool.query(
    `INSERT INTO website_media (path, folder, original_name, mime_type, size_bytes, alt_text, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id::text AS id, path, folder, original_name, mime_type, size_bytes, alt_text, created_at`,
    [input.path, input.folder, input.originalName, input.mimeType, input.sizeBytes, input.altText, input.userId ?? null],
  );
  return result.rows[0];
}

export async function findMediaByPath(path: string) {
  const result = await pool.query(
    `SELECT id::text AS id, path, folder FROM website_media WHERE path = $1`,
    [path],
  );
  return result.rows[0] ?? null;
}

export async function deleteMediaRow(id: string) {
  const result = await pool.query(
    `DELETE FROM website_media WHERE id = $1 RETURNING path`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function listPublishedCoursesLite() {
  const result = await pool.query(
    `SELECT id::text AS id, title, status FROM courses WHERE status IN ('published', 'draft') ORDER BY title`,
  );
  return result.rows;
}

export async function websiteDashboard() {
  const result = await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM website_services) AS total_services,
      (SELECT COUNT(*)::int FROM training_programs WHERE status = 'published') AS active_programs,
      (SELECT COUNT(*)::int FROM training_events WHERE event_kind = 'camp' AND status = 'published' AND (end_at IS NULL OR end_at >= NOW())) AS upcoming_camps,
      (SELECT COUNT(*)::int FROM training_events WHERE event_kind = 'workshop' AND status = 'published' AND (end_at IS NULL OR end_at >= NOW())) AS upcoming_workshops,
      (SELECT COUNT(*)::int FROM blogs WHERE status = 'published') AS published_blogs,
      (SELECT COUNT(*)::int FROM blogs WHERE status = 'draft') AS draft_blogs,
      (SELECT COUNT(*)::int FROM contact_enquiries) AS total_enquiries,
      (SELECT COUNT(*)::int FROM contact_enquiries WHERE status = 'new') AS pending_enquiries,
      (SELECT COUNT(*)::int FROM event_registrations) AS event_registrations,
      (SELECT COUNT(*)::int FROM testimonials WHERE status = 'published' AND is_approved = TRUE) AS published_testimonials,
      (SELECT COUNT(*)::int FROM gallery_images WHERE status = 'published') AS gallery_images
  `);
  const recentEnquiries = await pool.query(
    `SELECT id::text AS id, full_name, email, subject, status, created_at
     FROM contact_enquiries ORDER BY created_at DESC LIMIT 8`,
  );
  const upcomingEvents = await pool.query(
    `SELECT id::text AS id, slug, event_kind, start_at, end_at, status,
            COALESCE(published_json->>'title', draft_json->>'title') AS title
     FROM training_events
     WHERE status IN ('published', 'draft') AND (end_at IS NULL OR end_at >= NOW())
     ORDER BY start_at ASC NULLS LAST
     LIMIT 8`,
  );
  const recentContent = await pool.query(
    `SELECT 'service' AS kind, id::text AS id, slug AS label, updated_at FROM website_services
     UNION ALL
     SELECT 'program', id::text, slug, updated_at FROM training_programs
     UNION ALL
     SELECT 'blog', id::text, slug, updated_at FROM blogs
     UNION ALL
     SELECT 'event', id::text, slug, updated_at FROM training_events
     ORDER BY updated_at DESC
     LIMIT 10`,
  );
  return {
    cards: result.rows[0],
    recentEnquiries: recentEnquiries.rows,
    upcomingEvents: upcomingEvents.rows,
    recentContent: recentContent.rows,
  };
}

export { pool };
