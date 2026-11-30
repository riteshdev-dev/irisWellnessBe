import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/AppError.js";

export function requireCompleteProfile(req: Request, _res: Response, next: NextFunction): void {
  const user = req.authUser;
  if (!user) {
    next(new AppError(401, "Authentication required."));
    return;
  }
  if (user.role === "ADMIN" || user.profileCompletionRequired === false || user.isProfileCompleted) {
    next();
    return;
  }
  next(
    new AppError(403, "Complete your profile, including passport details, before accessing learning features."),
  );
}
