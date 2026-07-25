import { Router } from "express";
import { asyncHandler } from "../../core/async-handler.js";
import { generateSecret, hashApiKey } from "../../core/crypto.js";
import { AppError } from "../../core/errors.js";
import { sendData } from "../../core/http.js";
import { prisma } from "../../core/prisma.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { getBalanceSummary } from "../ledger/ledger.service.js";
import { createApiKeySchema, dashboardQuerySchema } from "./merchant.schemas.js";

export const merchantRouter = Router();
merchantRouter.use(requireAuth);

merchantRouter.get(
  "/bootstrap",
  asyncHandler(async (request, response) => {
    const auth = request.auth!;
    const organization = await prisma.organization.findUnique({
      where: { id: auth.organizationId },
    });
    const accounts = await prisma.account.findMany({
      where: { organizationId: auth.organizationId },
      include: { stores: true },
      orderBy: { createdAt: "asc" },
    });
    if (!organization) {
      throw new AppError(404, "organization_not_found", "Organization not found");
    }
    return sendData(response, {
      organization,
      accounts,
      selectedAccountId: auth.accountId ?? accounts[0]?.id,
      role: auth.role,
      capabilities: {
        livePayments: organization.liveModeEnabled,
        sandboxPayments: true,
        hostedCheckout: true,
        paymentComponents: true,
      },
    });
  }),
);

merchantRouter.get(
  "/dashboard",
  validate("query", dashboardQuerySchema),
  asyncHandler(async (request, response) => {
    const accountId = request.auth!.accountId;
    if (!accountId) throw new AppError(400, "account_required", "Select an account");
    const currency = request.query.currency as string;
    const [balances, recentPayments, counts, payouts] = await Promise.all([
      getBalanceSummary(accountId, currency),
      prisma.paymentIntent.findMany({
        where: { accountId, currency },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      prisma.paymentIntent.groupBy({
        by: ["status"],
        where: { accountId, currency },
        _count: true,
        _sum: { amount: true },
      }),
      prisma.payout.findMany({
        where: { accountId, currency },
        orderBy: { createdAt: "desc" },
        take: 5,
      }),
    ]);
    return sendData(response, { balances, recentPayments, paymentSummary: counts, payouts });
  }),
);

merchantRouter.get(
  "/api-keys",
  requireRole("OWNER", "ADMIN", "DEVELOPER"),
  asyncHandler(async (request, response) => {
    const accountId = request.auth!.accountId;
    if (!accountId) throw new AppError(400, "account_required", "Select an account");
    const keys = await prisma.apiKey.findMany({
      where: { accountId },
      select: {
        id: true,
        name: true,
        prefix: true,
        environment: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return sendData(response, keys);
  }),
);

merchantRouter.post(
  "/api-keys",
  requireRole("OWNER", "ADMIN", "DEVELOPER"),
  validate("body", createApiKeySchema),
  asyncHandler(async (request, response) => {
    const accountId = request.auth!.accountId;
    if (!accountId) throw new AppError(400, "account_required", "Select an account");
    const account = await prisma.account.findFirst({
      where: { id: accountId, organizationId: request.auth!.organizationId },
    });
    if (!account) throw new AppError(404, "account_not_found", "Account not found");
    const prefix = account.environment === "TEST" ? "ap_test_sk_" : "ap_live_sk_";
    const rawKey = `${prefix}${generateSecret(32)}`;
    const key = await prisma.apiKey.create({
      data: {
        accountId,
        name: request.body.name,
        prefix: `${rawKey.slice(0, prefix.length + 6)}…`,
        keyHash: hashApiKey(rawKey),
        environment: account.environment,
        scopes: request.body.scopes,
      },
      select: {
        id: true,
        name: true,
        prefix: true,
        environment: true,
        scopes: true,
        createdAt: true,
      },
    });
    return sendData(
      response,
      {
        ...key,
        secret: rawKey,
        warning: "Copy this key now. AtlasPAY.World will not show it again.",
      },
      201,
    );
  }),
);
