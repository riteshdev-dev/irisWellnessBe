import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import pool from "../config/database.js";
import { env } from "../config/env.js";
import * as assessments from "../models/assessment.model.js";
import * as catalog from "../models/catalog.model.js";
import * as learning from "../models/learning.model.js";
import * as records from "../models/records.model.js";
import { existsKey, legacyToStructuredS3Key, logicalKey, putBytes, readBytes, resolveExistingKey } from "./objectStore.js";
import { courseToCertificateSlug, resolveLogoImagePath, resolveSignatureImagePath } from "./storage.js";
import { AppError } from "../utils/AppError.js";
import { isUniqueViolation } from "../utils/pgError.js";
import { formatCertificateTitle } from "../utils/formatTitle.js";
import { logger } from "../utils/logger.js";
import { mergeRanges, normalizeRange, watchedCoverage, type WatchRange } from "../utils/videoProgress.js";

function sameIdSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const known = new Set(left);
  return right.every((id) => known.has(id));
}

export async function reorderCourseModules(courseId: string, ids: string[]) {
  const current = await catalog.moduleIds(courseId);
  if (!sameIdSet(current, ids)) {
    throw new AppError(400, "The module order does not match this course.");
  }
  await catalog.reorderModules(courseId, ids);
}

export async function reorderModuleLessons(moduleId: string, ids: string[]) {
  const current = await catalog.lessonIds(moduleId);
  if (!sameIdSet(current, ids)) {
    throw new AppError(400, "The lesson order does not match this module.");
  }
  await catalog.reorderLessons(moduleId, ids);
}

export async function enroll(userId: string, courseId: string) {
  const course = await catalog.findCourse(courseId);
  if (!course || course.status !== "published") {
    throw new AppError(404, "This course is not open for enrollment.");
  }
  const existing = await learning.findEnrollment(userId, courseId);
  if (existing) {
    throw new AppError(409, "You are already enrolled in this course.");
  }
  await learning.insertEnrollment(userId, courseId);
  return learning.findEnrollment(userId, courseId);
}

export async function ensureEnrollment(userId: string, courseId: string) {
  const course = await catalog.findCourse(courseId);
  if (!course || course.status !== "published") {
    return null;
  }
  const existing = await learning.findEnrollment(userId, courseId);
  if (existing) {
    return existing;
  }
  await learning.insertEnrollment(userId, courseId);
  return learning.findEnrollment(userId, courseId);
}

async function certificatePayload(enrollment: { id: string; user_id?: string; course_id?: string; status: string; progress_percent: number }) {
  const existing = enrollment.user_id && enrollment.course_id
    ? await records.findCertificateByUserAndCourse(enrollment.user_id, enrollment.course_id)
    : await records.findCertificateByEnrollment(enrollment.id);
  if (existing) {
    return { id: existing.id, certificate_code: existing.certificate_code, status: "issued" as const };
  }
  if (enrollment.status === "completed" && Number(enrollment.progress_percent) === 100) {
    return { id: null, certificate_code: null, status: "pending" as const };
  }
  return { id: null, certificate_code: null, status: "none" as const };
}

export async function issueCertificateIfEligible(userId: string, enrollmentId: string) {
  const client = await pool.connect();
  let cert: { id: string; certificate_code: string } | null = null;
  try {
    await client.query("BEGIN");
    const enrollment = await client.query(
      `SELECT e.id::text AS id, e.user_id::text AS user_id, e.course_id::text AS course_id,
              e.status, e.progress_percent
       FROM enrollments e
       WHERE e.id = $1
       FOR UPDATE`,
      [enrollmentId],
    );
    const row = enrollment.rows[0];
    if (!row || row.user_id !== userId) {
      await client.query("ROLLBACK");
      return null;
    }
    if (row.status !== "completed" || Number(row.progress_percent) !== 100) {
      await client.query("ROLLBACK");
      return null;
    }
    const required = await client.query(
      `SELECT COUNT(*)::int AS total
       FROM lessons l
       JOIN course_modules m ON m.id = l.module_id
       WHERE m.course_id = $1 AND l.is_required`,
      [row.course_id],
    );
    if ((required.rows[0]?.total as number) === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    const existing = await client.query(
      `SELECT id::text AS id, certificate_code
       FROM certificates
       WHERE user_id = $1 AND course_id = $2
       ORDER BY issued_at ASC
       LIMIT 1
       FOR UPDATE`,
      [userId, row.course_id],
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      try {
        await ensureCertificatePdfSaved(existing.rows[0].id);
      } catch (err) {
        console.error("Failed to save certificate PDF:", err);
      }
      return existing.rows[0];
    }
    const inserted = await client.query(
      `INSERT INTO certificates (enrollment_id, user_id, course_id, certificate_code)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (enrollment_id) DO NOTHING
       RETURNING id::text AS id, certificate_code`,
      [row.id, userId, row.course_id, records.newCertificateCode()],
    );
    cert = inserted.rows[0] ?? null;
    if (!cert) {
      const fallback = await client.query(
        `SELECT id::text AS id, certificate_code
         FROM certificates
         WHERE enrollment_id = $1 OR (user_id = $2 AND course_id = $3)
         ORDER BY issued_at ASC
         LIMIT 1`,
        [row.id, userId, row.course_id],
      );
      cert = fallback.rows[0] ?? null;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(error)) {
      const enrollmentCourse = await pool.query(
        `SELECT course_id::text AS course_id FROM enrollments WHERE id = $1`,
        [enrollmentId],
      );
      const courseId = enrollmentCourse.rows[0]?.course_id as string | undefined;
      if (courseId) {
        const raced = await records.findCertificateByUserAndCourse(userId, courseId);
        if (raced) return raced;
      }
    }
    throw error;
  } finally {
    client.release();
  }
  if (cert?.id) {
    try {
      await ensureCertificatePdfSaved(cert.id);
    } catch (err) {
      console.error("Failed to save certificate PDF:", err);
    }
  }
  return cert;
}

async function refreshLearnerCourse(userId: string, courseId: string) {
  await catalog.recalculateCourseProgress(courseId);
  const enrollment = await learning.findEnrollment(userId, courseId);
  if (enrollment?.status === "completed" && Number(enrollment.progress_percent) === 100) {
    try {
      await issueCertificateIfEligible(userId, enrollment.id);
    } catch (error) {
      console.error("Certificate issuance failed:", error);
    }
  }
  return courseForLearner(userId, courseId);
}

export async function courseForLearner(userId: string, courseId: string) {
  const course = await catalog.findCourse(courseId);
  const enrollment = await learning.findEnrollment(userId, courseId);
  if (!course || !enrollment) {
    throw new AppError(404, "Enrolled course not found.");
  }
  if (enrollment.status === "completed" && Number(enrollment.progress_percent) === 100) {
    const existing =
      (await records.findCertificateByUserAndCourse(userId, courseId)) ??
      (await records.findCertificateByEnrollment(enrollment.id));
    if (!existing) {
      try {
        await issueCertificateIfEligible(userId, enrollment.id);
      } catch (error) {
        console.error("Certificate retry failed:", error);
      }
    }
  }
  const latest = (await learning.findEnrollment(userId, courseId)) ?? enrollment;
  const structure = await catalog.listModules(courseId);
  const progressRows = await learning.listLessonProgress(latest.id);
  const progressByLesson = new Map(progressRows.map((row) => [row.lesson_id, row]));
  const requiredLessons = structure.lessons.filter((lesson) => lesson.is_required);
  const completedRequired = requiredLessons.filter((lesson) => progressByLesson.get(lesson.id)?.completed_at).length;
  return {
    course,
    enrollment: latest,
    modules: structure.modules,
    lessons: structure.lessons.map((lesson) => {
      const progress = progressByLesson.get(lesson.id);
      return {
        ...lesson,
        completed: Boolean(progress?.completed_at),
        last_position_seconds: Number(progress?.last_position_seconds ?? 0),
        watched_seconds: Number(progress?.watched_seconds ?? 0),
      };
    }),
    requiredLessonCount: requiredLessons.length,
    completedLessonCount: completedRequired,
    requiredVideoCount: requiredLessons.length,
    completedVideoCount: completedRequired,
    certificate: await certificatePayload({ ...latest, user_id: userId, course_id: courseId }),
  };
}

export async function completeLesson(userId: string, lessonId: string) {
  const lesson = await catalog.findLesson(lessonId);
  if (!lesson) {
    throw new AppError(404, "Lesson not found.");
  }
  const enrollment = await learning.findEnrollment(userId, lesson.course_id);
  if (!enrollment) {
    throw new AppError(403, "You are not enrolled in this course.");
  }
  await learning.markLessonComplete(enrollment.id, lessonId);
  return refreshLearnerCourse(userId, lesson.course_id);
}

export async function reportLessonProgress(
  userId: string,
  lessonId: string,
  input: { currentTime?: unknown; duration?: unknown; ranges?: unknown },
) {
  const lesson = await catalog.findLesson(lessonId);
  if (!lesson) {
    throw new AppError(404, "Lesson not found.");
  }
  if (lesson.kind !== "video") {
    throw new AppError(400, "Progress tracking applies to video lessons.");
  }
  const enrollment = await learning.findEnrollment(userId, lesson.course_id);
  if (!enrollment) {
    throw new AppError(403, "You are not enrolled in this course.");
  }

  const duration = Number(input.duration);
  const currentTime = Number(input.currentTime);
  if (!Number.isFinite(duration) || duration < 1) {
    throw new AppError(400, "This video does not have a valid duration yet.");
  }
  const incoming = Array.isArray(input.ranges) ? input.ranges : [];
  const accepted: WatchRange[] = [];
  for (const item of incoming) {
    if (!item || typeof item !== "object") continue;
    const range = normalizeRange(
      { start: Number((item as WatchRange).start), end: Number((item as WatchRange).end) },
      duration,
    );
    if (range) accepted.push(range);
  }

  const existing = (await learning.listLessonProgress(enrollment.id)).find((row) => row.lesson_id === lessonId);
  const previousRanges = Array.isArray(existing?.watched_ranges) ? (existing.watched_ranges as WatchRange[]) : [];
  const merged = mergeRanges([
    ...previousRanges.filter((range) => range && Number.isFinite(range.start) && Number.isFinite(range.end)),
    ...accepted,
  ]);
  const coverage = watchedCoverage(merged, duration);
  const alreadyComplete = Boolean(existing?.completed_at);
  const reachedEnd = Number.isFinite(currentTime) && duration > 0 && currentTime >= Math.max(0, duration - 1);
  const complete = alreadyComplete || reachedEnd;
  const lastPosition = Number.isFinite(currentTime) ? Math.max(0, Math.min(duration, currentTime)) : Number(existing?.last_position_seconds ?? 0);

  await learning.saveVideoProgress({
    enrollmentId: enrollment.id,
    lessonId,
    lastPositionSeconds: lastPosition,
    durationSeconds: duration,
    watchedSeconds: coverage.seconds,
    watchedRanges: merged,
    completed: complete,
  });

  return refreshLearnerCourse(userId, lesson.course_id);
}

export async function learnerAssessments(userId: string) {
  const rows = await assessments.userAssessments(userId);

  return rows.map((row) => ({
    id: row.id as string,
    title: row.title as string,
    courseId: row.course_id as string,
    courseTitle: row.course_title as string,
    passingPercentage: row.passing_percentage as number,
    durationMinutes: row.duration_minutes as number | null,
    maxAttempts: row.max_attempts as number,
    attemptsUsed: row.attempts_used as number,
    passed: Boolean(row.passed),
    bestPercentage: row.best_percentage as number | null,
    unlocked: row.enrollment_status === "completed" && row.is_active === true,
    openAttemptId: row.open_attempt_id as string | null,
    openExpiresAt: row.open_expires_at
      ? new Date(row.open_expires_at).toISOString()
      : null,
  }));
}

export async function startAttempt(userId: string, assessmentId: string) {
  const assessment = await assessments.findAssessment(assessmentId);
  if (!assessment || !assessment.is_active) {
    throw new AppError(404, "This assessment is not available.");
  }
  const enrollment = await learning.findEnrollment(userId, assessment.course_id);
  if (!enrollment || enrollment.status !== "completed") {
    throw new AppError(403, "Complete every required lesson before starting this assessment.");
  }
  if (await assessments.hasPassed(userId, assessmentId)) {
    throw new AppError(409, "You have already passed this assessment.");
  }
  const open = await assessments.findOpenAttempt(userId, assessmentId);
  if (open) {
    if (open.expires_at && new Date(open.expires_at).getTime() <= Date.now()) {
      await submitAttempt(userId, open.id, []);
    } else {
      return attemptPaper(open.id, userId);
    }
  }
  // If the user has not passed, always grant a fresh attempt so they can retake and earn certification.
  const expiresAt = assessment.duration_minutes
    ? new Date(Date.now() + assessment.duration_minutes * 60 * 1000)
    : null;
  const created = await assessments.insertAttempt({
    assessmentId,
    userId,
    enrollmentId: enrollment.id,
    expiresAt,
  });
  return attemptPaper(created.id, userId);
}

export async function reassignAssessment(userId: string, assessmentId: string) {
  const assessment = await assessments.findAssessment(assessmentId);
  if (!assessment) throw new AppError(404, "Assessment not found.");
  await assessments.resetUserAssessmentAttempts(userId, assessmentId);
  return { success: true, message: "Assessment re-created for user." };
}

async function attemptPaper(attemptId: string, userId: string) {
  const attempt = await assessments.findAttempt(attemptId);
  if (!attempt || attempt.user_id !== userId) {
    throw new AppError(404, "Assessment attempt not found.");
  }
  const paper = await assessments.listQuestions(attempt.assessment_id, false);
  return { attempt, ...paper };
}

export async function readAttempt(userId: string, attemptId: string) {
  return attemptPaper(attemptId, userId);
}

export async function submitAttempt(
  userId: string,
  attemptId: string,
  answers: Array<{ questionId: string; optionId: string }>,
) {
  const attempt = await assessments.findAttempt(attemptId);
  if (!attempt || attempt.user_id !== userId) {
    throw new AppError(404, "Assessment attempt not found.");
  }
  if (attempt.submitted_at) {
    throw new AppError(409, "This attempt has already been submitted.");
  }
  const questions = await assessments.questionIds(attempt.assessment_id);
  if (questions.length === 0) {
    throw new AppError(400, "This assessment has no questions yet.");
  }
  const expired = attempt.expires_at ? new Date(attempt.expires_at).getTime() <= Date.now() : false;
  const selected = new Map<string, string>();
  if (!expired) {
    for (const answer of answers) {
      if (!questions.includes(answer.questionId)) {
        throw new AppError(400, "One of the answers does not belong to this assessment.");
      }
      if (!(await assessments.optionBelongsToQuestion(answer.optionId, answer.questionId))) {
        throw new AppError(400, "One of the selected options is not valid.");
      }
      selected.set(answer.questionId, answer.optionId);
    }
    if (selected.size !== questions.length) {
      throw new AppError(400, "Answer every question before submitting.");
    }
  }

  const correct = await assessments.correctOptionMap(attempt.assessment_id);
  let score = 0;
  let maxScore = 0;
  for (const item of correct) {
    maxScore += item.marks;
    if (selected.get(item.question_id) === item.option_id) {
      score += item.marks;
    }
  }
  const percentage = maxScore === 0 ? 0 : Math.round((score * 100) / maxScore);
  const passed = percentage >= attempt.passing_percentage;
  const saved = await assessments.saveSubmission(
    attemptId,
    [...selected.entries()].map(([questionId, optionId]) => ({ questionId, optionId })),
    { score, maxScore, percentage, passed },
  );
  if (!saved) {
    throw new AppError(409, "This attempt has already been submitted.");
  }
  const finished = await assessments.findAttempt(attemptId);
  return {
    score,
    maxScore,
    percentage,
    passed,
    passingPercentage: attempt.passing_percentage,
    submittedAt: finished?.submitted_at ?? new Date(),
    expired,
  };
}

function drawCertificateStar(
  document: InstanceType<typeof PDFDocument>,
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  fillColor: string,
) {
  const points = 5;
  const step = Math.PI / points;
  document.save();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = i * step - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) {
      document.moveTo(x, y);
    } else {
      document.lineTo(x, y);
    }
  }
  document.closePath().fillColor(fillColor).fill();
  document.restore();
}

function fitCertificateFontSize(
  document: InstanceType<typeof PDFDocument>,
  text: string,
  fontName: string,
  sizes: number[],
  boxWidth: number,
  maxHeight: number,
): number {
  for (const size of sizes) {
    document.font(fontName).fontSize(size);
    const height = document.heightOfString(text, { width: boxWidth, align: "center" });
    if (height <= maxHeight) {
      return size;
    }
  }
  return sizes[sizes.length - 1];
}

export async function certificatePdf(certificate: {
  certificate_code: string;
  therapist_name: string;
  course_title: string;
  issued_at: Date | string;
}): Promise<Buffer> {
  const issued = new Date(certificate.issued_at).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
  const verifyUrl = `${env().clientOrigin}/certificates/verify/${certificate.certificate_code}`;
  const qr = await QRCode.toBuffer(verifyUrl, {
    width: 240,
    margin: 1,
    color: {
      dark: "#1e463c",
      light: "#ffffff",
    },
  });

  const therapistName = formatCertificateTitle(certificate.therapist_name) || "Certificate Holder";
  const courseTitle = formatCertificateTitle(certificate.course_title) || "Training Course";

  return await new Promise((resolve, reject) => {
    const pageWidth = 841.89;
    const pageHeight = 595.28;
    const document = new PDFDocument({ size: "A4", layout: "landscape", margin: 0 });
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    // Clean white page background
    document.rect(0, 0, pageWidth, pageHeight).fill("#ffffff");

    // Framed artboard bounds (consistent on screen and print)
    const margin = 14;
    const x0 = margin;
    const y0 = margin;
    const aw = pageWidth - margin * 2;
    const ah = pageHeight - margin * 2;

    // Subtle crisp frame background
    document.rect(x0, y0, aw, ah).fill("#ffffff");

    // Left geometric artwork clipped cleanly inside the framed artboard
    document.save();
    document.rect(x0, y0, aw, ah).clip();

    // 1. Light ivory geometric shape
    document
      .moveTo(x0 + 0.24 * aw, y0)
      .lineTo(x0 + 0.415 * aw, y0)
      .lineTo(x0 + 0.22 * aw, y0 + 0.56 * ah)
      .lineTo(x0 + 0.1 * aw, y0 + 0.4 * ah)
      .closePath()
      .fill("#ecebe4");

    // 2. Top-left emerald green shape
    document
      .moveTo(x0, y0)
      .lineTo(x0 + 0.255 * aw, y0)
      .lineTo(x0 + 0.135 * aw, y0 + 0.42 * ah)
      .lineTo(x0, y0 + 0.22 * ah)
      .closePath()
      .fill("#0d5c43");

    // 3. Middle dark pine green band
    document
      .moveTo(x0, y0 + 0.215 * ah)
      .lineTo(x0 + 0.312 * aw, y0 + 0.695 * ah)
      .lineTo(x0 + 0.2 * aw, y0 + 0.96 * ah)
      .lineTo(x0, y0 + 0.54 * ah)
      .closePath()
      .fill("#114f3c");

    // 4. Bottom deep forest green corner (creates crisp lower chevron notch)
    document
      .moveTo(x0, y0 + 0.535 * ah)
      .lineTo(x0 + 0.282 * aw, y0 + ah)
      .lineTo(x0, y0 + ah)
      .closePath()
      .fill("#0d4031");

    document.restore();

    // Outer hairline border around the artboard
    document.rect(x0, y0, aw, ah).lineWidth(0.8).strokeColor("#dce2df").stroke();

    // Decorative golden achievement badge on the left geometric panel
    const badgeCx = x0 + 0.172 * aw;
    const badgeCy = y0 + 0.3 * ah;
    const badgeOuterR = 0.064 * aw;
    document.circle(badgeCx, badgeCy, badgeOuterR).fill("#b5872f");
    document.circle(badgeCx, badgeCy, badgeOuterR * 0.855).fill("#e4c16d");
    document
      .save()
      .circle(badgeCx, badgeCy, badgeOuterR * 0.7)
      .lineWidth(1.8)
      .dash(2.2, { space: 3.4 })
      .strokeColor("#fdf8ea")
      .stroke()
      .undash()
      .restore();
    drawCertificateStar(document, badgeCx, badgeCy, badgeOuterR * 0.42, badgeOuterR * 0.175, "#fcf7ea");

    // Main content column bounds (clean white area on the right)
    const contentLeft = 290;
    const contentRight = 782;
    const contentWidth = contentRight - contentLeft; // 492
    const contentCenter = contentLeft + contentWidth / 2; // 536

    // Top center official IRISH Wellness logo
    const logoPath = resolveLogoImagePath();
    if (logoPath && existsSync(logoPath)) {
      const logoMaxW = 120;
      const logoMaxH = 62;
      const logoX = Math.round(contentCenter - logoMaxW / 2);
      const logoY = 40;
      document.image(logoPath, logoX, logoY, {
        fit: [logoMaxW, logoMaxH],
        align: "center",
      });
    } else {
      logger.warn("Official logo not found at public/logo.png. Certificate PDF generated with text heading.");
      document.fillColor("#124b39").font("Times-Bold").fontSize(26).text("IRISH WELLNESS", contentLeft, 56, {
        width: contentWidth,
        align: "center",
      });
    }

    // Main Certificate Heading
    document
      .fillColor("#124b39")
      .font("Times-Roman")
      .fontSize(27)
      .text("CERTIFICATE", contentLeft, 118, {
        width: contentWidth,
        align: "center",
        characterSpacing: 5,
      });

    document
      .fillColor("#1a5240")
      .font("Helvetica")
      .fontSize(12.5)
      .text("OF COMPLETION", contentLeft, 152, {
        width: contentWidth,
        align: "center",
        characterSpacing: 4.5,
      });

    // "This Certifies That"
    document
      .fillColor("#52625b")
      .font("Helvetica")
      .fontSize(11.5)
      .text("This Certifies That", contentLeft, 188, {
        width: contentWidth,
        align: "center",
      });

    // Dynamic Recipient Name in elegant golden italic serif
    const textBoxLeft = contentLeft + 12;
    const textBoxWidth = contentWidth - 24; // 468
    const nameSize = fitCertificateFontSize(
      document,
      therapistName,
      "Times-BoldItalic",
      [33, 29, 25, 22, 19],
      textBoxWidth,
      54,
    );
    const nameY = 210;
    document.fillColor("#b48732").font("Times-BoldItalic").fontSize(nameSize);
    const nameHeight = document.heightOfString(therapistName, { width: textBoxWidth, align: "center" });
    document.text(therapistName, textBoxLeft, nameY, {
      width: textBoxWidth,
      align: "center",
    });

    // "Has Successfully Completed The Training Course"
    const subtitleY = Math.max(256, Math.round(nameY + nameHeight + 10));
    document
      .fillColor("#52625b")
      .font("Helvetica")
      .fontSize(11.5)
      .text("Has Successfully Completed The Training Course", contentLeft, subtitleY, {
        width: contentWidth,
        align: "center",
      });

    // Dynamic Course Name in bold dark green
    const courseY = subtitleY + 21;
    const maxCourseHeight = Math.max(26, 336 - courseY);
    const courseSize = fitCertificateFontSize(
      document,
      courseTitle,
      "Times-Bold",
      [20, 17.5, 15.5, 14, 12.5],
      textBoxWidth,
      maxCourseHeight,
    );
    document.fillColor("#104635").font("Times-Bold").fontSize(courseSize).text(courseTitle, textBoxLeft, courseY, {
      width: textBoxWidth,
      align: "center",
    });

    // Lower-left functional QR Code
    const qrColCenter = 404;
    const qrBoxSize = 90;
    const qrBoxX = Math.round(qrColCenter - qrBoxSize / 2);
    const qrBoxY = 348;
    document.rect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize).fillAndStroke("#ffffff", "#dce2df");

    const qrImgSize = 82;
    const qrImgX = Math.round(qrColCenter - qrImgSize / 2);
    const qrImgY = qrBoxY + 4;
    document.image(qr, qrImgX, qrImgY, { width: qrImgSize, height: qrImgSize });

    document
      .fillColor("#2f4f44")
      .font("Helvetica")
      .fontSize(9.2)
      .text("Scan To Verify This Certificate", qrColCenter - 95, qrBoxY + qrBoxSize + 8, {
        width: 190,
        align: "center",
      });

    // Lower-right Authorized Signature & Signatory
    const sigColCenter = 668;
    const sigLineWidth = 176;
    const sigLineX = Math.round(sigColCenter - sigLineWidth / 2);
    const sigLineY = 422;

    const signaturePath = resolveSignatureImagePath();
    if (signaturePath && existsSync(signaturePath)) {
      try {
        const sigMaxHeight = 44;
        const sigImageY = sigLineY - sigMaxHeight - 4;
        document.image(signaturePath, sigLineX + 18, sigImageY, {
          fit: [sigLineWidth - 36, sigMaxHeight],
          align: "center",
          valign: "bottom",
        });
      } catch (err) {
        logger.warn(
          "Failed to embed authorized signature image in certificate PDF: " +
            (err instanceof Error ? err.message : String(err)),
        );
      }
    } else {
      logger.warn(
        "Authorized signature image not found at public/sign/sign.png. Certificate PDF generated without signature image.",
      );
    }

    document
      .moveTo(sigLineX, sigLineY)
      .lineTo(sigLineX + sigLineWidth, sigLineY)
      .lineWidth(1.1)
      .strokeColor("#b78b36")
      .stroke();

    document
      .fillColor("#124b39")
      .font("Helvetica-Bold")
      .fontSize(11)
      .text("Dr. Vishnukant Sharma", sigColCenter - 105, sigLineY + 8, { width: 210, align: "center" });
    document
      .fillColor("#4f5f58")
      .font("Helvetica")
      .fontSize(9.5)
      .text("Authorized Signatory", sigColCenter - 105, sigLineY + 23, { width: 210, align: "center" });
    document
      .fillColor("#4f5f58")
      .font("Helvetica")
      .fontSize(9.5)
      .text("IRISH Wellness", sigColCenter - 105, sigLineY + 36, { width: 210, align: "center" });

    // Footer row: horizontal divider + bottom-left ID + bottom-right Issued Date
    document
      .moveTo(contentLeft, 510)
      .lineTo(contentRight, 510)
      .lineWidth(0.75)
      .strokeColor("#d4dbd7")
      .stroke();

    document.fillColor("#4d5d56").font("Helvetica").fontSize(9.5);
    document.text(`ID: ${certificate.certificate_code}`, contentLeft, 522, {
      align: "left",
      lineBreak: false,
    });
    document.text(`Issued: ${issued}`, contentLeft, 522, {
      width: contentWidth,
      align: "right",
    });

    document.end();
  });
}

export async function assertCanAccessMedia(userId: string, role: string, rawPath: string): Promise<string> {
  const key = logicalKey(rawPath);
  const structured = legacyToStructuredS3Key(key);

  // Passports and certificates are strictly served via their dedicated audit/owner endpoints
  if (
    structured.startsWith("users/passports/") ||
    structured.startsWith("certificates/")
  ) {
    throw new AppError(403, "Access denied.");
  }

  if (role === "ADMIN") {
    return key;
  }

  if (structured.startsWith("users/profile-photos/")) {
    const rest = structured.slice("users/profile-photos/".length);
    const ownerId = rest.split("/")[0];
    if (!ownerId || ownerId !== String(userId)) {
      throw new AppError(403, "You can only access your own profile photo.");
    }
    return key;
  }

  const candidates = Array.from(
    new Set([
      key,
      `/${key}`,
      structured,
      `/${structured}`,
      ...(key.startsWith("legacy-uploads/") ? [key.slice("legacy-uploads/".length)] : []),
    ]),
  );

  if (structured.startsWith("courses/thumbnails/")) {
    const thumbResult = await pool.query(
      `SELECT 1 FROM courses c
       WHERE c.thumbnail = ANY($1::text[])
         AND (
           c.status = 'published'
           OR EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = c.id AND e.user_id = $2)
         )
       LIMIT 1`,
      [candidates, userId],
    );
    if (thumbResult.rowCount) {
      return key;
    }
    // Backward compatibility: legacy profile photos stored as bare filenames in uploads/
    const legacyPhotoResult = await pool.query(
      `SELECT 1 FROM users WHERE id = $1 AND profile_photo = ANY($2::text[]) LIMIT 1`,
      [userId, candidates],
    );
    if (legacyPhotoResult.rowCount) {
      return key;
    }
    throw new AppError(403, "Access denied.");
  }

  if (structured.startsWith("courses/videos/") || structured.startsWith("courses/documents/")) {
    const lessonResult = await pool.query(
      `SELECT 1
       FROM lessons l
       JOIN course_modules m ON m.id = l.module_id
       JOIN enrollments e ON e.course_id = m.course_id
       WHERE e.user_id = $1
         AND l.media_file = ANY($2::text[])
       LIMIT 1`,
      [userId, candidates],
    );
    if (!lessonResult.rowCount) {
      throw new AppError(403, "You must be enrolled in this course to access this learning material.");
    }
    return key;
  }

  if (structured.startsWith("website/")) {
    return key;
  }

  throw new AppError(403, "Access denied.");
}

export async function ensureCertificatePdfSaved(certificateId: string): Promise<{
  buffer: Buffer;
  filename: string;
  relativePath: string;
  diskPath: string;
}> {
  const certificate = await records.findCertificate(certificateId);
  if (!certificate) {
    throw new AppError(404, "Certificate not found.");
  }

  const userId = String(certificate.user_id);
  const userFolder = `user-${userId}`;

  const slug = courseToCertificateSlug(certificate.course_title);
  const version = Number(certificate.version) || 1;
  const defaultFilename = version > 1 ? `certificate-${slug}-v${version}.pdf` : `certificate-${slug}.pdf`;
  const defaultKey = `certificates/${userFolder}/${defaultFilename}`;

  // Preserve existing stored pdf_path (including legacy /documents/... paths) if already stored
  const existingPath = certificate.pdf_path ? String(certificate.pdf_path).trim() : "";
  if (existingPath) {
    const resolvedExisting = await resolveExistingKey(existingPath);
    if (resolvedExisting) {
      const buffer = await readBytes(resolvedExisting);
      return {
        buffer,
        filename: resolvedExisting.split("/").pop() || defaultFilename,
        relativePath: existingPath,
        diskPath: resolvedExisting,
      };
    }
  }

  const existingDefault = await resolveExistingKey(defaultKey);
  if (existingDefault) {
    const buffer = await readBytes(existingDefault);
    if (certificate.pdf_path !== existingDefault) {
      await records.updateCertificatePdfPath(certificate.id, existingDefault);
    }
    return {
      buffer,
      filename: defaultFilename,
      relativePath: existingDefault,
      diskPath: existingDefault,
    };
  }

  const buffer = await certificatePdf(certificate);
  await putBytes(defaultKey, buffer, "application/pdf");

  if (certificate.pdf_path !== defaultKey) {
    await records.updateCertificatePdfPath(certificate.id, defaultKey);
  }

  return { buffer, filename: defaultFilename, relativePath: defaultKey, diskPath: defaultKey };
}

export async function regenerateCertificate(input: {
  certificateId: string;
  recipientName?: string;
  issuedAt?: string;
  reason: string;
  adminId: string;
  adminName: string;
  adminEmail: string;
}) {
  const current = await records.findCertificate(input.certificateId);
  if (!current) {
    throw new AppError(404, "Certificate not found.");
  }

  const userId = String(current.user_id);
  const userFolder = `user-${userId}`;

  const slug = courseToCertificateSlug(current.course_title);
  const newVersion = (Number(current.version) || 1) + 1;
  const previousName = current.therapist_name;
  const newName = (input.recipientName?.trim()) || previousName;
  const previousIssuedAt = current.issued_at;
  const newIssuedAt = input.issuedAt ? new Date(input.issuedAt) : new Date(previousIssuedAt);

  if (isNaN(newIssuedAt.getTime())) {
    throw new AppError(400, "Invalid issue date.");
  }

  // 1. Ensure previous PDF is safely preserved inside this user's folder
  const prevVersion = Number(current.version) || 1;
  const prevFilename = prevVersion > 1 ? `certificate-${slug}-v${prevVersion}.pdf` : `certificate-${slug}.pdf`;
  const prevStoredPath = current.pdf_path
    ? String(current.pdf_path).trim()
    : `certificates/${userFolder}/${prevFilename}`;

  if (!(await existsKey(prevStoredPath))) {
    const prevPdfBuffer = await certificatePdf({
      certificate_code: current.certificate_code,
      therapist_name: previousName,
      course_title: current.course_title,
      issued_at: previousIssuedAt,
    });
    await putBytes(prevStoredPath, prevPdfBuffer, "application/pdf");
  }

  // 2. Generate and save new PDF with unique object key inside certificates/user-{id}/
  const uniqueSuffix = randomBytes(4).toString("hex");
  const newFilename = `certificate-${slug}-v${newVersion}-${uniqueSuffix}.pdf`;
  const newStorageKey = `certificates/${userFolder}/${newFilename}`;

  const newPdfBuffer = await certificatePdf({
    certificate_code: current.certificate_code,
    therapist_name: newName,
    course_title: current.course_title,
    issued_at: newIssuedAt,
  });
  await putBytes(newStorageKey, newPdfBuffer, "application/pdf");

  // 3. Write audit log
  await records.insertCertificateAuditLog({
    certificateId: current.id,
    version: newVersion,
    certificateCode: current.certificate_code,
    previousName,
    newName,
    previousIssuedAt,
    newIssuedAt,
    reason: input.reason.trim(),
    adminId: input.adminId,
    adminName: input.adminName,
    adminEmail: input.adminEmail,
    previousPdfPath: prevStoredPath,
    newPdfPath: newStorageKey,
  });

  // 4. Update certificate record
  const updated = await records.updateCertificateRecord({
    certificateId: current.id,
    recipientName: newName,
    issuedAt: newIssuedAt,
    version: newVersion,
    pdfPath: newStorageKey,
  });

  return {
    certificate: {
      ...current,
      ...updated,
      therapist_name: newName,
      pdf_path: newStorageKey,
    },
    audit: {
      version: newVersion,
      reason: input.reason.trim(),
      adminName: input.adminName,
      regeneratedAt: new Date(),
    },
  };
}
