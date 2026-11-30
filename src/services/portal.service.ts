import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import pool from "../config/database.js";
import { env } from "../config/env.js";
import * as assessments from "../models/assessment.model.js";
import * as catalog from "../models/catalog.model.js";
import * as learning from "../models/learning.model.js";
import * as records from "../models/records.model.js";
import { courseToCertificateSlug, documentsDir } from "./storage.js";
import { AppError } from "../utils/AppError.js";
import { isUniqueViolation } from "../utils/pgError.js";
import { formatCertificateTitle } from "../utils/formatTitle.js";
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

export async function certificatePdf(certificate: {
  certificate_code: string;
  therapist_name: string;
  course_title: string;
  issued_at: Date | string;
}): Promise<Buffer> {
  const issued = new Date(certificate.issued_at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const verifyUrl = `${env().clientOrigin}/certificates/verify/${certificate.certificate_code}`;
  const qr = await QRCode.toBuffer(verifyUrl, { width: 180, margin: 1 });

  const therapistName = formatCertificateTitle(certificate.therapist_name);
  const courseTitle = formatCertificateTitle(certificate.course_title);

  return await new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: "A4", margin: 56 });
    const chunks: Buffer[] = [];
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);

    document.rect(28, 28, 539, 786).lineWidth(1.5).strokeColor("#1e463c").stroke();
    document.rect(38, 38, 519, 766).lineWidth(0.4).strokeColor("#9c7b52").stroke();
    document.fillColor("#1e463c").font("Times-Bold").fontSize(28).text("IRISH Wellness", 56, 92, {
      align: "center",
    });
    document.fillColor("#9c7b52").font("Times-Roman").fontSize(13).text("Certificate of Completion", {
      align: "center",
    });
    document.moveDown(1.8);
    document.fillColor("#1b2421").font("Times-Roman").fontSize(14).text("This Certifies That", { align: "center" });
    document.moveDown(0.6);
    document.font("Times-Bold").fontSize(26).text(therapistName, { align: "center" });
    document.moveDown(0.7);
    document.font("Times-Roman").fontSize(14).text("Has Successfully Completed The Training Course", { align: "center" });
    document.moveDown(0.5);
    document.font("Times-Bold").fontSize(20).text(courseTitle, { align: "center" });

    // QR code placed directly below the course title with a small, consistent 18px gap
    const qrSize = 115;
    const qrGap = 18;
    const qrY = Math.round(document.y + qrGap);
    const qrX = Math.round((595.28 - qrSize) / 2);
    document.image(qr, qrX, qrY, { width: qrSize, height: qrSize });

    const captionY = qrY + qrSize + 7;
    document.fillColor("#64766d").font("Times-Roman").fontSize(10.5).text("Scan To Verify This Certificate", 56, captionY, { align: "center" });

    // Certificate Issuer / Authorized Signatory (balanced vertical position)
    const sigLineWidth = 160;
    const sigLineX = Math.round((595.28 - sigLineWidth) / 2);
    const sigY = 605;

    document.moveTo(sigLineX, sigY).lineTo(sigLineX + sigLineWidth, sigY).lineWidth(1).strokeColor("#1e463c").stroke();
    document.fillColor("#1e463c").font("Times-Bold").fontSize(11).text("Dr. Vishnukant Sharma", 56, sigY + 8, { align: "center" });
    document.fillColor("#1b2421").font("Times-Roman").fontSize(10).text("Authorized Signatory", 56, sigY + 22, { align: "center" });
    document.fillColor("#556b63").font("Times-Roman").fontSize(10).text("IRISH Wellness", 56, sigY + 35, { align: "center" });

    // Certificate Footer (matching preview design: ID on left, Issued Date on right)
    document.moveTo(56, 750).lineTo(539, 750).lineWidth(0.5).strokeColor("#dfd4bc").stroke();
    document.fillColor("#69786f").font("Times-Roman").fontSize(10);
    document.text(`ID: ${certificate.certificate_code}`, 56, 758, { align: "left", lineBreak: false });
    document.text(`Issued: ${issued}`, 56, 758, { width: 483, align: "right" });
    document.end();
  });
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
  const userDir = path.join(documentsDir, userFolder);
  await mkdir(userDir, { recursive: true });

  const slug = courseToCertificateSlug(certificate.course_title);
  const version = Number(certificate.version) || 1;
  const filename = version > 1 ? `certificate-${slug}-v${version}.pdf` : `certificate-${slug}.pdf`;
  const diskPath = path.join(userDir, filename);
  const relativePath = `/documents/${userFolder}/${filename}`;

  let buffer: Buffer;
  if (existsSync(diskPath)) {
    buffer = await readFile(diskPath);
  } else {
    buffer = await certificatePdf(certificate);
    await writeFile(diskPath, buffer);
  }

  if (certificate.pdf_path !== relativePath) {
    await records.updateCertificatePdfPath(certificate.id, relativePath);
  }

  return { buffer, filename, relativePath, diskPath };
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
  const userDir = path.join(documentsDir, userFolder);
  await mkdir(userDir, { recursive: true });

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
  const prevDiskPath = path.join(userDir, prevFilename);
  const prevPdfRelativePath = `/documents/${userFolder}/${prevFilename}`;

  if (!existsSync(prevDiskPath)) {
    const prevPdfBuffer = await certificatePdf({
      certificate_code: current.certificate_code,
      therapist_name: previousName,
      course_title: current.course_title,
      issued_at: previousIssuedAt,
    });
    await writeFile(prevDiskPath, prevPdfBuffer);
  }

  // 2. Generate and save new PDF inside this user's folder
  const newFilename = `certificate-${slug}-v${newVersion}.pdf`;
  const newDiskPath = path.join(userDir, newFilename);
  const newPdfRelativePath = `/documents/${userFolder}/${newFilename}`;

  const newPdfBuffer = await certificatePdf({
    certificate_code: current.certificate_code,
    therapist_name: newName,
    course_title: current.course_title,
    issued_at: newIssuedAt,
  });
  await writeFile(newDiskPath, newPdfBuffer);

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
    previousPdfPath: prevPdfRelativePath,
    newPdfPath: newPdfRelativePath,
  });

  // 4. Update certificate record
  const updated = await records.updateCertificateRecord({
    certificateId: current.id,
    recipientName: newName,
    issuedAt: newIssuedAt,
    version: newVersion,
    pdfPath: newPdfRelativePath,
  });

  return {
    certificate: {
      ...current,
      ...updated,
      therapist_name: newName,
      pdf_path: newPdfRelativePath,
    },
    audit: {
      version: newVersion,
      reason: input.reason.trim(),
      adminName: input.adminName,
      regeneratedAt: new Date(),
    },
  };
}
