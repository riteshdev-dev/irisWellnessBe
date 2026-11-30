import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import { asRecord } from "../utils/validators.js";
import { sanitizeHtml } from "../utils/htmlSanitize.js";
import { slugify } from "../utils/slug.js";
import * as websiteService from "../services/website.service.js";
import * as website from "../models/website.model.js";
import { deleteStoredFile, saveWebsiteImage } from "../services/storage.js";

function ok(res: Response, data: unknown, message = "OK") {
  res.status(200).json({ success: true, message, data });
}

function userId(req: Request): string | undefined {
  return req.authUser?.id;
}

function page(req: Request) {
  return website.readWebsitePage(req.query as Record<string, unknown>, 12, 50);
}

export const websiteDashboardController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, await website.websiteDashboard());
});

export const adminSettingsGetController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, await website.getSettingsAdmin());
});

export const adminSettingsSaveController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.saveSettings(req.body, userId(req)), "Draft saved.");
});

export const adminSettingsPublishController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await website.publishSettings(userId(req)), "Settings published.");
});

export const adminPagesController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: (await website.listPagesAdmin()).map(websiteService.adminEntity) });
});

export const adminPageGetController = asyncHandler(async (req: Request, res: Response) => {
  const pageRow = await website.getPageBySlug(String(req.params.slug), true);
  if (!pageRow) throw new AppError(404, "Page not found.");
  ok(res, websiteService.adminEntity(pageRow));
});

export const adminHomeSaveController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.saveHome(req.body, userId(req))), "Home draft saved.");
});

export const adminAboutSaveController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.saveAbout(req.body, userId(req))), "About draft saved.");
});

export const adminLegalSaveController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.saveLegal(String(req.params.slug), req.body, userId(req))), "Legal draft saved.");
});

export const adminPagePublishController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishPage(String(req.params.slug), userId(req));
  if (!row) throw new AppError(404, "Page not found.");
  ok(res, websiteService.adminEntity(row), "Page published.");
});

export const adminPageUnpublishController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.unpublishPage(String(req.params.slug), userId(req));
  if (!row) throw new AppError(404, "Page not found.");
  ok(res, websiteService.adminEntity(row), "Page unpublished.");
});

export const adminListServicesController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("services", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminGetServiceController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.getAdminContent("services", String(req.params.id));
  if (!row) throw new AppError(404, "Service not found.");
  ok(res, websiteService.adminEntity(row));
});

export const adminCreateServiceController = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, message: "Service created.", data: websiteService.adminEntity(await websiteService.createService(req.body, userId(req))) });
});

export const adminUpdateServiceController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.patchService(String(req.params.id), req.body, userId(req))), "Service draft saved.");
});

export const adminPublishServiceController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishService(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Service not found.");
  ok(res, websiteService.adminEntity(row), "Service published.");
});

export const adminArchiveServiceController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.archiveService(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Service not found.");
  ok(res, row, "Service archived.");
});

export const adminDeleteServiceController = asyncHandler(async (req: Request, res: Response) => {
  const deleted = await website.deleteService(String(req.params.id));
  if (!deleted) throw new AppError(400, "Published services cannot be deleted. Archive them instead.");
  ok(res, { deleted: true }, "Service deleted.");
});

export const adminListProgramsController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("programs", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminGetProgramController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.getAdminContent("programs", String(req.params.id));
  if (!row) throw new AppError(404, "Training program not found.");
  ok(res, websiteService.adminEntity(row));
});

export const adminCreateProgramController = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, message: "Program created.", data: websiteService.adminEntity(await websiteService.createProgram(req.body, userId(req))) });
});

export const adminUpdateProgramController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.patchProgram(String(req.params.id), req.body, userId(req))), "Program draft saved.");
});

export const adminPublishProgramController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishProgram(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Training program not found.");
  ok(res, websiteService.adminEntity(row), "Program published.");
});

export const adminArchiveProgramController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.archiveProgram(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Training program not found.");
  ok(res, row, "Program archived.");
});

export const adminCoursesLiteController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await website.listPublishedCoursesLite() });
});

export const adminListEventsController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("events", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
    extra: {
      kind: typeof req.query.kind === "string" ? req.query.kind : undefined,
      time: typeof req.query.time === "string" ? req.query.time : undefined,
    },
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminGetEventController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.getAdminContent("events", String(req.params.id));
  if (!row) throw new AppError(404, "Event not found.");
  ok(res, websiteService.adminEntity(row));
});

export const adminCreateEventController = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, message: "Event created.", data: websiteService.adminEntity(await websiteService.createEvent(req.body, userId(req))) });
});

export const adminUpdateEventController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.patchEvent(String(req.params.id), req.body, userId(req))), "Event draft saved.");
});

export const adminPublishEventController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishEvent(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Event not found.");
  ok(res, websiteService.adminEntity(row), "Event published.");
});

export const adminEventStatusController = asyncHandler(async (req: Request, res: Response) => {
  const status = String((req.body as { status?: string })?.status ?? "");
  if (status !== "archived" && status !== "cancelled" && status !== "draft") {
    throw new AppError(400, "Status must be draft, archived, or cancelled.");
  }
  const row = await website.setEventStatus(String(req.params.id), status, userId(req));
  if (!row) throw new AppError(404, "Event not found.");
  ok(res, row, "Event status updated.");
});

export const adminCategoriesController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await website.listBlogCategories(false) });
});

export const adminCreateCategoryController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name) throw new AppError(400, "Category name is required.");
  res.status(201).json({
    success: true,
    message: "Category created.",
    data: await website.insertBlogCategory({
      slug: slugify(typeof record.slug === "string" ? record.slug : name),
      name,
      description: typeof record.description === "string" ? record.description.trim() : "",
      isActive: record.isActive !== false,
      userId: userId(req),
    }),
  });
});

export const adminUpdateCategoryController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name) throw new AppError(400, "Category name is required.");
  const row = await website.updateBlogCategory(String(req.params.id), {
    slug: slugify(typeof record.slug === "string" ? record.slug : name),
    name,
    description: typeof record.description === "string" ? record.description.trim() : "",
    isActive: record.isActive !== false,
    userId: userId(req),
  });
  if (!row) throw new AppError(404, "Category not found.");
  ok(res, row, "Category updated.");
});

export const adminDeleteCategoryController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.deleteBlogCategory(String(req.params.id));
  if (result.referenced) {
    throw new AppError(409, "This category is used by existing articles and cannot be deleted.");
  }
  if (!result.deleted) throw new AppError(404, "Category not found.");
  ok(res, { deleted: true }, "Category deleted.");
});

export const adminListBlogsController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("blogs", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
    extra: { categoryId: typeof req.query.categoryId === "string" ? req.query.categoryId : undefined },
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminGetBlogController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.getAdminContent("blogs", String(req.params.id));
  if (!row) throw new AppError(404, "Blog not found.");
  ok(res, websiteService.adminEntity(row));
});

export const adminCreateBlogController = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, message: "Blog created.", data: websiteService.adminEntity(await websiteService.createBlog(req.body, userId(req))) });
});

export const adminUpdateBlogController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, websiteService.adminEntity(await websiteService.patchBlog(String(req.params.id), req.body, userId(req))), "Blog draft saved.");
});

export const adminPublishBlogController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishBlog(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Blog not found.");
  ok(res, websiteService.adminEntity(row), "Blog published.");
});

export const adminBlogStatusController = asyncHandler(async (req: Request, res: Response) => {
  const status = String((req.body as { status?: string })?.status ?? "");
  if (status !== "draft" && status !== "archived") {
    throw new AppError(400, "Status must be draft or archived.");
  }
  const row = await website.setBlogStatus(String(req.params.id), status, userId(req));
  if (!row) throw new AppError(404, "Blog not found.");
  ok(res, row, "Blog status updated.");
});

export const adminListGalleryController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("gallery", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminCreateGalleryController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const draft = {
    title: typeof record.title === "string" ? record.title.trim() : "",
    description: typeof record.description === "string" ? record.description.trim() : "",
    altText: typeof record.altText === "string" ? record.altText.trim() : "",
    category: typeof record.category === "string" ? record.category.trim() : "",
    image: typeof record.image === "string" ? record.image.trim() : "",
  };
  res.status(201).json({
    success: true,
    message: "Gallery item created.",
    data: websiteService.adminEntity(await website.insertGallery({
      draft,
      displayOrder: Number(record.displayOrder) || 0,
      userId: userId(req),
    })),
  });
});

export const adminUpdateGalleryController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const row = await website.updateGallery(String(req.params.id), {
    draft: {
      title: typeof record.title === "string" ? record.title.trim() : "",
      description: typeof record.description === "string" ? record.description.trim() : "",
      altText: typeof record.altText === "string" ? record.altText.trim() : "",
      category: typeof record.category === "string" ? record.category.trim() : "",
      image: typeof record.image === "string" ? record.image.trim() : "",
    },
    displayOrder: Number(record.displayOrder) || 0,
    userId: userId(req),
  });
  if (!row) throw new AppError(404, "Gallery item not found.");
  ok(res, websiteService.adminEntity(row), "Gallery item saved.");
});

export const adminPublishGalleryController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishGallery(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Gallery item not found.");
  ok(res, websiteService.adminEntity(row), "Gallery item published.");
});

export const adminArchiveGalleryController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.archiveGallery(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Gallery item not found.");
  ok(res, row, "Gallery item archived.");
});

export const adminDeleteGalleryController = asyncHandler(async (req: Request, res: Response) => {
  const deleted = await website.deleteGalleryIfUnpublished(String(req.params.id));
  if (!deleted) throw new AppError(400, "Published gallery images cannot be deleted. Hide or archive them first.");
  ok(res, { deleted: true }, "Gallery item deleted.");
});

export const adminListTestimonialsController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("testimonials", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminCreateTestimonialController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name) throw new AppError(400, "Name is required.");
  const ratingRaw = Number(record.rating);
  const rating = Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, ratingRaw)) : null;
  res.status(201).json({
    success: true,
    message: "Testimonial created.",
    data: websiteService.adminEntity(await website.insertTestimonial({
      draft: {
        name,
        designation: typeof record.designation === "string" ? record.designation.trim() : "",
        content: typeof record.content === "string" ? record.content.trim().slice(0, 2000) : "",
        image: typeof record.image === "string" ? record.image.trim() : "",
        rating,
      },
      displayOrder: Number(record.displayOrder) || 0,
      isApproved: record.isApproved === true,
      userId: userId(req),
    })),
  });
});

export const adminUpdateTestimonialController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name) throw new AppError(400, "Name is required.");
  const ratingRaw = Number(record.rating);
  const rating = Number.isFinite(ratingRaw) ? Math.min(5, Math.max(1, ratingRaw)) : null;
  const row = await website.updateTestimonial(String(req.params.id), {
    draft: {
      name,
      designation: typeof record.designation === "string" ? record.designation.trim() : "",
      content: typeof record.content === "string" ? record.content.trim().slice(0, 2000) : "",
      image: typeof record.image === "string" ? record.image.trim() : "",
      rating,
    },
    displayOrder: Number(record.displayOrder) || 0,
    isApproved: record.isApproved === true,
    userId: userId(req),
  });
  if (!row) throw new AppError(404, "Testimonial not found.");
  ok(res, websiteService.adminEntity(row), "Testimonial saved.");
});

export const adminPublishTestimonialController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishTestimonial(String(req.params.id), userId(req));
  if (!row) throw new AppError(400, "Approve the testimonial before publishing, or the record was not found.");
  ok(res, websiteService.adminEntity(row), "Testimonial published.");
});

export const adminArchiveTestimonialController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.archiveTestimonial(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "Testimonial not found.");
  ok(res, row, "Testimonial archived.");
});

export const adminListFaqsController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listAdminContent("faqs", {
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, items: result.items.map(websiteService.adminEntity), page: page(req).page, pageSize: page(req).pageSize });
});

export const adminCreateFaqController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const question = typeof record.question === "string" ? record.question.trim() : "";
  if (!question) throw new AppError(400, "Question is required.");
  res.status(201).json({
    success: true,
    message: "FAQ created.",
    data: websiteService.adminEntity(await website.insertFaq({
      draft: {
        question,
        answer: sanitizeHtml(typeof record.answer === "string" ? record.answer : ""),
        category: typeof record.category === "string" ? record.category.trim() : "",
      },
      displayOrder: Number(record.displayOrder) || 0,
      isActive: record.isActive !== false,
      userId: userId(req),
    })),
  });
});

export const adminUpdateFaqController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const question = typeof record.question === "string" ? record.question.trim() : "";
  if (!question) throw new AppError(400, "Question is required.");
  const row = await website.updateFaq(String(req.params.id), {
    draft: {
      question,
      answer: sanitizeHtml(typeof record.answer === "string" ? record.answer : ""),
      category: typeof record.category === "string" ? record.category.trim() : "",
    },
    displayOrder: Number(record.displayOrder) || 0,
    isActive: record.isActive !== false,
    userId: userId(req),
  });
  if (!row) throw new AppError(404, "FAQ not found.");
  ok(res, websiteService.adminEntity(row), "FAQ saved.");
});

export const adminPublishFaqController = asyncHandler(async (req: Request, res: Response) => {
  const row = await website.publishFaq(String(req.params.id), userId(req));
  if (!row) throw new AppError(404, "FAQ not found.");
  ok(res, websiteService.adminEntity(row), "FAQ published.");
});

export const adminDeleteFaqController = asyncHandler(async (req: Request, res: Response) => {
  const deleted = await website.deleteFaq(String(req.params.id));
  if (!deleted) {
    const archived = await website.archiveFaq(String(req.params.id), userId(req));
    if (!archived) throw new AppError(404, "FAQ not found.");
    ok(res, archived, "Published FAQ archived.");
    return;
  }
  ok(res, { deleted: true }, "FAQ deleted.");
});

export const adminEnquiriesController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listEnquiries({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, page: page(req).page, pageSize: page(req).pageSize });
});

export const adminEnquiryUpdateController = asyncHandler(async (req: Request, res: Response) => {
  const record = asRecord(req.body);
  const status = typeof record.status === "string" ? record.status : undefined;
  if (status && !["new", "in_progress", "resolved", "closed"].includes(status)) {
    throw new AppError(400, "Invalid enquiry status.");
  }
  const row = await website.updateEnquiry(String(req.params.id), {
    status,
    adminNotes: typeof record.adminNotes === "string" ? record.adminNotes : undefined,
  });
  if (!row) throw new AppError(404, "Enquiry not found.");
  ok(res, row, "Enquiry updated.");
});

export const adminEnquiryExportController = asyncHandler(async (req: Request, res: Response) => {
  const rows = await website.listAllEnquiriesForExport({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
  });
  const header = ["id", "full_name", "email", "phone", "subject", "message", "status", "admin_notes", "created_at"];
  const csv = [
    header.join(","),
    ...rows.map((row) => header.map((key) => websiteService.csvEscape(row[key])).join(",")),
  ].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=contact-enquiries.csv");
  res.status(200).send(csv);
});

export const adminRegistrationsController = asyncHandler(async (req: Request, res: Response) => {
  const result = await website.listRegistrations({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    eventId: typeof req.query.eventId === "string" ? req.query.eventId : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    page: page(req),
  });
  ok(res, { ...result, page: page(req).page, pageSize: page(req).pageSize });
});

export const adminRegistrationUpdateController = asyncHandler(async (req: Request, res: Response) => {
  const status = String((req.body as { status?: string })?.status ?? "");
  if (!["pending", "confirmed", "cancelled"].includes(status)) {
    throw new AppError(400, "Invalid registration status.");
  }
  const row = await website.updateRegistration(String(req.params.id), status);
  if (!row) throw new AppError(404, "Registration not found.");
  if ("error" in row) throw new AppError(409, "No seats remain for this event.");
  ok(res, row, "Registration updated.");
});

export const adminRegistrationExportController = asyncHandler(async (req: Request, res: Response) => {
  const rows = await website.listRegistrationsForExport({
    q: typeof req.query.q === "string" ? req.query.q : undefined,
    eventId: typeof req.query.eventId === "string" ? req.query.eventId : undefined,
    status: typeof req.query.status === "string" ? req.query.status : undefined,
  });
  const header = ["id", "event_slug", "event_title", "full_name", "email", "phone", "notes", "status", "created_at"];
  const csv = [
    header.join(","),
    ...rows.map((row) => header.map((key) => websiteService.csvEscape(row[key])).join(",")),
  ].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=event-registrations.csv");
  res.status(200).send(csv);
});

const folders = new Set(["banners", "services", "programs", "events", "blogs", "gallery", "testimonials", "branding"]);

export const adminUploadController = asyncHandler(async (req: Request, res: Response) => {
  const folder = typeof req.body.folder === "string" ? req.body.folder : "banners";
  if (!folders.has(folder)) {
    throw new AppError(400, "Invalid upload folder.");
  }
  const files = (req.files as Express.Multer.File[] | undefined) ?? (req.file ? [req.file] : []);
  if (!files.length) {
    throw new AppError(400, "No image files were uploaded.");
  }
  const saved = [];
  for (const file of files) {
    const path = await saveWebsiteImage(folder, file);
    const media = await website.insertMedia({
      path,
      folder,
      originalName: file.originalname ?? "",
      mimeType: file.mimetype,
      sizeBytes: file.size,
      altText: typeof req.body.altText === "string" ? req.body.altText : "",
      userId: userId(req),
    });
    saved.push(media);
  }
  res.status(201).json({ success: true, message: "Upload complete.", data: { items: saved } });
});

export const adminDeleteMediaController = asyncHandler(async (req: Request, res: Response) => {
  const pathValue = typeof req.body.path === "string" ? req.body.path : "";
  if (!pathValue.startsWith("/website/")) {
    throw new AppError(400, "Only website media can be deleted through this endpoint.");
  }
  const used = await website.mediaUsageCount(pathValue);
  if (used > 0) {
    throw new AppError(409, "This image is still referenced by website content.");
  }
  const row = await website.findMediaByPath(pathValue);
  if (row) {
    await website.deleteMediaRow(row.id);
  }
  await deleteStoredFile(pathValue);
  ok(res, { deleted: true }, "Media deleted.");
});
