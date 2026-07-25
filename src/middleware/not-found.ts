import type { Request, Response } from "express";
import { sendError } from "../core/http.js";

export function notFound(request: Request, response: Response): Response {
  return sendError(
    response,
    404,
    "route_not_found",
    `Route ${request.method} ${request.path} was not found`,
  );
}
