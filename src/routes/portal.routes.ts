import { Router } from "express";
import {
  adminAssessmentController,
  adminAssessmentsController,
  adminCertificatesController,
  adminCourseController,
  adminCoursesController,
  adminDashboardController,
  adminEnrollmentsController,
  adminResultsController,
  adminUserController,
  adminUsersController,
  catalogController,
  categoriesController,
  certificateHistoryController,
  certificatePdfController,
  completeLessonController,
  learnerAssessmentsRetiredController,
  lessonProgressController,
  coursePlayerController,
  courseThumbnailController,
  createAssessmentController,
  createCategoryController,
  createCourseController,
  createLessonController,
  createModuleController,
  createQuestionController,
  deleteAssessmentController,
  deleteCategoryController,
  deleteCourseController,
  deleteLessonController,
  deleteModuleController,
  deleteQuestionController,
  documentAccessController,
  enrollController,
  mediaController,
  myCertificatesController,
  myLearningController,
  passportDownloadController,
  passportUploadController,
  profileController,
  profilePhotoController,
  reassignAssessmentController,
  regenerateCertificateController,
  reorderLessonsController,
  reorderModulesController,
  reportExportController,
  reportsController,
  updateAssessmentController,
  updateCategoryController,
  updateCourseController,
  updateLessonController,
  updateModuleController,
  updateQuestionController,
  updateUserCoursesController,
  upload,
  uploadError,
  userCoursesController,
  userDashboardController,
  userStatusController,
  verifyCertificateController,
  certificateQrController,
  authorizedSignatureController,
} from "../controllers/portal.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorize } from "../middleware/authorize.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { requireCompleteProfile } from "../middleware/requireCompleteProfile.js";

const portalRouter = Router();

portalRouter.get("/certificates/verify/:code", verifyCertificateController);
portalRouter.get("/certificates/qr/:code", certificateQrController);
portalRouter.get("/certificates/signature", authorizedSignatureController);
portalRouter.get(["/media/:filename", "/media/{*filename}"], authenticate, mediaController);
portalRouter.get("/documents/:userFolder/:filename", authenticate, documentAccessController);
portalRouter.get("/public/documents/:userFolder/:filename", authenticate, documentAccessController);
portalRouter.get(
  "/courses",
  authenticate,
  authorize("USER", "ADMIN"),
  adminCoursesController
);

const learner = Router();
learner.use(authenticate, authorize("USER"));
learner.patch("/profile", profileController);
learner.post("/profile/photo", upload.single("photo"), uploadError, profilePhotoController);
learner.post(
  "/profile/passport",
  rateLimit("passport-upload", 8, 15 * 60 * 1000),
  upload.single("passport"),
  uploadError,
  passportUploadController,
);
learner.get("/profile/passport", passportDownloadController);
learner.get("/catalog", catalogController);
learner.get("/dashboard", requireCompleteProfile, userDashboardController);
learner.post("/enrollments", requireCompleteProfile, enrollController);
learner.get("/learning", requireCompleteProfile, myLearningController);
learner.get("/learning/:courseId", requireCompleteProfile, coursePlayerController);
learner.post("/lessons/:lessonId/complete", requireCompleteProfile, completeLessonController);
learner.post("/lessons/:lessonId/progress", requireCompleteProfile, lessonProgressController);
learner.get("/assessments", learnerAssessmentsRetiredController);
learner.get("/assessments/:assessmentId/results", learnerAssessmentsRetiredController);
learner.post("/assessments/:assessmentId/start", learnerAssessmentsRetiredController);
learner.get("/attempts/:attemptId", learnerAssessmentsRetiredController);
learner.post("/attempts/:attemptId/submit", learnerAssessmentsRetiredController);
learner.get("/certificates", requireCompleteProfile, myCertificatesController);
learner.get("/certificates/:certificateId/pdf", requireCompleteProfile, certificatePdfController);

const admin = Router();

admin.use(authenticate);
admin.get(
  "/courses",
  authorize("USER", "ADMIN"),
  adminCoursesController
);

admin.use(authorize("ADMIN"));
admin.get("/dashboard", adminDashboardController);
admin.get("/categories", categoriesController);
admin.post("/categories", createCategoryController);
admin.patch("/categories/:categoryId", updateCategoryController);
admin.delete("/categories/:categoryId", deleteCategoryController);
// admin.get("/courses", adminCoursesController);
admin.post("/courses", createCourseController);
admin.get("/courses/:courseId", adminCourseController);
admin.patch("/courses/:courseId", updateCourseController);
admin.post("/courses/:courseId/thumbnail", upload.single("thumbnail"), uploadError, courseThumbnailController);
admin.delete("/courses/:courseId", deleteCourseController);
admin.post("/courses/:courseId/modules", createModuleController);
admin.patch("/modules/:moduleId", updateModuleController);
admin.delete("/modules/:moduleId", deleteModuleController);
admin.post("/courses/:courseId/modules/order", reorderModulesController);
admin.post("/modules/:moduleId/lessons", upload.single("file"), uploadError, createLessonController);
admin.patch("/lessons/:lessonId", upload.single("file"), uploadError, updateLessonController);
admin.delete("/lessons/:lessonId", deleteLessonController);
admin.post("/modules/:moduleId/lessons/order", reorderLessonsController);
admin.get("/assessments", adminAssessmentsController);
admin.post("/assessments", createAssessmentController);
admin.get("/assessments/:assessmentId", adminAssessmentController);
admin.patch("/assessments/:assessmentId", updateAssessmentController);
admin.delete("/assessments/:assessmentId", deleteAssessmentController);
admin.post("/assessments/:assessmentId/questions", createQuestionController);
admin.patch("/questions/:questionId", updateQuestionController);
admin.delete("/questions/:questionId", deleteQuestionController);
admin.get("/results", adminResultsController);
admin.get("/users", adminUsersController);
admin.get("/users/:userId", adminUserController);
admin.get("/users/:userId/passport", passportDownloadController);
admin.get("/users/:userId/courses", userCoursesController);
admin.patch("/users/:userId/courses", updateUserCoursesController);
admin.patch("/users/:userId/status", userStatusController);
admin.post("/users/:userId/assessments/:assessmentId/reassign", reassignAssessmentController);
admin.get("/enrollments", adminEnrollmentsController);
admin.get("/certificates", adminCertificatesController);
admin.get("/certificates/:certificateId/pdf", certificatePdfController);
admin.post("/certificates/:certificateId/regenerate", regenerateCertificateController);
admin.get("/certificates/:certificateId/history", certificateHistoryController);
admin.get("/reports", reportsController);
admin.get("/reports/export", reportExportController);

portalRouter.use("/me", learner);
portalRouter.use("/admin", admin);

export default portalRouter;
