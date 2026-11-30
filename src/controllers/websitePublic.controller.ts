import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as websiteService from "../services/website.service.js";

function ok(res: Response, data: unknown, message = "OK") {
  res.status(200).json({ success: true, message, data });
}

export const publicHomeController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, await websiteService.publicHome());
});

export const publicAboutController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, await websiteService.publicAbout());
});

export const publicSettingsController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, await websiteService.publicSettings());
});

export const publicServicesController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await websiteService.publicLists.services() });
});

export const publicServiceController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.publicLists.service(String(req.params.slug)));
});

export const publicProgramsController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await websiteService.publicLists.programs() });
});

export const publicProgramController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.publicLists.program(String(req.params.slug)));
});

export const publicEventsController = asyncHandler(async (req: Request, res: Response) => {
  const kind = req.query.kind === "workshop" || req.query.kind === "camp" ? req.query.kind : undefined;
  ok(res, { items: await websiteService.publicLists.events(kind) });
});

export const publicEventController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.publicLists.event(String(req.params.slug)));
});

export const publicBlogsController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.publicLists.blogs(req.query as Record<string, unknown>));
});

export const publicBlogController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.publicLists.blog(String(req.params.slug)));
});

export const publicBlogCategoriesController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await websiteService.publicLists.categories() });
});

export const publicGalleryController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await websiteService.publicLists.gallery() });
});

export const publicTestimonialsController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await websiteService.publicLists.testimonials() });
});

export const publicFaqsController = asyncHandler(async (_req: Request, res: Response) => {
  ok(res, { items: await websiteService.publicLists.faqs() });
});

export const publicLegalController = asyncHandler(async (req: Request, res: Response) => {
  ok(res, await websiteService.publicLegal(String(req.params.slug)));
});

export const contactEnquiryController = asyncHandler(async (req: Request, res: Response) => {
  const saved = await websiteService.submitEnquiry(req.body, req.ip);
  if ("ignored" in saved) {
    res.status(200).json({ success: true, message: "Enquiry received." });
    return;
  }
  res.status(201).json({ success: true, message: "Enquiry submitted.", data: saved });
});

export const eventRegisterController = asyncHandler(async (req: Request, res: Response) => {
  const saved = await websiteService.registerForEvent(String(req.params.id), req.body);
  if ("ignored" in saved) {
    res.status(200).json({ success: true, message: "Registration received." });
    return;
  }
  res.status(201).json({ success: true, message: "Registration submitted.", data: saved });
});
