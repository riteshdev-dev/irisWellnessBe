import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";
import { isUniqueViolation } from "../utils/pgError.js";

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof AppError) {
    logger.warn(`${error.statusCode} ${error.message}`);
    res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
    return;
  }

  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({
      success: false,
      message: "Request body must be valid JSON.",
    });
    return;
  }

  if (isUniqueViolation(error)) {
    res.status(409).json({
      success: false,
      message: "A record with this unique value already exists.",
    });
    return;
  }

  logger.error("Unhandled error:", error);
  res.status(500).json({
    success: false,
    message: "Something went wrong. Please try again.",
  });
}
