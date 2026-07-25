import type { NextFunction, Request, RequestHandler, Response } from "express";
import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import type { MembershipRole } from "@prisma/client";
import { env } from "../core/env.js";
import { AppError } from "../core/errors.js";

interface AccessClaims extends JwtPayload {
  sub: string;
  organizationId: string;
  accountId?: string;
  role: MembershipRole;
  tokenType: "access";
}

export function signAccessToken(input: {
  userId: string;
  organizationId: string;
  accountId?: string;
  role: MembershipRole;
}): string {
  return jwt.sign(
    {
      organizationId: input.organizationId,
      accountId: input.accountId,
      role: input.role,
      tokenType: "access",
    },
    env.JWT_ACCESS_SECRET,
    {
      subject: input.userId,
      expiresIn: env.ACCESS_TOKEN_TTL as SignOptions["expiresIn"],
      issuer: "atlaspay.world",
      audience: "atlaspay-api",
    },
  );
}

export const requireAuth: RequestHandler = (
  request: Request,
  _response: Response,
  next: NextFunction,
): void => {
  const authorization = request.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    next(new AppError(401, "unauthorized", "A valid access token is required"));
    return;
  }

  try {
    const claims = jwt.verify(
      authorization.slice(7),
      env.JWT_ACCESS_SECRET,
      {
        issuer: "atlaspay.world",
        audience: "atlaspay-api",
      },
    ) as AccessClaims;

    if (
      claims.tokenType !== "access" ||
      !claims.sub ||
      !claims.organizationId ||
      !claims.role
    ) {
      throw new Error("Invalid token claims");
    }

    request.auth = {
      userId: claims.sub,
      organizationId: claims.organizationId,
      accountId: claims.accountId,
      role: claims.role,
    };
    next();
  } catch {
    next(new AppError(401, "invalid_token", "The access token is invalid or expired"));
  }
};

export function requireRole(...roles: MembershipRole[]): RequestHandler {
  return (
    request: Request,
    _response: Response,
    next: NextFunction,
  ): void => {
    if (!request.auth || !roles.includes(request.auth.role)) {
      next(new AppError(403, "forbidden", "Insufficient permissions"));
      return;
    }
    next();
  };
}
