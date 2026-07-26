import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodType } from "zod";
import { AppError } from "../core/errors.js";

type Target = "body" | "params" | "query";

export function validate(
  target: Target,
  schema: ZodType,
): RequestHandler {
  return (
    request: Request,
    _response: Response,
    next: NextFunction,
  ): void => {
    const result = schema.safeParse(request[target]);
    if (!result.success) {
      next(
        new AppError(
          400,
          "validation_error",
          "The request is invalid",
          result.error.flatten(),
        ),
      );
      return;
    }

    if (target === "query") {
      Object.defineProperty(request, "query", {
        value: result.data,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    } else {
      (request as unknown as Record<Target, unknown>)[target] = result.data;
    }
    next();
  };
}
