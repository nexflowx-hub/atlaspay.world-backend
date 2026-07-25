import type { NextFunction, Request, RequestHandler, Response } from "express";
import { prisma } from "../core/prisma.js";
import { hashApiKey } from "../core/crypto.js";
import { AppError } from "../core/errors.js";

function extractApiKey(request: Request): string | undefined {
  const direct = request.header("x-api-key");
  if (direct) return direct;

  const authorization = request.header("authorization");
  if (
    authorization?.startsWith("Bearer ap_test_sk_") ||
    authorization?.startsWith("Bearer ap_live_sk_")
  ) {
    return authorization.slice(7);
  }
  return undefined;
}

export const requireApiKey: RequestHandler = async (
  request: Request,
  _response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const rawKey = extractApiKey(request);
    if (!rawKey) {
      throw new AppError(401, "api_key_required", "A valid API key is required");
    }

    const apiKey = await prisma.apiKey.findUnique({
      where: { keyHash: hashApiKey(rawKey) },
      include: { account: true },
    });

    if (
      !apiKey ||
      apiKey.revokedAt ||
      (apiKey.expiresAt && apiKey.expiresAt <= new Date()) ||
      apiKey.account.status !== "ACTIVE"
    ) {
      throw new AppError(401, "invalid_api_key", "The API key is invalid or inactive");
    }

    request.apiKey = {
      id: apiKey.id,
      accountId: apiKey.accountId,
      organizationId: apiKey.account.organizationId,
      environment: apiKey.environment,
      scopes: apiKey.scopes,
    };

    await prisma.apiKey.update({
      where: { id: apiKey.id },
      data: { lastUsedAt: new Date() },
    });
    next();
  } catch (error) {
    next(error);
  }
};

export function requireScope(scope: string): RequestHandler {
  return (
    request: Request,
    _response: Response,
    next: NextFunction,
  ): void => {
    if (
      !request.apiKey ||
      (!request.apiKey.scopes.includes("*") &&
        !request.apiKey.scopes.includes(scope))
    ) {
      next(new AppError(403, "scope_required", `Missing API key scope: ${scope}`));
      return;
    }
    next();
  };
}
