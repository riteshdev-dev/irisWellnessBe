import { createHash } from "node:crypto";
import pool from "../config/database.js";
import * as website from "../models/website.model.js";
import { AppError } from "../utils/AppError.js";
import { asRecord, normalizeEmail, normalizeName } from "../utils/validators.js";
import { sanitizeHtml } from "../utils/htmlSanitize.js";
import { isSafeHttpUrl, slugify } from "../utils/slug.js";

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function str(value: unknown, max = 5000): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, max);
}

function num(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function bool(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

function dateOrNull(value: unknown): string | null {
  const text = str(value, 40);
  if (!text) return null;
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) {
    throw new AppError(400, "A date value is invalid.");
  }
  return d.toISOString();
}

function publicEntity(row: Record<string, unknown>) {
  const published = asObject(row.published_json);
  return {
    id: row.id,
    slug: row.slug,
    ...published,
    displayOrder: row.display_order,
    eventKind: row.event_kind,
    startAt: row.start_at,
    endAt: row.end_at,
    registrationDeadline: row.registration_deadline,
    seatsCapacity: row.seats_capacity,
    seatsTaken: row.seats_taken,
    acceptsRegistration: row.accepts_registration,
    courseId: row.course_id,
    courseTitle: row.course_title,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categorySlug: row.category_slug,
    publishedAt: row.published_at,
  };
}

export function adminEntity(row: Record<string, unknown>) {
  return {
    ...row,
    draft: asObject(row.draft_json),
    published: row.published_json ? asObject(row.published_json) : null,
    hasUnpublishedChanges: JSON.stringify(row.draft_json) !== JSON.stringify(row.published_json),
  };
}

export async function publicHome() {
  const [settings, home, about, services, programs, events, testimonials, blogs, gallery, faqs] = await Promise.all([
    website.getSettings(false),
    website.getPageBySlug("home", false),
    website.getPageBySlug("about", false),
    website.listPublicServices(),
    website.listPublicPrograms(),
    website.listPublicEvents(),
    website.listPublicTestimonials(),
    website.listPublicBlogs({ page: { page: 1, pageSize: 3, offset: 0 } }),
    website.listPublicGallery(),
    website.listPublicFaqs(),
  ]);
  return {
    settings: settings ?? {},
    home: home ? asObject(home.published_json) : {},
    about: about ? asObject(about.published_json) : {},
    services: services.map(publicEntity),
    programs: programs.map(publicEntity),
    events: events.map(publicEntity),
    testimonials: testimonials.map(publicEntity),
    blogs: blogs.items.map(publicEntity),
    gallery: gallery.map(publicEntity),
    faqs: faqs.map(publicEntity),
  };
}

export async function publicSettings() {
  return (await website.getSettings(false)) ?? {};
}

export async function publicAbout() {
  const page = await website.getPageBySlug("about", false);
  if (!page) {
    throw new AppError(404, "About page is not published.");
  }
  return asObject(page.published_json);
}

export async function publicLegal(slug: string) {
  if (!["privacy", "terms"].includes(slug)) {
    throw new AppError(404, "Legal page not found.");
  }
  const page = await website.getPageBySlug(slug, false);
  if (!page) {
    throw new AppError(404, "Legal page is not published.");
  }
  return { slug: page.slug, title: page.title, updatedAt: page.updated_at, ...asObject(page.published_json) };
}

export const publicLists = {
  services: () => website.listPublicServices().then((rows) => rows.map(publicEntity)),
  service: async (slug: string) => {
    const row = await website.getPublicService(slug);
    if (!row) throw new AppError(404, "Service not found.");
    return publicEntity(row);
  },
  programs: () => website.listPublicPrograms().then((rows) => rows.map(publicEntity)),
  program: async (slug: string) => {
    const row = await website.getPublicProgram(slug);
    if (!row) throw new AppError(404, "Training program not found.");
    return publicEntity(row);
  },
  events: (kind?: "camp" | "workshop") => website.listPublicEvents(kind).then((rows) => rows.map(publicEntity)),
  event: async (slug: string) => {
    const row = await website.getPublicEvent(slug);
    if (!row) throw new AppError(404, "Event not found.");
    return publicEntity(row);
  },
  blogs: (query: Record<string, unknown>) =>
    website.listPublicBlogs({ q: str(query.q, 80), category: str(query.category, 160) || undefined, page: website.readWebsitePage(query) })
      .then((result) => ({ ...result, items: result.items.map(publicEntity) })),
  blog: async (slug: string) => {
    const row = await website.getPublicBlog(slug);
    if (!row) throw new AppError(404, "Article not found.");
    return publicEntity(row);
  },
  categories: () => website.listBlogCategories(true),
  gallery: () => website.listPublicGallery().then((rows) => rows.map(publicEntity)),
  testimonials: () => website.listPublicTestimonials().then((rows) => rows.map(publicEntity)),
  faqs: () => website.listPublicFaqs().then((rows) => rows.map(publicEntity)),
};

function serviceDraft(body: Record<string, unknown>) {
  const title = str(body.title, 160);
  if (!title) {
    throw new AppError(400, "Title is required.", { fields: { title: "Title is required." } });
  }
  return {
    title,
    shortDescription: str(body.shortDescription, 400),
    detailedDescription: sanitizeHtml(str(body.detailedDescription, 20000)),
    image: str(body.image, 300),
  };
}

export async function createService(body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = serviceDraft(record);
  const slug = slugify(str(record.slug, 160) || draft.title);
  return website.insertService({
    slug,
    draft,
    isActive: bool(record.isActive, true),
    displayOrder: num(record.displayOrder) ?? 0,
    userId,
  });
}

export async function patchService(id: string, body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = serviceDraft(record);
  const slug = slugify(str(record.slug, 160) || draft.title);
  const row = await website.updateService(id, {
    slug,
    draft,
    isActive: bool(record.isActive, true),
    displayOrder: num(record.displayOrder) ?? 0,
    userId,
  });
  if (!row) throw new AppError(404, "Service not found.");
  return row;
}

function programDraft(body: Record<string, unknown>) {
  const title = str(body.title, 160);
  if (!title) {
    throw new AppError(400, "Program title is required.", { fields: { title: "Title is required." } });
  }
  return {
    title,
    shortDescription: str(body.shortDescription, 400),
    detailedDescription: sanitizeHtml(str(body.detailedDescription, 20000)),
    coverImage: str(body.coverImage, 300),
    duration: str(body.duration, 80),
    learningObjectives: sanitizeHtml(str(body.learningObjectives, 8000)),
    eligibility: str(body.eligibility, 1000),
    trainingMode: str(body.trainingMode, 80),
    fee: str(body.fee, 80),
  };
}

export async function createProgram(body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = programDraft(record);
  return website.insertProgram({
    slug: slugify(str(record.slug, 160) || draft.title),
    courseId: str(record.courseId, 20) || null,
    draft,
    displayOrder: num(record.displayOrder) ?? 0,
    userId,
  });
}

export async function patchProgram(id: string, body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = programDraft(record);
  const row = await website.updateProgram(id, {
    slug: slugify(str(record.slug, 160) || draft.title),
    courseId: str(record.courseId, 20) || null,
    draft,
    displayOrder: num(record.displayOrder) ?? 0,
    userId,
  });
  if (!row) throw new AppError(404, "Training program not found.");
  return row;
}

function eventDraft(body: Record<string, unknown>) {
  const title = str(body.title, 160);
  if (!title) {
    throw new AppError(400, "Event title is required.", { fields: { title: "Title is required." } });
  }
  return {
    title,
    description: sanitizeHtml(str(body.description, 20000)),
    coverImage: str(body.coverImage, 300),
    location: str(body.location, 200),
    trainingMode: str(body.trainingMode, 80),
    fee: str(body.fee, 80),
  };
}

export async function createEvent(body: unknown, userId?: string) {
  const record = asRecord(body);
  const kind = str(record.eventKind, 20) === "workshop" ? "workshop" : "camp";
  const draft = eventDraft(record);
  return website.insertEvent({
    slug: slugify(str(record.slug, 160) || draft.title),
    eventKind: kind,
    startAt: dateOrNull(record.startAt),
    endAt: dateOrNull(record.endAt),
    deadline: dateOrNull(record.registrationDeadline),
    seats: num(record.seatsCapacity),
    accepts: bool(record.acceptsRegistration, true),
    draft,
    userId,
  });
}

export async function patchEvent(id: string, body: unknown, userId?: string) {
  const record = asRecord(body);
  const kind = str(record.eventKind, 20) === "workshop" ? "workshop" : "camp";
  const draft = eventDraft(record);
  const row = await website.updateEvent(id, {
    slug: slugify(str(record.slug, 160) || draft.title),
    eventKind: kind,
    startAt: dateOrNull(record.startAt),
    endAt: dateOrNull(record.endAt),
    deadline: dateOrNull(record.registrationDeadline),
    seats: num(record.seatsCapacity),
    accepts: bool(record.acceptsRegistration, true),
    draft,
    userId,
  });
  if (!row) throw new AppError(404, "Event not found.");
  return row;
}

function blogDraft(body: Record<string, unknown>) {
  const title = str(body.title, 200);
  if (!title) {
    throw new AppError(400, "Blog title is required.", { fields: { title: "Title is required." } });
  }
  return {
    title,
    coverImage: str(body.coverImage, 300),
    shortDescription: str(body.shortDescription, 400),
    content: sanitizeHtml(str(body.content, 100000)),
    authorDisplayName: str(body.authorDisplayName, 120),
    seoTitle: str(body.seoTitle, 160),
    seoDescription: str(body.seoDescription, 300),
  };
}

export async function createBlog(body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = blogDraft(record);
  return website.insertBlog({
    slug: slugify(str(record.slug, 160) || draft.title),
    categoryId: str(record.categoryId, 20) || null,
    draft,
    userId,
  });
}

export async function patchBlog(id: string, body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = blogDraft(record);
  const row = await website.updateBlog(id, {
    slug: slugify(str(record.slug, 160) || draft.title),
    categoryId: str(record.categoryId, 20) || null,
    draft,
    userId,
  });
  if (!row) throw new AppError(404, "Blog not found.");
  return row;
}

function sanitizeSettings(body: Record<string, unknown>) {
  const social = asObject(body.social);
  const urls = {
    facebook: str(social.facebook, 300),
    instagram: str(social.instagram, 300),
    linkedin: str(social.linkedin, 300),
    youtube: str(social.youtube, 300),
  };
  for (const [key, value] of Object.entries(urls)) {
    if (value && !isSafeHttpUrl(value)) {
      throw new AppError(400, `The ${key} URL is not valid.`, { fields: { [key]: "Enter a valid http or https URL." } });
    }
  }
  return {
    websiteName: str(body.websiteName, 120) || "IRISH Wellness",
    logo: str(body.logo, 300),
    favicon: str(body.favicon, 300),
    email: str(body.email, 255),
    phone: str(body.phone, 40),
    address: str(body.address, 300),
    businessHours: str(body.businessHours, 200),
    social: urls,
    footerDescription: str(body.footerDescription, 500),
    copyrightText: str(body.copyrightText, 200),
    seoTitle: str(body.seoTitle, 160),
    seoDescription: str(body.seoDescription, 300),
    defaultShareImage: str(body.defaultShareImage, 300),
  };
}

export async function saveSettings(body: unknown, userId?: string) {
  const record = asRecord(body);
  return website.saveSettingsDraft(sanitizeSettings(record), userId);
}

export async function saveHome(body: unknown, userId?: string) {
  const record = asRecord(body);
  const draft = {
    hero: asObject(record.hero),
    about: asObject(record.about),
    whyChoose: asObject(record.whyChoose),
    contactCta: asObject(record.contactCta),
    sectionOrder: Array.isArray(record.sectionOrder) ? record.sectionOrder : [],
    sectionVisibility: asObject(record.sectionVisibility),
  };
  const row = await website.savePageDraft("home", "Home", draft, userId);
  if (!row) throw new AppError(404, "Home page record was not found.");
  return row;
}

export async function saveAbout(body: unknown, userId?: string) {
  const record = asRecord(body);
  const values = Array.isArray(record.values) ? record.values : [];
  const draft = {
    introduction: str(record.introduction, 8000),
    mission: str(record.mission, 4000),
    vision: str(record.vision, 4000),
    history: str(record.history, 8000),
    image: str(record.image, 300),
    values: values.map((item) => {
      const row = asObject(item);
      return { title: str(row.title, 120), description: str(row.description, 500) };
    }),
  };
  const page = await website.savePageDraft("about", "About Us", draft, userId);
  if (!page) throw new AppError(404, "About page record was not found.");
  return page;
}

export async function saveLegal(slug: string, body: unknown, userId?: string) {
  if (!["privacy", "terms"].includes(slug)) {
    throw new AppError(404, "Legal page not found.");
  }
  const record = asRecord(body);
  const title = str(record.title, 200) || (slug === "privacy" ? "Privacy Policy" : "Terms and Conditions");
  const draft = {
    body: sanitizeHtml(str(record.body, 100000)),
    seoTitle: str(record.seoTitle, 160),
    seoDescription: str(record.seoDescription, 300),
  };
  const page = await website.savePageDraft(slug, title, draft, userId);
  if (!page) throw new AppError(404, "Legal page not found.");
  return page;
}

export async function submitEnquiry(body: unknown, ip: string | undefined) {
  const record = asRecord(body);
  if (str(record.website, 80) || str(record.companyUrl, 80)) {
    return { ignored: true };
  }
  const fields: Record<string, string> = {};
  const fullName = typeof record.fullName === "string" ? normalizeName(record.fullName) : null;
  const email = typeof record.email === "string" ? normalizeEmail(record.email) : null;
  const phone = str(record.phone, 30);
  const subject = str(record.subject, 200);
  const message = str(record.message, 4000);
  if (!fullName) fields.fullName = "Enter a valid name.";
  if (!email) fields.email = "Enter a valid email address.";
  if (!subject) fields.subject = "Subject is required.";
  if (message.length < 10) fields.message = "Message must be at least 10 characters.";
  if (!bool(record.consent, false)) fields.consent = "Privacy consent is required.";
  if (Object.keys(fields).length) {
    throw new AppError(400, "Please correct the highlighted fields.", { fields });
  }
  if (await website.recentEnquiryDuplicate(email!, message)) {
    throw new AppError(429, "This enquiry was already submitted. Please wait before sending it again.");
  }
  const ipHash = ip ? createHash("sha256").update(ip).digest("hex") : null;
  const saved = await website.insertEnquiry({
    fullName: fullName!,
    email: email!,
    phone,
    subject,
    message,
    ipHash,
  });
  return saved;
}

export async function registerForEvent(eventId: string, body: unknown) {
  const record = asRecord(body);
  if (str(record.website, 80)) {
    return { ignored: true };
  }
  const fields: Record<string, string> = {};
  const fullName = typeof record.fullName === "string" ? normalizeName(record.fullName) : null;
  const email = typeof record.email === "string" ? normalizeEmail(record.email) : null;
  const phone = str(record.phone, 30);
  const notes = str(record.notes, 1000);
  if (!fullName) fields.fullName = "Enter a valid name.";
  if (!email) fields.email = "Enter a valid email address.";
  if (!bool(record.consent, false)) fields.consent = "Privacy consent is required.";
  if (Object.keys(fields).length) {
    throw new AppError(400, "Please correct the highlighted fields.", { fields });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const event = await website.getEventByIdForUpdate(client, eventId);
    if (!event || event.status !== "published" || !event.published_json) {
      throw new AppError(404, "This event is not open for registration.");
    }
    if (!event.accepts_registration) {
      throw new AppError(400, "Registration is not available for this event.");
    }
    if (event.end_at && new Date(event.end_at).getTime() < Date.now()) {
      throw new AppError(400, "This event is no longer upcoming.");
    }
    if (event.registration_deadline && new Date(event.registration_deadline).getTime() < Date.now()) {
      throw new AppError(400, "The registration deadline has passed.");
    }
    if (event.seats_capacity != null && event.seats_taken >= event.seats_capacity) {
      throw new AppError(409, "No seats remain for this event.");
    }
    const duplicate = await client.query(
      `SELECT 1 FROM event_registrations WHERE event_id = $1 AND lower(email) = lower($2) AND status <> 'cancelled'`,
      [eventId, email],
    );
    if ((duplicate.rowCount ?? 0) > 0) {
      throw new AppError(409, "This email is already registered for the event.");
    }
    const saved = await website.insertRegistration(client, {
      eventId,
      fullName: fullName!,
      email: email!,
      phone,
      notes,
    });
    await client.query("COMMIT");
    return saved;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function csvEscape(value: unknown): string {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export { website, publicEntity };
