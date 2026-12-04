import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import multer from "multer";
import QRCode from "qrcode";
import { env } from "../config/env.js";
import * as catalog from "../models/catalog.model.js";
import * as learning from "../models/learning.model.js";
import * as records from "../models/records.model.js";
import {
  findUserById,
  insertPassportAccessLog,
  saveUserPassportDocument,
  setUserActive,
  updateUserCourseIds,
  updateUserPhoto,
} from "../models/user.model.js";
import { isUniqueViolation } from "../utils/pgError.js";
import * as portal from "../services/portal.service.js";
import { existsKey, redirectUrlForStoredFile, resolveExistingKey } from "../services/objectStore.js";
import {
  cleanupTempUpload,
  deletePassportFile,
  deleteStoredFile,
  documentsDir,
  mediaType,
  readPassportFile,
  readStoredFile,
  resolveExistingStoredFilePath,
  resolveSignatureImagePath,
  savePassportDocument,
  saveProfilePhotoPng,
  saveUpload,
  tempUploadDir,
} from "../services/storage.js";
import { updateProfile } from "../services/auth.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";
import {
  optionalDate,
  parseCategoryInput,
  parseCourseInput,
  parseIdOrder,
  parseLessonInput,
  parseModuleInput,
  requireId,
} from "../utils/portalInput.js";
import { parseProfileInput } from "../utils/validators.js";
import { toPublicUser } from "../utils/userMapper.js";
import { formatCertificateTitle } from "../utils/formatTitle.js";

function actor(req: Request): string {
  if (!req.authUser) throw new AppError(401, "Authentication required.");
  return req.authUser.id;
}

function courseJson(row: Record<string, unknown>) {
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    title: row.title,
    description: row.description,
    thumbnail: row.thumbnail,
    durationMinutes: row.duration_minutes,
    level: row.level,
    priceCents: row.price_cents,
    learningObjectives: row.learning_objectives,
    prerequisites: row.prerequisites,
    status: row.status,
    updatedAt: row.updated_at,
  };
}

function uploaded(req: Request) {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) throw new AppError(400, "Choose a file to upload.");
  return file;
}

export const mediaController = asyncHandler(async (req, res) => {
  const userId = actor(req);
  const rawParam = Array.isArray(req.params.filename)
    ? req.params.filename.join("/")
    : req.params.filename || req.params[0] || (req.url ? req.url.replace(/^\/media\/?/, "") : "");
  if (!rawParam || typeof rawParam !== "string") {
    throw new AppError(404, "File not found.");
  }
  const mediaPath = rawParam.split("?")[0].split("#")[0];
  await portal.assertCanAccessMedia(userId, req.authUser?.role ?? "USER", mediaPath);

  const redirectUrl = await redirectUrlForStoredFile(mediaPath);
  if (redirectUrl) {
    res.setHeader("Cache-Control", "private, no-store");
    res.redirect(302, redirectUrl);
    return;
  }
  const filePath = await resolveExistingStoredFilePath(mediaPath);
  res.setHeader("Content-Type", mediaType(mediaPath));
  res.setHeader("Cache-Control", "private, no-store");
  res.sendFile(filePath, (error) => {
    if (error && !res.headersSent) {
      res.status(404).json({ success: false, message: "File not found." });
    }
  });
});

export const userDashboardController = asyncHandler(async (req, res) => {
  const data = await learning.userDashboard(actor(req));
  res.json({ success: true, message: "Dashboard loaded.", data });
});

export const profileController = asyncHandler(async (req, res) => {
  const user = await updateProfile(actor(req), parseProfileInput(req.body));
  res.json({ success: true, message: "Profile updated.", data: { user } });
});

export const passportUploadController = asyncHandler(async (req, res) => {
  const userId = actor(req);
  const file = uploaded(req);
  try {
    const current = await findUserById(userId);
    if (!current) throw new AppError(404, "Account not found.");
    const stored = await savePassportDocument(userId, file);
    const saved = await saveUserPassportDocument(userId, {
      storagePath: stored.relativePath,
      originalFilename: stored.originalFilename,
      mimeType: stored.mimeType,
      fileSize: stored.size,
    });
    if (saved.previousPath && saved.previousPath !== stored.relativePath) {
      await deletePassportFile(saved.previousPath);
    }
    await insertPassportAccessLog(userId, userId, "upload");
    const user = saved.user ? toPublicUser(saved.user) : toPublicUser((await findUserById(userId))!);
    res.json({ success: true, message: "Passport document uploaded.", data: { user } });
  } finally {
    await cleanupTempUpload(file);
  }
});

export const passportDownloadController = asyncHandler(async (req, res) => {
  const requester = req.authUser;
  if (!requester) throw new AppError(401, "Authentication required.");
  const targetId = req.params.userId ? requireId(req.params.userId) : requester.id;
  if (requester.role !== "ADMIN" && requester.id !== targetId) {
    throw new AppError(403, "You can only access your own passport document.");
  }
  const target = await findUserById(targetId);
  if (!target?.passport_storage_path) {
    throw new AppError(404, "Passport document not found.");
  }
  const buffer = await readPassportFile(target.passport_storage_path);
  await insertPassportAccessLog(requester.id, targetId, "view");
  res.setHeader("Content-Type", target.passport_mime_type || "application/octet-stream");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${(target.passport_original_filename || "passport").replace(/"/g, "")}"`,
  );
  res.send(buffer);
});

export const profilePhotoController = asyncHandler(async (req, res) => {
  const userId = actor(req);
  const file = uploaded(req);
  try {
    const current = await findUserById(userId);
    if (!current) throw new AppError(404, "Account not found.");
    const storedPath = await saveProfilePhotoPng(userId, file);
    const updated = await updateUserPhoto(userId, storedPath);
    if (!updated) throw new AppError(404, "Account not found.");
    const previous = current.profile_photo?.split("?")[0];
    if (previous && previous !== storedPath) {
      await deleteStoredFile(previous);
    }
    res.json({ success: true, message: "Profile photo updated.", data: { user: toPublicUser(updated) } });
  } finally {
    await cleanupTempUpload(file);
  }
});

export const catalogController = asyncHandler(async (req, res) => {
  if (req.query.all === "true" || req.query.all === "1") {
    const items = await catalog.listPublishedCourseOptions();
    res.json({
      success: true,
      message: "Courses loaded.",
      data: { items, total: items.length, page: 1, pageSize: items.length },
    });
    return;
  }
  const page = catalog.readPage(req.query);
  const result = await catalog.listCourses({
    publishedOnly: true,
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    categoryId: typeof req.query.categoryId === "string" ? req.query.categoryId : undefined,
    page,
  });
  res.json({
    success: true,
    message: "Courses loaded.",
    data: { items: result.rows.map(courseJson), total: result.total, page: page.page, pageSize: page.pageSize },
  });
});

export const enrollController = asyncHandler(async (req, res) => {
  const courseId = typeof req.body?.courseId === "string" ? req.body.courseId : "";
  const enrollment = await portal.enroll(actor(req), courseId);
  res.status(201).json({ success: true, message: "You are enrolled.", data: { enrollment } });
});

export const myLearningController = asyncHandler(async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const q = typeof req.query.q === "string" ? req.query.q : undefined;
  const items = await learning.listUserEnrollments(actor(req), status, q);
  res.json({ success: true, message: "Learning loaded.", data: { items } });
});

export const coursePlayerController = asyncHandler(async (req, res) => {
  const data = await portal.courseForLearner(actor(req), requireId(req.params.courseId));
  res.json({ success: true, message: "Course loaded.", data });
});

export const completeLessonController = asyncHandler(async (req, res) => {
  const data = await portal.completeLesson(actor(req), requireId(req.params.lessonId));
  res.json({ success: true, message: "Lesson marked complete.", data });
});

export const lessonProgressController = asyncHandler(async (req, res) => {
  const data = await portal.reportLessonProgress(actor(req), requireId(req.params.lessonId), {
    currentTime: req.body?.currentTime,
    duration: req.body?.duration,
    ranges: req.body?.ranges,
  });
  res.json({ success: true, message: "Progress saved.", data });
});

export const learnerAssessmentsRetiredController = asyncHandler(async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Assessments are no longer part of certification. Complete all required course videos to receive a certificate.",
  });
});

export const readAttemptController = learnerAssessmentsRetiredController;
export const submitAttemptController = learnerAssessmentsRetiredController;

export const myCertificatesController = asyncHandler(async (req, res) => {
  const items = await records.listUserCertificates(actor(req));
  res.json({ success: true, message: "Certificates loaded.", data: { items } });
});

export const certificatePdfController = asyncHandler(async (req, res) => {
  const certificate = await records.findCertificate(requireId(req.params.certificateId));
  if (!certificate || (req.authUser?.role !== "ADMIN" && certificate.user_id !== actor(req))) {
    throw new AppError(404, "Certificate not found.");
  }

  const versionParam = typeof req.query.version === "string" ? Number(req.query.version) : null;
  if (req.authUser?.role === "ADMIN" && versionParam && versionParam !== certificate.version) {
    const logs = await records.listCertificateAuditLogs(certificate.id);
    const matchedLog = logs.find((l: any) => Number(l.version) === versionParam);
    if (matchedLog && matchedLog.new_pdf_path) {
      const storedPath = String(matchedLog.new_pdf_path);
      if (await existsKey(storedPath)) {
        const buffer = await readStoredFile(storedPath);
        const filename = storedPath.split("/").pop() || "certificate.pdf";
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.send(buffer);
        return;
      }
    }
    const pdf = await portal.certificatePdf({
      certificate_code: matchedLog ? matchedLog.certificate_code : certificate.certificate_code,
      therapist_name: matchedLog ? matchedLog.new_name : certificate.therapist_name,
      course_title: certificate.course_title,
      issued_at: matchedLog ? matchedLog.new_issued_at : certificate.issued_at,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${certificate.certificate_code}-v${versionParam}.pdf"`);
    res.send(pdf);
    return;
  }

  // Active / current version: ensure saved in user's documents folder
  const { buffer } = await portal.ensureCertificatePdfSaved(certificate.id);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${certificate.certificate_code}.pdf"`);
  res.send(buffer);
});

export const documentAccessController = asyncHandler(async (req, res) => {
  actor(req);
  const userFolder = String(req.params.userFolder ?? "").trim();
  const filename = String(req.params.filename ?? "").trim();

  // Validate folder pattern: "user-101" or "101"
  const folderMatch = /^(?:user-)?(\d+)$/.exec(userFolder);
  if (!folderMatch) {
    throw new AppError(400, "Invalid user document folder.");
  }
  const folderUserId = folderMatch[1];

  // Authorization check: Admins can view any; regular users can ONLY view their own!
  if (req.authUser?.role !== "ADMIN" && String(req.authUser?.id) !== folderUserId) {
    throw new AppError(403, "Access denied. You can only access your own documents.");
  }

  // Validate filename: must be .pdf, alphanumeric/hyphens, no path traversal
  if (!/^[a-zA-Z0-9_\-.]+\.pdf$/i.test(filename) || filename.includes("..")) {
    throw new AppError(400, "Invalid document filename.");
  }

  const candidates = [
    `certificates/user-${folderUserId}/${filename}`,
    `documents/user-${folderUserId}/${filename}`,
    `documents/${folderUserId}/${filename}`,
  ];
  let storedKey = "";
  for (const candidate of candidates) {
    const resolvedCandidate = await resolveExistingKey(candidate);
    if (resolvedCandidate) {
      storedKey = resolvedCandidate;
      break;
    }
  }
  if (!storedKey) {
    throw new AppError(404, "Document not found.");
  }

  const redirectUrl = await redirectUrlForStoredFile(storedKey, {
    inlineName: filename,
    contentType: "application/pdf",
  });
  if (redirectUrl) {
    res.setHeader("Cache-Control", "private, no-store");
    res.redirect(302, redirectUrl);
    return;
  }

  const resolved = await resolveExistingStoredFilePath(storedKey);
  const comparison = path.relative(documentsDir, resolved);
  if (comparison.startsWith("..") || path.isAbsolute(comparison)) {
    throw new AppError(403, "Access denied.");
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.sendFile(resolved);
});

export const verifyCertificateController = asyncHandler(async (req, res) => {
  const code = typeof req.params.code === "string" ? req.params.code : "";
  const certificate = await records.findCertificateByCode(code);
  if (!certificate) {
    res.status(404).json({ success: false, message: "This certificate could not be verified." });
    return;
  }
  res.json({
    success: true,
    message: "Certificate verified.",
    data: {
      certificateCode: certificate.certificate_code,
      therapistName: formatCertificateTitle(certificate.therapist_name),
      courseTitle: formatCertificateTitle(certificate.course_title),
      issuedAt: certificate.issued_at,
    },
  });
});

export const certificateQrController = asyncHandler(async (req, res) => {
  let code = typeof req.params.code === "string" ? req.params.code.trim() : "";
  if (!code) {
    res.status(400).json({ success: false, message: "Certificate code is required." });
    return;
  }
  // Normalize legacy STC prefix to IRISH prefix
  if (code.toUpperCase().startsWith("STC-")) {
    code = "IRISH-" + code.slice(4);
  }
  const clientOrigin = env().clientOrigin || "http://localhost:5173";
  const verifyUrl = `${clientOrigin}/certificates/verify/${encodeURIComponent(code)}`;
  const buffer = await QRCode.toBuffer(verifyUrl, {
    width: 220,
    margin: 1,
    color: {
      dark: "#1e463c",
      light: "#ffffff",
    },
  });
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.send(buffer);
});

export const authorizedSignatureController = asyncHandler(async (_req, res) => {
  const sigPath = resolveSignatureImagePath();
  if (!sigPath) {
    logger.warn("Authorized signature requested, but sign.png was not found on disk.");
    res.status(404).json({ success: false, message: "Authorized signature image not found." });
    return;
  }
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.sendFile(sigPath);
});

export const adminDashboardController = asyncHandler(async (_req, res) => {
  const data = await learning.adminOverview();
  res.json({ success: true, message: "Admin dashboard loaded.", data });
});

export const categoriesController = asyncHandler(async (_req, res) => {
  res.json({ success: true, message: "Categories loaded.", data: { items: await catalog.listCategories() } });
});

export const createCategoryController = asyncHandler(async (req, res) => {
  const input = parseCategoryInput(req.body);
  try {
    const item = await catalog.insertCategory(input.name, input.description);
    res.status(201).json({ success: true, message: "Category created.", data: { item } });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, "A category with this name already exists.");
    throw error;
  }
});

export const updateCategoryController = asyncHandler(async (req, res) => {
  const input = parseCategoryInput(req.body);
  try {
    const item = await catalog.updateCategory(requireId(req.params.categoryId), input.name, input.description);
    if (!item) throw new AppError(404, "Category not found.");
    res.json({ success: true, message: "Category updated.", data: { item } });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, "A category with this name already exists.");
    throw error;
  }
});

export const deleteCategoryController = asyncHandler(async (req, res) => {
  const id = requireId(req.params.categoryId);
  if ((await catalog.categoryCourseCount(id)) > 0) {
    throw new AppError(409, "Move or archive the courses in this category before deleting it.");
  }
  if (!(await catalog.deleteCategory(id))) throw new AppError(404, "Category not found.");
  res.json({ success: true, message: "Category deleted." });
});

export const adminCoursesController = asyncHandler(async (req, res) => {
  const fetchAll = req.query.all === "true" || req.query.all === "1";
  if (fetchAll) {
    const all = await catalog.listAllCoursesForSelection();
    res.json({
      success: true,
      message: "Courses loaded.",
      data: {
        items: all,
        total: all.length,
        page: 1,
        pageSize: all.length,
      },
    });
    return;
  }

  const page = catalog.readPage(req.query);

  const input = {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    categoryId: typeof req.query.categoryId === "string" ? req.query.categoryId : undefined,
    page,
  };

  const result = await catalog.listCourses(input);

  res.json({
    success: true,
    message: "Courses loaded.",
    data: {
      items: result.rows.map(courseJson),
      total: result.total,
      page: page.page,
      pageSize: page.pageSize,
    },
  });
});

export const adminCourseController = asyncHandler(async (req, res) => {
  const course = await catalog.findCourse(requireId(req.params.courseId));
  if (!course) throw new AppError(404, "Course not found.");
  const structure = await catalog.listModules(course.id);
  res.json({ success: true, message: "Course loaded.", data: { course: courseJson(course), ...structure } });
});

export const createCourseController = asyncHandler(async (req, res) => {
  const input = parseCourseInput(req.body);
  const id = await catalog.insertCourse({ ...input, createdBy: actor(req) });
  const course = await catalog.findCourse(id);
  res.status(201).json({ success: true, message: "Course created.", data: { course: courseJson(course) } });
});

export const updateCourseController = asyncHandler(async (req, res) => {
  const id = requireId(req.params.courseId);
  const input = parseCourseInput(req.body);
  if (!(await catalog.updateCourse(id, input))) throw new AppError(404, "Course not found.");
  const course = await catalog.findCourse(id);
  res.json({ success: true, message: "Course updated.", data: { course: courseJson(course) } });
});

export const courseThumbnailController = asyncHandler(async (req, res) => {
  const id = requireId(req.params.courseId);
  const file = uploaded(req);
  try {
    const course = await catalog.findCourse(id);
    if (!course) throw new AppError(404, "Course not found.");
    const filename = await saveUpload("image", file);
    await catalog.setCourseThumbnail(id, filename);
    if (course.thumbnail && course.thumbnail !== filename) {
      await deleteStoredFile(course.thumbnail);
    }
    const updated = await catalog.findCourse(id);
    res.json({ success: true, message: "Thumbnail updated.", data: { course: courseJson(updated) } });
  } finally {
    await cleanupTempUpload(file);
  }
});

export const deleteCourseController = asyncHandler(async (req, res) => {
  const id = requireId(req.params.courseId);
  const course = await catalog.findCourse(id);
  if (!course) throw new AppError(404, "Course not found.");
  if ((await catalog.enrollmentCount(id)) > 0) {
    await catalog.updateCourse(id, {
      categoryId: course.category_id,
      title: course.title,
      description: course.description,
      durationMinutes: course.duration_minutes,
      level: course.level,
      priceCents: course.price_cents,
      learningObjectives: course.learning_objectives,
      prerequisites: course.prerequisites,
      status: "archived",
    });
    res.json({ success: true, message: "The course has enrollments, so it was archived instead of deleted." });
    return;
  }
  const structure = await catalog.listModules(id);
  await catalog.deleteCourse(id);
  await deleteStoredFile(course.thumbnail);
  for (const lesson of structure.lessons as Array<{ media_file?: string | null }>) {
    if (lesson.media_file) {
      await deleteStoredFile(lesson.media_file);
    }
  }
  res.json({ success: true, message: "Course deleted." });
});

export const createModuleController = asyncHandler(async (req, res) => {
  const courseId = requireId(req.params.courseId);
  if (!(await catalog.findCourse(courseId))) throw new AppError(404, "Course not found.");
  const input = parseModuleInput(req.body);
  const id = await catalog.insertModule(courseId, input.title, input.description, await catalog.nextModuleOrder(courseId));
  res.status(201).json({ success: true, message: "Module added.", data: { id } });
});

export const updateModuleController = asyncHandler(async (req, res) => {
  const input = parseModuleInput(req.body);
  const updated = await catalog.updateModule(requireId(req.params.moduleId), input.title, input.description);
  if (!updated) throw new AppError(404, "Module not found.");
  res.json({ success: true, message: "Module updated." });
});

export const deleteModuleController = asyncHandler(async (req, res) => {
  const moduleId = requireId(req.params.moduleId);
  const courseId = await catalog.findModuleCourse(moduleId);
  const lessonFiles = courseId
    ? ((await catalog.listModules(courseId)).lessons as Array<{ module_id: string; media_file?: string | null }>)
        .filter((l) => l.module_id === moduleId && l.media_file)
        .map((l) => String(l.media_file))
    : [];
  const removed = await catalog.deleteModule(moduleId);
  if (!removed) throw new AppError(404, "Module not found.");
  for (const mediaPath of lessonFiles) {
    await deleteStoredFile(mediaPath);
  }
  await catalog.recalculateCourseProgress(removed.course_id);
  res.json({ success: true, message: "Module deleted." });
});

export const reorderModulesController = asyncHandler(async (req, res) => {
  await portal.reorderCourseModules(requireId(req.params.courseId), parseIdOrder(req.body));
  res.json({ success: true, message: "Modules reordered." });
});

export const createLessonController = asyncHandler(async (req, res) => {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  try {
    const moduleId = requireId(req.params.moduleId);
    const courseId = await catalog.findModuleCourse(moduleId);
    if (!courseId) throw new AppError(404, "Module not found.");
    const input = parseLessonInput(req.body);
    let mediaFile: string | null = null;
    if (input.kind === "video" || input.kind === "pdf") {
      if (!file) throw new AppError(400, "Upload the lesson file.");
      mediaFile = await saveUpload(input.kind, file);
    }
    const id = await catalog.insertLesson({
      moduleId,
      ...input,
      mediaFile,
      sortOrder: await catalog.nextLessonOrder(moduleId),
    });
    await catalog.recalculateCourseProgress(courseId);
    res.status(201).json({ success: true, message: "Lesson added.", data: { id } });
  } finally {
    await cleanupTempUpload(file);
  }
});

export const updateLessonController = asyncHandler(async (req, res) => {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  try {
    const id = requireId(req.params.lessonId);
    const existing = await catalog.findLesson(id);
    if (!existing) throw new AppError(404, "Lesson not found.");
    const input = parseLessonInput(req.body);
    let mediaFile = input.kind === "text" ? null : (existing.media_file as string | null);
    if (file && (input.kind === "video" || input.kind === "pdf")) {
      mediaFile = await saveUpload(input.kind, file);
      if (existing.media_file && existing.media_file !== mediaFile) await deleteStoredFile(existing.media_file);
    }
    if ((input.kind === "video" || input.kind === "pdf") && !mediaFile) {
      throw new AppError(400, "Upload the lesson file.");
    }
    await catalog.updateLesson(id, { ...input, mediaFile });
    if (input.kind === "text" && existing.media_file) {
      await deleteStoredFile(existing.media_file);
    }
    await catalog.recalculateCourseProgress(existing.course_id);
    res.json({ success: true, message: "Lesson updated." });
  } finally {
    await cleanupTempUpload(file);
  }
});

export const deleteLessonController = asyncHandler(async (req, res) => {
  const removed = await catalog.deleteLesson(requireId(req.params.lessonId));
  if (!removed) throw new AppError(404, "Lesson not found.");
  await deleteStoredFile(removed.media_file);
  await catalog.recalculateCourseProgress(removed.course_id);
  res.json({ success: true, message: "Lesson deleted." });
});

export const reorderLessonsController = asyncHandler(async (req, res) => {
  const moduleId = requireId(req.params.moduleId);
  if (!(await catalog.findModuleCourse(moduleId))) throw new AppError(404, "Module not found.");
  await portal.reorderModuleLessons(moduleId, parseIdOrder(req.body));
  res.json({ success: true, message: "Lessons reordered." });
});

export const adminAssessmentsController = learnerAssessmentsRetiredController;
export const adminAssessmentController = learnerAssessmentsRetiredController;
export const createAssessmentController = learnerAssessmentsRetiredController;
export const updateAssessmentController = learnerAssessmentsRetiredController;
export const deleteAssessmentController = learnerAssessmentsRetiredController;
export const createQuestionController = learnerAssessmentsRetiredController;
export const updateQuestionController = learnerAssessmentsRetiredController;
export const deleteQuestionController = learnerAssessmentsRetiredController;
export const adminResultsController = learnerAssessmentsRetiredController;

export const adminUsersController = asyncHandler(async (req, res) => {
  const page = catalog.readPage(req.query);
  const result = await records.searchUsers({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    role: typeof req.query.role === "string" ? req.query.role : undefined,
    active: typeof req.query.active === "string" ? req.query.active : undefined,
    page,
  });
  res.json({
    success: true,
    message: "Users loaded.",
    data: { items: result.rows, total: result.total, page: page.page, pageSize: page.pageSize },
  });
});

export const adminUserController = asyncHandler(async (req, res) => {
  const user = await findUserById(requireId(req.params.userId));
  if (!user) throw new AppError(404, "User not found.");
  const record = await records.userLearningRecord(user.id);
  res.json({ success: true, message: "User loaded.", data: { user: toPublicUser(user), ...record } });
});

export const userCoursesController = asyncHandler(async (req, res) => {
  const userId = requireId(req.params.userId);
  const user = await findUserById(userId);
  if (!user) throw new AppError(404, "User not found.");

  const assignedCourses = await records.listUserAssignedCourses(userId);
  res.json({
    success: true,
    message: "Assigned courses loaded.",
    data: {
      userId,
      courseIds: user.courseids ?? [],
      assignedCourses,
    },
  });
});

export const updateUserCoursesController = asyncHandler(async (req, res) => {
  const userId = requireId(req.params.userId);
  const user = await findUserById(userId);
  if (!user) throw new AppError(404, "User not found.");

  const body = req.body;
  if (!body || !Array.isArray(body.courseIds)) {
    throw new AppError(400, "'courseIds' must be an array of course IDs.");
  }

  const rawCourseIds: unknown[] = body.courseIds;
  const courseIds: string[] = [];

  for (const rawId of rawCourseIds) {
    if (typeof rawId !== "string" && typeof rawId !== "number") {
      throw new AppError(400, "Invalid course ID format in courseIds.");
    }
    const trimmed = String(rawId).trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) {
      throw new AppError(400, `Invalid course ID: '${rawId}'. Course IDs must be numeric.`);
    }
    courseIds.push(trimmed);
  }

  // Remove duplicate IDs
  const uniqueCourseIds = Array.from(new Set(courseIds));

  // Validate that every supplied course ID exists in the courses table
  if (uniqueCourseIds.length > 0) {
    const existingCourses = await catalog.findCoursesByIds(uniqueCourseIds);
    const existingIdSet = new Set(existingCourses.map((c) => c.id));
    const missingIds = uniqueCourseIds.filter((id) => !existingIdSet.has(id));
    if (missingIds.length > 0) {
      throw new AppError(400, `The following course IDs do not exist: ${missingIds.join(", ")}`);
    }
  }

  const updated = await updateUserCourseIds(userId, uniqueCourseIds);
  if (!updated) {
    throw new AppError(404, "User not found.");
  }

  const assignedCourses = await records.listUserAssignedCourses(userId);

  res.json({
    success: true,
    message: "Assigned courses updated successfully.",
    data: {
      userId,
      courseIds: updated.courseids ?? [],
      assignedCourses,
    },
  });
});

export const userStatusController = asyncHandler(async (req, res) => {
  const id = requireId(req.params.userId);
  if (id === actor(req)) throw new AppError(400, "You cannot change your own account status.");
  const isActive = req.body?.isActive === true;
  const user = await setUserActive(id, isActive);
  if (!user) throw new AppError(404, "User not found.");
  res.json({
    success: true,
    message: isActive ? "Account activated." : "Account deactivated.",
    data: { user: toPublicUser(user) },
  });
});

export const reassignAssessmentController = learnerAssessmentsRetiredController;

export const adminEnrollmentsController = asyncHandler(async (req, res) => {
  const page = catalog.readPage(req.query);
  const result = await learning.listAdminEnrollments({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page,
  });
  res.json({
    success: true,
    message: "Enrollments loaded.",
    data: { items: result.rows, total: result.total, page: page.page, pageSize: page.pageSize },
  });
});

export const adminCertificatesController = asyncHandler(async (req, res) => {
  const page = catalog.readPage(req.query);
  const result = await records.listAdminCertificates({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    page,
  });
  res.json({
    success: true,
    message: "Certificates loaded.",
    data: { items: result.rows, total: result.total, page: page.page, pageSize: page.pageSize },
  });
});

export const regenerateCertificateController = asyncHandler(async (req, res) => {
  const certificateId = requireId(req.params.certificateId);
  const { recipientName, issuedAt, reason } = req.body ?? {};

  if (!reason || typeof reason !== "string" || !reason.trim()) {
    throw new AppError(400, "Reason for regeneration is required.");
  }

  if (recipientName !== undefined && (typeof recipientName !== "string" || !recipientName.trim())) {
    throw new AppError(400, "Recipient name cannot be empty.");
  }

  const admin = req.authUser!;
  const result = await portal.regenerateCertificate({
    certificateId,
    recipientName: typeof recipientName === "string" ? recipientName.trim() : undefined,
    issuedAt: typeof issuedAt === "string" ? issuedAt.trim() : undefined,
    reason: reason.trim(),
    adminId: admin.id,
    adminName: admin.name,
    adminEmail: admin.email,
  });

  res.json({
    success: true,
    message: "Certificate regenerated successfully.",
    data: result,
  });
});

export const certificateHistoryController = asyncHandler(async (req, res) => {
  const certificateId = requireId(req.params.certificateId);
  const certificate = await records.findCertificate(certificateId);
  if (!certificate) {
    throw new AppError(404, "Certificate not found.");
  }

  const items = await records.listCertificateAuditLogs(certificateId);
  res.json({
    success: true,
    message: "Certificate history loaded.",
    data: { items, current: certificate },
  });
});

export const reportsController = asyncHandler(async (req, res) => {
  const from = optionalDate(req.query.from);
  const to = optionalDate(req.query.to);
  const summary = await records.reportSummary(from, to);
  const registrationsByDay = await records.registrationSeries(from, to);
  res.json({ success: true, message: "Report loaded.", data: { summary, registrationsByDay } });
});

export const reportExportController = asyncHandler(async (req, res) => {
  const from = optionalDate(req.query.from);
  const to = optionalDate(req.query.to);
  const summary = await records.reportSummary(from, to);
  const lines = [
    "Metric,Value",
    `Registrations,${summary.registrations}`,
    `Enrollments,${summary.enrollments}`,
    `Course completions,${summary.completions}`,
    `Courses in progress,${summary.inProgress}`,
    `Certificates,${summary.certificates}`,
    "",
    "Course,Enrollments,Completed",
    ...summary.courses.map((course: { title: string; enrollments: number; completed: number }) => `"${String(course.title).replaceAll('"', '""')}",${course.enrollments},${course.completed}`),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=portal-report.csv");
  res.send(lines.join("\n"));
});

mkdirSync(tempUploadDir, { recursive: true });

export const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      mkdirSync(tempUploadDir, { recursive: true });
      cb(null, tempUploadDir);
    },
    filename: (_req, _file, cb) => {
      cb(null, `upload-${randomBytes(16).toString("hex")}`);
    },
  }),
  limits: { fileSize: Number(process.env.MAX_VIDEO_SIZE_BYTES) || 80 * 1024 * 1024 },
});

export function uploadError(error: unknown, _req: Request, res: Response, next: (error: unknown) => void) {
  if (error instanceof multer.MulterError) {
    res.status(400).json({ success: false, message: "The file is too large or could not be uploaded." });
    return;
  }
  next(error);
}
