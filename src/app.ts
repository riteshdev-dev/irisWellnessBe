
import cors from "cors";
import express from "express";
import path from "node:path";

import { authenticate } from "./middleware/authenticate.js";
import { documentAccessController } from "./controllers/portal.controller.js";
import { errorHandler } from "./middleware/errorHandler.js";
import adminRouter from "./routes/admin.routes.js";
import authRouter from "./routes/auth.routes.js";
import portalRouter from "./routes/portal.routes.js";
import websiteRouter from "./routes/website.routes.js";
import adminWebsiteRouter from "./routes/adminWebsite.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import pool from "./config/database.js";
import { env } from "./config/env.js";
import { httpLogger } from "./middleware/httpLogger.js";
import * as portal from "./services/portal.service.js";
import { getObjectStream, signedGetUrl, usingRemoteStorage } from "./services/objectStore.js";
import { ensureWebsiteFolders, mediaType, websiteFolders } from "./services/storage.js";
import { AppError } from "./utils/AppError.js";

const app = express();
if (process.env.TRUST_PROXY === "true" || process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}
const allowedOrigins = env().clientOrigins;
const coursePdfDir = path.resolve("public", "course");
const videoDir = path.resolve("public", "video");
const websiteDir = path.resolve("public", "website");
const signDir = path.resolve("public", "sign");
void ensureWebsiteFolders();

function privateCourseMediaHandler(prefix: "course" | "video") {
  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      const userId = req.authUser?.id;
      if (!userId) {
        throw new AppError(401, "Authentication required.");
      }
      const suffix = req.path.replace(/^\/+/, "");
      if (!suffix || suffix.includes("..")) {
        throw new AppError(404, "File not found.");
      }
      const key = `${prefix}/${suffix}`;
      await portal.assertCanAccessMedia(userId, req.authUser?.role ?? "USER", key);
      if (usingRemoteStorage()) {
        const url = await signedGetUrl(key, {
          expiresInSeconds: prefix === "video" ? Math.max(env().storage.urlExpiresSeconds, 1800) : env().storage.urlExpiresSeconds,
        });
        res.setHeader("Cache-Control", "private, no-store");
        res.redirect(302, url);
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, !env().isProduction);
        return;
      }
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));
app.use(httpLogger);
app.use("/api/ai", aiRoutes);

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "IRISH Wellness API is running",
  });
});

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ success: true, status: "ok" });
  } catch {
    res.status(503).json({ success: false, status: "unavailable" });
  }
});

app.use("/course", authenticate, privateCourseMediaHandler("course"));
app.use("/video", authenticate, privateCourseMediaHandler("video"));
app.use("/public/course", authenticate, privateCourseMediaHandler("course"));
app.use("/public/video", authenticate, privateCourseMediaHandler("video"));

if (usingRemoteStorage()) {
  app.use("/website", async (req, res, next) => {
    try {
      const suffix = req.path.replace(/^\/+/, "").split("?")[0].split("#")[0];
      const topFolder = suffix.split("/")[0] ?? "";
      if (
        !suffix ||
        suffix.includes("..") ||
        suffix.includes("\0") ||
        !(websiteFolders as readonly string[]).includes(topFolder)
      ) {
        res.status(404).json({ success: false, message: "File not found." });
        return;
      }
      const key = `website/${suffix}`;
      const { stream, contentType, contentLength, etag } = await getObjectStream(key);
      res.setHeader("Content-Type", contentType || mediaType(key));
      if (contentLength !== undefined) {
        res.setHeader("Content-Length", String(contentLength));
      }
      if (etag) {
        res.setHeader("ETag", etag);
      }
      res.setHeader("Cache-Control", "public, max-age=86400");
      stream.on("error", (err) => {
        if (!res.headersSent) {
          next(err);
        } else {
          res.destroy();
        }
      });
      res.on("close", () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      });
      stream.pipe(res);
    } catch (error) {
      next(error);
    }
  });
} else {
  app.use("/course", express.static(coursePdfDir));
  app.use("/video", express.static(videoDir));
  app.use("/public/course", express.static(coursePdfDir));
  app.use("/public/video", express.static(videoDir));
  app.use("/website", express.static(websiteDir));
}

app.get(["/documents/:userFolder/:filename", "/public/documents/:userFolder/:filename"], authenticate, documentAccessController);
app.use("/sign", express.static(signDir));
app.use("/public/sign", express.static(signDir));
app.use("/logo.png", (_req, res) => res.sendFile(path.resolve("public", "logo.png")));
app.use("/public/logo.png", (_req, res) => res.sendFile(path.resolve("public", "logo.png")));
app.use("/api/auth", authRouter);
app.use("/api/admin/website", adminWebsiteRouter);
app.use("/api/admin", adminRouter);
app.use("/api/website", websiteRouter);
app.use("/api", portalRouter);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found.",
  });
});

app.use(errorHandler);

export default app;
