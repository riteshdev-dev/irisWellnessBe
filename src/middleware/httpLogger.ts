import type { NextFunction, Request, Response } from "express";
import { logger } from "../utils/logger.js";

function requestPath(req: Request): string {
  const raw = req.originalUrl || req.url || req.path || "/";
  const pathOnly = raw.split("?")[0];
  return pathOnly || "/";
}

export function httpLogger(req: Request, res: Response, next: NextFunction): void {
  const started = Date.now();
  res.on("finish", () => {
    logger.info(`${req.method} ${requestPath(req)} ${res.statusCode} ${Date.now() - started}ms`);
  });
  next();
}
