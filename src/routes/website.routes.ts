import { Router } from "express";
import { rateLimit } from "../middleware/rateLimit.js";
import {
  contactEnquiryController,
  eventRegisterController,
  publicAboutController,
  publicBlogCategoriesController,
  publicBlogController,
  publicBlogsController,
  publicEventController,
  publicEventsController,
  publicFaqsController,
  publicGalleryController,
  publicHomeController,
  publicLegalController,
  publicProgramController,
  publicProgramsController,
  publicServiceController,
  publicServicesController,
  publicSettingsController,
  publicTestimonialsController,
} from "../controllers/websitePublic.controller.js";

const websiteRouter = Router();

websiteRouter.get("/home", publicHomeController);
websiteRouter.get("/about", publicAboutController);
websiteRouter.get("/settings", publicSettingsController);
websiteRouter.get("/services", publicServicesController);
websiteRouter.get("/services/:slug", publicServiceController);
websiteRouter.get("/training-programs", publicProgramsController);
websiteRouter.get("/training-programs/:slug", publicProgramController);
websiteRouter.get("/events", publicEventsController);
websiteRouter.get("/events/:slug", publicEventController);
websiteRouter.get("/blogs", publicBlogsController);
websiteRouter.get("/blogs/:slug", publicBlogController);
websiteRouter.get("/blog-categories", publicBlogCategoriesController);
websiteRouter.get("/gallery", publicGalleryController);
websiteRouter.get("/testimonials", publicTestimonialsController);
websiteRouter.get("/faqs", publicFaqsController);
websiteRouter.get("/legal/:slug", publicLegalController);
websiteRouter.post("/contact-enquiries", rateLimit("website-contact", 5, 60 * 60 * 1000), contactEnquiryController);
websiteRouter.post("/events/:id/register", rateLimit("website-register", 8, 60 * 60 * 1000), eventRegisterController);

export default websiteRouter;
