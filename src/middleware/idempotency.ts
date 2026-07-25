import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AppError } from "../core/errors.js";

export const requireIdempotencyKey: RequestHandler = (
  request: Request,
  response: Response,
  next: NextFunction,
): void => {
  const key = request.header("idempotency-key");
  if (!key || key.length < 8 || key.length > 255) {
    next(
      new AppError(
        400,
        "idempotency_key_required",
        "Idempotency-Key must contain between 8 and 255 characters",
      ),
    );
    return;
  }
  response.locals.idempotencyKey = key;
  next();
};
