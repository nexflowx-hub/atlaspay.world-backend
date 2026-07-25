import type { Response } from "express";

function serialize(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, serialize(child)]),
    );
  }
  return value;
}

export function sendData(
  response: Response,
  data: unknown,
  statusCode = 200,
): Response {
  return response.status(statusCode).json({
    success: true,
    data: serialize(data),
    requestId: response.locals.requestId,
  });
}

export function sendError(
  response: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  return response.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details: serialize(details) }),
    },
    requestId: response.locals.requestId,
  });
}
