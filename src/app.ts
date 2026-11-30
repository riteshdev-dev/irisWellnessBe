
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
import { env } from "./config/env.js";
import { httpLogger } from "./middleware/httpLogger.js";
import { ensureWebsiteFolders } from "./services/storage.js";
import { logger } from "./utils/logger.js";

const app = express();
const allowedOrigins = env().clientOrigins;
const coursePdfDir = path.resolve("public", "course");
const videoDir = path.resolve("public", "video");
const websiteDir = path.resolve("public", "website");
void ensureWebsiteFolders();

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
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

app.use("/course", authenticate, express.static(coursePdfDir));
app.use("/video", authenticate, express.static(videoDir));
app.use("/public/course", authenticate, express.static(coursePdfDir));
app.use("/public/video", authenticate, express.static(videoDir));

app.get(["/documents/:userFolder/:filename", "/public/documents/:userFolder/:filename"], authenticate, documentAccessController);

app.use("/website", express.static(websiteDir));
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
