import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { AppError } from "../core/errors.js";
import { logger } from "../core/logger.js";
import { sendError } from "../core/http.js";

export function errorHandler(
  error: unknown,
  request: Request,
  response: Response,
  _next: NextFunction,
): Response {
  if (error instanceof AppError) {
    return sendError(
      response,
      error.statusCode,
      error.code,
      error.message,
      error.details,
    );
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return sendError(
        response,
        409,
        "resource_conflict",
        "A resource with these unique fields already exists",
      );
    }
    if (error.code === "P2025") {
      return sendError(response, 404, "resource_not_found", "Resource not found");
    }
  }

  logger.error(
    {
      error,
      requestId: response.locals.requestId,
      method: request.method,
      path: request.path,
    },
    "Unhandled request error",
  );

  return sendError(
    response,
    500,
    "internal_error",
    "An unexpected error occurred",
  );
}
