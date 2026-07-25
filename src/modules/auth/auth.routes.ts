import { Router } from "express";
import { env } from "../../core/env.js";
import { AppError } from "../../core/errors.js";
import { asyncHandler } from "../../core/async-handler.js";
import { sendData } from "../../core/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { loginSchema, refreshSchema, registerSchema } from "./auth.schemas.js";
import {
  getCurrentUser,
  login,
  logout,
  refresh,
  register,
} from "./auth.service.js";

export const authRouter = Router();

const refreshCookie = "atlaspay_refresh";
const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/v1/auth",
  ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
};

authRouter.post(
  "/register",
  validate("body", registerSchema),
  asyncHandler(async (request, response) => {
    const session = await register(request.body, {
      userAgent: request.header("user-agent"),
      ipAddress: request.ip,
    });
    response.cookie(refreshCookie, session.refreshToken, {
      ...cookieOptions,
      maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
    return sendData(response, { ...session, refreshToken: undefined }, 201);
  }),
);

authRouter.post(
  "/login",
  validate("body", loginSchema),
  asyncHandler(async (request, response) => {
    const session = await login(request.body, {
      userAgent: request.header("user-agent"),
      ipAddress: request.ip,
    });
    response.cookie(refreshCookie, session.refreshToken, {
      ...cookieOptions,
      maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
    return sendData(response, { ...session, refreshToken: undefined });
  }),
);

authRouter.post(
  "/refresh",
  validate("body", refreshSchema),
  asyncHandler(async (request, response) => {
    const rawToken =
      request.body.refreshToken ??
      (request.cookies?.[refreshCookie] as string | undefined);
    if (!rawToken) {
      throw new AppError(401, "refresh_token_required", "Refresh token is required");
    }
    const session = await refresh(rawToken, {
      userAgent: request.header("user-agent"),
      ipAddress: request.ip,
    });
    response.cookie(refreshCookie, session.refreshToken, {
      ...cookieOptions,
      maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
    return sendData(response, { ...session, refreshToken: undefined });
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (request, response) => {
    await logout(request.cookies?.[refreshCookie] as string | undefined);
    response.clearCookie(refreshCookie, cookieOptions);
    return sendData(response, { loggedOut: true });
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    return sendData(
      response,
      await getCurrentUser(auth.userId, auth.organizationId),
    );
  }),
);
