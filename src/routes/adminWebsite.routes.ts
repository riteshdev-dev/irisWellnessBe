import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middleware/authenticate.js";
import { authorize } from "../middleware/authorize.js";
import { uploadError } from "../controllers/portal.controller.js";
import * as admin from "../controllers/websiteAdmin.controller.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

const adminWebsiteRouter = Router();

adminWebsiteRouter.use(authenticate, authorize("ADMIN"));

adminWebsiteRouter.get("/dashboard", admin.websiteDashboardController);
adminWebsiteRouter.get("/settings", admin.adminSettingsGetController);
adminWebsiteRouter.put("/settings", admin.adminSettingsSaveController);
adminWebsiteRouter.post("/settings/publish", admin.adminSettingsPublishController);

adminWebsiteRouter.get("/pages", admin.adminPagesController);
adminWebsiteRouter.get("/pages/:slug", admin.adminPageGetController);
adminWebsiteRouter.put("/pages/home", admin.adminHomeSaveController);
adminWebsiteRouter.put("/pages/about", admin.adminAboutSaveController);
adminWebsiteRouter.put("/pages/:slug", admin.adminLegalSaveController);
adminWebsiteRouter.post("/pages/:slug/publish", admin.adminPagePublishController);
adminWebsiteRouter.post("/pages/:slug/unpublish", admin.adminPageUnpublishController);

adminWebsiteRouter.get("/services", admin.adminListServicesController);
adminWebsiteRouter.post("/services", admin.adminCreateServiceController);
adminWebsiteRouter.get("/services/:id", admin.adminGetServiceController);
adminWebsiteRouter.patch("/services/:id", admin.adminUpdateServiceController);
adminWebsiteRouter.post("/services/:id/publish", admin.adminPublishServiceController);
adminWebsiteRouter.post("/services/:id/archive", admin.adminArchiveServiceController);
adminWebsiteRouter.delete("/services/:id", admin.adminDeleteServiceController);

adminWebsiteRouter.get("/courses", admin.adminCoursesLiteController);
adminWebsiteRouter.get("/training-programs", admin.adminListProgramsController);
adminWebsiteRouter.post("/training-programs", admin.adminCreateProgramController);
adminWebsiteRouter.get("/training-programs/:id", admin.adminGetProgramController);
adminWebsiteRouter.patch("/training-programs/:id", admin.adminUpdateProgramController);
adminWebsiteRouter.post("/training-programs/:id/publish", admin.adminPublishProgramController);
adminWebsiteRouter.post("/training-programs/:id/archive", admin.adminArchiveProgramController);

adminWebsiteRouter.get("/events", admin.adminListEventsController);
adminWebsiteRouter.post("/events", admin.adminCreateEventController);
adminWebsiteRouter.get("/events/:id", admin.adminGetEventController);
adminWebsiteRouter.patch("/events/:id", admin.adminUpdateEventController);
adminWebsiteRouter.post("/events/:id/publish", admin.adminPublishEventController);
adminWebsiteRouter.post("/events/:id/status", admin.adminEventStatusController);

adminWebsiteRouter.get("/blog-categories", admin.adminCategoriesController);
adminWebsiteRouter.post("/blog-categories", admin.adminCreateCategoryController);
adminWebsiteRouter.patch("/blog-categories/:id", admin.adminUpdateCategoryController);
adminWebsiteRouter.delete("/blog-categories/:id", admin.adminDeleteCategoryController);

adminWebsiteRouter.get("/blogs", admin.adminListBlogsController);
adminWebsiteRouter.post("/blogs", admin.adminCreateBlogController);
adminWebsiteRouter.get("/blogs/:id", admin.adminGetBlogController);
adminWebsiteRouter.patch("/blogs/:id", admin.adminUpdateBlogController);
adminWebsiteRouter.post("/blogs/:id/publish", admin.adminPublishBlogController);
adminWebsiteRouter.post("/blogs/:id/status", admin.adminBlogStatusController);

adminWebsiteRouter.get("/gallery", admin.adminListGalleryController);
adminWebsiteRouter.post("/gallery", admin.adminCreateGalleryController);
adminWebsiteRouter.patch("/gallery/:id", admin.adminUpdateGalleryController);
adminWebsiteRouter.post("/gallery/:id/publish", admin.adminPublishGalleryController);
adminWebsiteRouter.post("/gallery/:id/archive", admin.adminArchiveGalleryController);
adminWebsiteRouter.delete("/gallery/:id", admin.adminDeleteGalleryController);

adminWebsiteRouter.get("/testimonials", admin.adminListTestimonialsController);
adminWebsiteRouter.post("/testimonials", admin.adminCreateTestimonialController);
adminWebsiteRouter.patch("/testimonials/:id", admin.adminUpdateTestimonialController);
adminWebsiteRouter.post("/testimonials/:id/publish", admin.adminPublishTestimonialController);
adminWebsiteRouter.post("/testimonials/:id/archive", admin.adminArchiveTestimonialController);

adminWebsiteRouter.get("/faqs", admin.adminListFaqsController);
adminWebsiteRouter.post("/faqs", admin.adminCreateFaqController);
adminWebsiteRouter.patch("/faqs/:id", admin.adminUpdateFaqController);
adminWebsiteRouter.post("/faqs/:id/publish", admin.adminPublishFaqController);
adminWebsiteRouter.delete("/faqs/:id", admin.adminDeleteFaqController);

adminWebsiteRouter.get("/enquiries", admin.adminEnquiriesController);
adminWebsiteRouter.get("/enquiries/export", admin.adminEnquiryExportController);
adminWebsiteRouter.patch("/enquiries/:id", admin.adminEnquiryUpdateController);

adminWebsiteRouter.get("/registrations", admin.adminRegistrationsController);
adminWebsiteRouter.get("/registrations/export", admin.adminRegistrationExportController);
adminWebsiteRouter.patch("/registrations/:id", admin.adminRegistrationUpdateController);

adminWebsiteRouter.post("/media", upload.array("images", 12), uploadError, admin.adminUploadController);
adminWebsiteRouter.delete("/media", admin.adminDeleteMediaController);

export default adminWebsiteRouter;
